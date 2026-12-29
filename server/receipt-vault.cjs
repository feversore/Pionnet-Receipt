// One local server owns this SQLite file. Only encrypted envelopes reach disk.
const fs=require('node:fs')
const path=require('node:path')
const {randomBytes,randomUUID,createCipheriv,createDecipheriv}=require('node:crypto')
const {openLocalDatabase}=require('./local-db.cjs')

async function openVault(root=path.join(__dirname,'..','.receipt-storage'),keyDir=path.join(__dirname,'..','Pionnet-Config')){
  const images=path.join(root,'images'), file=path.join(root,'receipts.sqlite')
  const keyFile=path.join(keyDir,'receipt-vault.key')
  fs.mkdirSync(images,{recursive:true,mode:0o700})
  fs.mkdirSync(keyDir,{recursive:true,mode:0o700})
  if(!fs.existsSync(keyFile)){
    if(fs.existsSync(file)||fs.readdirSync(images).length)throw Error('영수증 보관 키를 복구해 주세요.')
    fs.writeFileSync(keyFile,randomBytes(32),{flag:'wx',mode:0o600})
  }
  const key=fs.readFileSync(keyFile)
  if(key.length!==32)throw Error('영수증 보관 키를 확인해 주세요.')
  function seal(context,data){
    const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.from(context))
    const body=Buffer.concat([cipher.update(data),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),body])
  }
  function open(context,bytes){
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
    cipher.setAAD(Buffer.from(context))
    cipher.setAuthTag(bytes.subarray(12,28))
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()])
  }
  const db=await openLocalDatabase(file)
  const imgPath=id=>{
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('사진 정보가 올바르지 않습니다.')
    return path.join(images,id+'.enc')
  }
  const decode=({owner,data})=>JSON.parse(open(owner,Buffer.from(data,'base64')).toString())
  async function read(owner){
    const row=await db.prepare("SELECT owner,data FROM web_receipt_state WHERE owner=? AND kind='book'").bind(owner).first()
    return row?decode(row):{version:0,rows:[],category:''}
  }
  async function commit(owner,book){
    book.version++
    const data=seal(owner,Buffer.from(JSON.stringify(book))).toString('base64')
    const r=await db.prepare("INSERT INTO web_receipt_state VALUES(?,'book','draft',?,?) ON CONFLICT(owner,kind,id) DO UPDATE SET revision=excluded.revision,data=excluded.data WHERE revision=excluded.revision-1")
      .bind(owner,book.version,data).run()
    if(!r.meta.changes)throw Error('목록이 변경되었습니다. 다시 확인해 주세요.')
  }
  // Order file creation before the DB commit and unlink only after it succeeds.
  // A power loss can leave orphans. Remove these during startup, before serving requests.
  async function owners(){
    return (await db.prepare("SELECT owner FROM web_receipt_state WHERE kind='book'").all()).results.map(r=>r.owner)
  }
  const used=new Set()
  for(const owner of await owners())for(const r of (await read(owner)).rows)used.add(r.image+'.enc')
  for(const name of fs.readdirSync(images)){
    if(/^[a-f0-9-]{36}\.enc$/.test(name)&&!used.has(name))fs.unlinkSync(path.join(images,name))
  }
  const locks=new Map()
  return {
    owners,
    async use(owner,task){
      const prior=locks.get(owner)||Promise.resolve()
      const next=prior.catch(()=>{}).then(async()=>{
        const book=await read(owner)
        let before=new Set(book.rows.map(r=>r.image))
        const created=new Set()
        const save=async()=>{
          const keep=new Set(book.rows.map(r=>r.image))
          await commit(owner,book)
          for(const id of keep)created.delete(id)
          for(const id of before)if(!keep.has(id)){
            try{fs.rmSync(imgPath(id),{force:true})}catch{console.warn('영수증 사진 정리 대기')}
          }
          before=keep
        }
        const image=id=>open(owner+':'+id,fs.readFileSync(imgPath(id)))
        const add=bytes=>{
          const id=randomUUID()
          created.add(id)
          fs.writeFileSync(imgPath(id),seal(owner+':'+id,bytes),{flag:'wx',mode:0o600})
          return id
        }
        try{return await task({book,save,image,add})}
        finally{for(const id of created)fs.rmSync(imgPath(id),{force:true})}
      })
      locks.set(owner,next)
      try{return await next}finally{if(locks.get(owner)===next)locks.delete(owner)}
    }
  }
}
module.exports={openVault}
