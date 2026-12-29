const assert=require('node:assert/strict')
const {randomBytes}=require('node:crypto')
const {createSheetLog}=require('../server/sheet-log.cjs')
const {headers,appendVerified}=require('../server/google-sheets.cjs')
const {openLocalDatabase}=require('../server/local-db.cjs')

async function run(){
  const {categories}=await import('../src/domain/rules.mjs')
  const db=await openLocalDatabase(),config={spreadsheetId:'fixture',baseYear:2026}
  const key=randomBytes(32),warnings=[]
  const job={id:'operation-a',sentAt:Date.parse('2026-12-24T15:10:00Z'),mayHaveSaved:true,month:'2026-11',
    rows:[{category:'lunch',approval:'private-approval'},{category:'meet'}],
    expected:[{date:'2026-11-18',merchant:'=literal',total:2200,last:'0007',employee:'private-employee'},
      {date:'2026-11-21',merchant:'가게',total:3300,last:'0007'}]}
  const rows=[],writes=[]
  let lost=true
  const api={
    async tabs(){return [{sheetId:0,title:'11월',sheetType:'GRID',gridProperties:{columnCount:26}}]},
    async values(title,range){
      assert.equal(title,'11월')
      if(range==='A1:H1')return rows.slice(0,1)
      if(range==='H2:H')return rows.slice(1).map(r=>[r[7]])
      return rows.slice(1)
    },
    async update(requests){
      const append=requests.find(r=>r.appendCells).appendCells
      assert.equal(append.sheetId,0)
      writes.push(requests)
      const header=requests.find(r=>r.updateCells)?.updateCells
      if(header){
        assert.equal(rows.length,0)
        assert.deepEqual(header.start,{sheetId:0,rowIndex:0,columnIndex:0})
        rows.push(header.rows[0].values.map(c=>c.userEnteredValue.stringValue))
      }
      for(const row of append.rows)rows.push(row.values.map(c=>c.userEnteredValue.stringValue??c.userEnteredValue.numberValue))
      if(lost){lost=false;throw Error('private-response')}
    }
  }
  const outbox=()=>createSheetLog(db,config,{key,api,warn:msg=>warnings.push(msg)})
  const queue=outbox()
  const pending=async()=> (await db.prepare("SELECT data FROM web_receipt_state WHERE kind='sheets-outbox'").all()).results
  for(const patch of [{personalTest:true},{mayHaveSaved:false},{savePreviousMonthTest:true}])
    await queue.enqueue({...job,...patch},'직원',categories)
  assert.deepEqual(await pending(),[])
  await queue.enqueue(job,'직원',categories)
  await queue.enqueue(job,'직원',categories)
  assert.equal((await pending()).length,1)
  assert.doesNotMatch(JSON.stringify(await pending()),/직원|가게|literal/)
  await Promise.all([queue.flush(),queue.flush()])
  assert.equal(writes.length,1)
  assert.equal(warnings.length,1)
  assert.doesNotMatch(warnings[0],/private-response/)
  assert.equal((await pending()).length,1)
  assert.deepEqual(rows[0],headers)
  assert.equal(rows.length,3)
  assert.deepEqual(headers,['등록일시','이름','계정항목','결제일','가맹점명','결제금액','카드 뒤 4자리','기록 ID'])
  assert.deepEqual(rows[1],['2026-12-25 00:10:00','직원','중식대','2026-11-18','=literal',2200,'0007','operation-a:0'])
  assert.equal(rows[2][2],'일반회의비')
  assert.equal(rows[2][5],3300)
  assert.equal(writes[0].at(-1).appendCells.rows[0].values[5].userEnteredFormat.numberFormat.pattern,'#,##0')
  assert.equal(writes[0].find(r=>r.updateDimensionProperties?.properties.hiddenByUser).updateDimensionProperties.range.startIndex,7)
  assert.doesNotMatch(JSON.stringify(writes),/private-employee|private-approval|formulaValue/)
  // Re-open the queue as on a server restart after a lost Google response.
  await outbox().flush()
  assert.equal(writes.length,1)
  assert.deepEqual(await pending(),[])
  const again=outbox()
  await again.enqueue({...job,id:'operation-b'},'직원',categories)
  await again.flush()
  assert.equal(rows.length,5)
  assert.equal(rows[3][7],'operation-b:0')
  // Manually deleted sheet entries are written again only by a newly verified claim.
  rows.splice(1)
  await again.flush()
  assert.equal(rows.length,1)
  await again.enqueue({...job,id:'operation-c'},'직원',categories)
  await again.flush()
  assert.deepEqual(rows.slice(1).map(r=>r[7]),['operation-c:0','operation-c:1'])
  const entry={month:'2026-11',rows:[rows[1]]}
  await assert.rejects(appendVerified({...api,values:async()=>[['다른 양식']]},config,entry),/LAYOUT/)
  await assert.rejects(appendVerified({...api,values:async(_,range)=>range==='A1:H1'?[]:[['기존 내역']]},config,entry),/LAYOUT/)
  assert.equal(writes.length,3)
  const legacy=headers.filter((_,i)=>i!==5)
  let legacyWrite
  const legacyApi={...api,
    async values(_,range){
      if(range==='A1:H1')return [legacy]
      assert.equal(range,'G2:G')
      return [['operation-c:1']]
    },
    async update(req){legacyWrite=req}}
  await appendVerified(legacyApi,config,{...entry,rows:rows.slice(1)})
  assert.deepEqual(legacyWrite[0].insertDimension.range,{sheetId:0,dimension:'COLUMNS',startIndex:5,endIndex:6})
  assert.equal(legacyWrite[1].updateCells.start.columnIndex,5)
  assert.equal(legacyWrite[1].updateCells.rows[0].values[0].userEnteredValue.stringValue,'결제금액')
  const appended=req=>req.at(-1).appendCells.rows.map(r=>r.values.map(c=>c.userEnteredValue.stringValue??c.userEnteredValue.numberValue))
  assert.deepEqual(appended(legacyWrite),[rows[1]])
  let oldQueueWrite
  await appendVerified({...api,values:async(_,range)=>range==='A1:H1'?[headers]:[],update:async req=>{oldQueueWrite=req}},
    config,{...entry,rows:[rows[1].filter((_,i)=>i!==5)]})
  assert.equal(oldQueueWrite.length,1)
  assert.deepEqual(appended(oldQueueWrite),[[...rows[1].slice(0,5),'',...rows[1].slice(6)]])
  let created
  await appendVerified({...api,update:async r=>{created=r}},config,{...entry,month:'2027-11'})
  assert.equal(created[0].addSheet.properties.title,'2027-11')
  assert.equal(created.at(-1).appendCells.sheetId,created[0].addSheet.properties.sheetId)
  assert.deepEqual(appended(created),[rows[1]])
  console.log('통과 · 월별 시트, 성공 건 분리, 암호화 대기열, 응답 단절·재시작·중복 방지, 기존 양식 보호')
}
run().catch(error=>{console.error(error);process.exitCode=1})
