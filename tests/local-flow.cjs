const assert = require('node:assert/strict')
require('fake-indexeddb/auto')

async function run() {
  globalThis.crypto ||= require('node:crypto').webcrypto
  const { Local } = await import('../src/domain/photos.mjs')
  const {rowsForPhoto}=await import('../src/domain/images.mjs')
  const old={id:'photo-2',index:1,source:'photo',merchant:'신한카드',date:'2026-12-07',total:1200}
  const source={recognitionProvider:'openai',receipts:[old]}
  const corrected=await rowsForPhoto(source,'openai',async()=>[{index:0},{...old,merchant:'모퉁이서점'}])
  assert.deepEqual(corrected,[{...old,merchant:'모퉁이서점'}])
  await assert.rejects(rowsForPhoto(source,'openai',async()=>[{...old,total:1300}]))
  const local = new Local('receipt-history-selection')
  try {
    const draft = {id:'draft',hash:'draft-hash'}
    const selected = {id:'new',hash:'new-hash'}
    await local.add('tester',0,[draft],'meet')
    const {batch} = await local.add('tester',0,[selected],'lunch',true)
    assert.deepEqual(batch.photos.filter(p=>!p.parked).map(p=>p.id),['new'])
    const result = {id:'new',status:'eligible'}
    const plan={id:'plan-a',results:[result]}
    await local.analysis('tester',batch,new Map([['new',[result]]]),plan,'openai')
    const repeated=await local.add('tester',0,[selected,draft],'lunch',true)
    assert.equal(repeated.duplicateCount,2)
    assert.equal(repeated.batch.revision,batch.revision)
    assert.deepEqual(repeated.batch.photos.map(p=>p.category),['meet','lunch'])
    assert.deepEqual((await local.sync('tester',0)).plan,plan)
    assert.equal((await local.read('tester')).photos.filter(p=>!p.parked).length,1)
    await local.complete('tester',{id:'plan-a',batchId:batch.batchId,epoch:0,testResult:{readOnly:true},nextPlanId:'plan-b'})
    assert.equal((await local.read('tester')).plan.id,'plan-b')
    await local.complete('tester',{batchId:batch.batchId,epoch:0,receiptIds:['new']})
    const remaining = await local.resume('tester','meet')
    assert.deepEqual(remaining.photos.filter(p=>!p.parked).map(p=>p.id),['draft'])
    await local.add('tester',0,[selected],'meet',true)
    assert.equal((await local.read('tester')).photos.filter(p=>!p.parked).length,2)
    await local.remove('tester','new');await local.remove('tester','draft')
    const empty=await local.sync('tester',0)
    assert.equal(empty.plan,null);assert.deepEqual(empty.photos,[])

    const {batch:three}=await local.add('tester',0,[draft,selected,{id:'last',hash:'last-hash'}],'meet')
    const rows=['draft','new-1','new-2','last'].map(id=>({id,status:'eligible'}))
    await local.analysis('tester',three,new Map([['draft',[rows[0]]],['new',rows.slice(1,3)],['last',[rows[3]]]]),{id:'original',results:rows},'openai')
    const trimmed=await local.remove('tester','new')
    assert.deepEqual(trimmed.photos.map(p=>p.id),['draft','last'])
    assert.deepEqual(trimmed.plan.results,[rows[0],rows[3]])
    assert.deepEqual((await local.sync('tester',0)).plan,trimmed.plan)
    assert.equal(trimmed.plan.needsRefresh,true)
    const replacement={id:'trimmed',results:trimmed.plan.results}
    await local.replacePlan('tester',trimmed,replacement)
    await assert.rejects(local.replacePlan('tester',trimmed,plan))
    await local.remove('tester','draft');await local.remove('tester','last')
    assert.equal((await local.read('tester')).plan,null)

    const slip={category:'meet',date:'2026-12-01',total:5000,business:'1234567890',first:'1234',approval:'0007'}
    const capture=(id,...receipts)=>({id,hash:id,receipts})
    const original=capture('original',slip)
    const different={...slip,approval:'0008'}
    const mixed=await local.add('tester',0,[original,original,capture('retake',slip),
      capture('uncertain',{...slip,approval:''}),capture('shared-and-new',slip,different),capture('new-again',different)],'meet')
    assert.equal(mixed.duplicateCount,3)
    assert.deepEqual(mixed.batch.photos.map(p=>p.id),['original','uncertain','shared-and-new'])
    await assert.rejects(local.add('tester',0,[draft],'meet',true,three))
  } finally { local.channel?.close() }
  console.log('통과 · 신규 사진 묶음 분리, 등록 완료 썸네일 제거, 기존 미등록 사진 복원')
}

run().catch(error => { console.error(error); process.exitCode = 1 })
