const assert = require('node:assert/strict')
require('fake-indexeddb/auto')

async function run() {
  globalThis.crypto ||= require('node:crypto').webcrypto
  const { Local } = await import('../src/domain/photos.mjs')
  const first=new Local('session-drafts'),reload=new Local('session-drafts')
  const user={owner:'same',epoch:0,draftId:crypto.randomUUID()}
  try{
    await first.begin(user)
    const {batch}=await first.add(user.owner,0,[{id:'photo',hash:'h'}],'meet')
    const result={id:'photo',status:'eligible'}
    await first.analysis(user.owner,batch,new Map([['photo',[result]]]),{id:'plan',results:[result]},'openai')
    const restored=await reload.begin(user)
    assert.equal(restored.photos.length,1)
    assert.equal(restored.plan.id,'plan')
    const next={...user,draftId:crypto.randomUUID()}
    const clean=await reload.begin(next)
    assert.notEqual(clean.batchId,batch.batchId)
    assert.deepEqual(clean.photos,[])
    assert.equal(clean.plan,null)
    await assert.rejects(first.add(user.owner,0,[{id:'late',hash:'late'}],'meet'),{code:'SESSION_STALE'})
    await reload.add(user.owner,0,[{id:'new',hash:'new'}],'meet')
    await first.discard(user)
    assert.equal((await reload.read(user.owner)).photos.length,1)
    await reload.discard(next)
    await assert.rejects(reload.read(user.owner),{code:'SESSION_STALE'})
    await first.begin(user)
    await first.add(user.owner,0,[{id:'other',hash:'other'}],'lunch')
    await reload.begin({...next,owner:'another'})
    await assert.rejects(first.read(user.owner),{code:'SESSION_STALE'})
  }finally{first.channel?.close();reload.channel?.close()}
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
    const {batch:prior}=await local.add('tester',0,[draft],'meet')
    await assert.rejects(local.add('tester',0,[selected],'lunch',true,prior))
    assert.deepEqual((await local.sync('tester',0)).photos.map(p=>p.id),['draft'])
    const {batch} = await local.add('tester',0,[selected],'lunch',true,prior,new Map(),true)
    assert.deepEqual(batch.photos.filter(p=>!p.parked).map(p=>p.id),['new'])
    const result = {id:'new',status:'eligible'}
    const plan={id:'plan-a',results:[result]}
    const analyzed=await local.analysis('tester',batch,new Map([['new',[result]]]),plan,'openai')
    const repeated=await local.add('tester',0,[selected],'lunch',true)
    assert.equal(repeated.duplicateCount,1)
    assert.equal(repeated.batch.revision,analyzed.revision)
    assert.deepEqual(repeated.batch.photos.map(p=>p.category),['lunch'])
    assert.deepEqual((await local.sync('tester',0)).plan,plan)
    assert.equal((await local.read('tester')).photos.filter(p=>!p.parked).length,1)
    await local.complete('tester',{id:'plan-a',batchId:batch.batchId,epoch:0,testResult:{readOnly:true},nextPlanId:'plan-b'})
    assert.equal((await local.read('tester')).plan.id,'plan-b')
    await local.complete('tester',{batchId:batch.batchId,epoch:0,receiptIds:['new']})
    const remaining = await local.resume('tester','meet')
    assert.deepEqual(remaining.photos,[])
    await local.add('tester',0,[selected],'meet',true)
    assert.equal((await local.read('tester')).photos.filter(p=>!p.parked).length,1)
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
    const timed={...slip,approval:'',approvedAt:'12:00:09'}
    const newCategory=await local.add('tester',0,[capture('original',timed),capture('repeat',timed),
      capture('later',{...timed,approvedAt:'12:01:09'})],'lunch',true,mixed.batch,new Map(),true)
    assert.equal(newCategory.duplicateCount,1)
    assert.deepEqual(newCategory.batch.photos.map(p=>p.id),['original','later'])
    await assert.rejects(local.add('tester',0,[draft],'meet',true,three))
  } finally { local.channel?.close() }
  console.log('통과 · 계정항목 교체 확인, 동일 목록 복원, 시각별 중복 구분, 등록 완료 목록 초기화')
}

run().catch(error => { console.error(error); process.exitCode = 1 })
