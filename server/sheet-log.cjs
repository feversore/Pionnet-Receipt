const fs=require('node:fs')
const path=require('node:path')
const {randomBytes,createCipheriv,createDecipheriv}=require('node:crypto')
const {settings,client,reason,appendVerified,folder}=require('./google-sheets.cjs')

// A separate local key keeps queued rows out of plaintext SQLite exports.
function loadKey(){
  const file=path.join(folder,'sheets-queue.key')
  if(!fs.existsSync(file))fs.writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600})
  const key=fs.readFileSync(file)
  if(key.length!==32)throw Error('KEY')
  return key
}
function encrypt(key,id,entry){
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(Buffer.from(id))
  const body=Buffer.concat([cipher.update(JSON.stringify(entry),'utf8'),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64')
}
function decrypt(key,id,data){
  const record=Buffer.from(data,'base64')
  const cipher=createDecipheriv('aes-256-gcm',key,record.subarray(0,12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(record.subarray(12,28))
  return JSON.parse(Buffer.concat([cipher.update(record.subarray(28)),cipher.final()]).toString('utf8'))
}

function logEntry(job,name,categories){
  const time=new Date(job.sentAt+9*3600000).toISOString().slice(0,19).replace('T',' ')
  if(!name || !job.expected?.length || job.rows.length!==job.expected.length)throw Error('FIELDS')
  const rows=job.expected.map((item,i)=>{
    const category=categories[job.rows[i].category]
    if(!category || item.date.slice(0,7)!==job.month || !/^\d{4}$/.test(item.last) ||
       !Number.isSafeInteger(item.total) || item.total<=0 || !item.merchant)throw Error('FIELDS')
    return [time,name,category,item.date,item.merchant,item.total,item.last,job.id+':'+(job.rows[i].logIndex??i)]
  })
  return {month:job.month,rows}
}

function createSheetLog(db,config,{api:provided,key,warn=console.warn}={}){
  const pending=db.prepare("SELECT id,data FROM web_receipt_state WHERE owner='local' AND kind='sheets-outbox' ORDER BY rowid")
  const insert=db.prepare("INSERT INTO web_receipt_state(owner,kind,id,revision,data) VALUES('local','sheets-outbox',?,1,?) ON CONFLICT DO NOTHING")
  const remove=db.prepare("DELETE FROM web_receipt_state WHERE owner='local' AND kind='sheets-outbox' AND id=?")
  let busy,interval,scheduled,api
  const nextTry=new Map()
  async function deliver(){
    const {results}=await pending.all()
    let attempts=0
    for(const {id,data} of results){
      if(nextTry.get(id)>Date.now())continue
      if(++attempts>6)break
      try{
        const entry=decrypt(key ||= loadKey(),id,data)
        if(entry.spreadsheetId!==config.spreadsheetId || entry.baseYear!==config.baseYear)throw Error('CONFIG')
        await appendVerified(api ||= provided || client(config),config,entry)
        await remove.bind(id).run()
        nextTry.delete(id)
      }catch(e){
        api=null
        nextTry.set(id,Date.now()+60000)
        warn('Google Sheets 기록 대기 · '+reason(e)+' · 1분 후 재시도')
      }
    }
  }
  function flush(){
    if(!busy)busy=deliver().catch(()=>warn('Google Sheets 기록 대기열 읽기 실패')).finally(()=>{busy=null})
    return busy
  }
  return {
    async check(){
      key ||= loadKey()
      if(!provided)api ||= client(config)
      // Exercise the durable write path without creating a log row.
      await db.prepare("INSERT INTO web_receipt_state VALUES('local','sheets-check','write',1,'{}') ON CONFLICT(owner,kind,id) DO UPDATE SET revision=revision+1").run()
    },
    async enqueue(job,name,categories){
      if(!job.mayHaveSaved || job.personalTest || job.savePreviousMonthTest)return
      const entry={...config,...logEntry(job,name,categories)}
      await insert.bind(job.id,encrypt(key ||= loadKey(),job.id,entry)).run()
      if(interval && !scheduled)scheduled=setTimeout(()=>{scheduled=null;flush()},100)
    },
    flush,
    start(){
      if(interval)return
      interval=setInterval(flush,15000)
      interval.unref()
      flush()
    },
    stop(){clearInterval(interval);clearTimeout(scheduled);interval=null;scheduled=null}
  }
}

function localSheetLog(db){
  try{
    const config=settings()
    return config && createSheetLog(db,config)
  }catch{
    console.error('Google Sheets 기록 비활성화 · Pionnet-Config/google-sheets.json 설정을 확인한 후 재시작해 주세요.')
    return null
  }
}
module.exports={createSheetLog,localSheetLog}
