const assert=require('node:assert/strict')
const {webcrypto}=require('node:crypto')
const {openLocalDatabase}=require('../server/local-db.cjs')
globalThis.crypto ||= webcrypto
const RealDate=Date
globalThis.Date=class extends RealDate{
  constructor(...args){super(...(args.length?args:['2026-12-06T01:00:00Z']))}
  static now(){return new RealDate('2026-12-06T01:00:00Z').getTime()}
}
const budget='202611/1/2/20261101/20261130/팀별월정기예산/전략기획팀/0/'
const label='202611/팀별월정기예산/전략기획팀'
const menu='<form name=form_budget><input name=method><select name=param_budget_code><option value="'+budget+'">'+label+'</option></select></form>'
const names=['seq','status','temp_emp_no','budget_use_method_code','card_id','asset_yn','org_acct_attr_id','check','emp_name',' ','acct_attr_id','biz_no','firm_name','budget_req_amt','additional_tax','budget_req_sum_amt','tax_yn','tmp_budget_use_method_code','card_no','bigo','asset_no']
const number='9999000000000007'
const values=['0','insert','123','', '', '', '', 'Y','모의직원','','10/88','','','','0','','Y','20000001;'+number+'/30000000','','','']
const display=names.map(name=>({acct_attr_id:'중식대/자기계발비',tmp_budget_use_method_code:'법인(0007)/개인카드'})[name]||'')
const arr=x=>'new Array('+x.map(v=>"'"+v+"'").join(',')+');'
function html(rows){
  const total=rows.reduce((n,r)=>n+Number(r.budget_req_sum_amt),0)
  const inputs=r=>Object.entries(r).map(([k,v])=>'<input name="'+k+'" value="'+v+'">').join('')
  return '<script>add_name='+arr(names)+'add_value='+arr(values)+'add_disp='+arr(display)+'function fn_selectAcct_code(index,i){var tokens_value="N/N".split("/");}</script>'+
    '<form name=frm><img onclick="fn_check_asset_no()"><input name=temp_budget_code value="'+budget+'"><input name=leader_yn value=N><table id=add_col>'+
    rows.map(r=>'<tr id=drawup><td>'+inputs(r)+'</td></tr>').join('')+'</table><table id=tbl_sum><tr><td>청구 합계</td><td></td><td></td><td>'+total+' 원</td></tr></table></form>'
}
async function testBudgetMenu(budgetEntry,budgetClient,state,Response){
  const selector=menu.replace(label,'202611 / 팀별월정기예산 / 전략기획팀')
    .replace('<select name=param_budget_code>','<select name=param_budget_code><option>202610/팀별월정기예산/전략기획팀</option><option>202611/팀별월정기예산/다른팀</option>')
  let requests=0
  const request=budgetClient({...state},async()=>{},async(url,options)=>{
    requests++
    assert.equal(url,'https://world.pionnet.co.kr:8096/budget/budgetMgmt.do?method=selectBudgetCode')
    assert.equal(options.method,'GET')
    assert.equal(options.body,undefined)
    assert.ok(options.headers.cookie.endsWith('='+state.session))
    return new Response(selector)
  })
  const enter=budgetEntry({},false),job={month:'2026-11'}
  const selected=await enter(job,request)
  assert.equal(selected.code,budget)
  assert.deepEqual(selected.fields,[['param_budget_code',budget]])
  assert.equal(requests,1)
  const custom=budgetEntry({RECEIPT_BUDGET_ENTRY_METHOD:'selectFixtureMenu',RECEIPT_BUDGET_ENTRY_VERB:'POST'},false)
  await custom(job,async(method,fields,options)=>{
    assert.equal(method,'selectFixtureMenu')
    assert.equal(options.get,false)
    return menu
  })
  for(const invalid of [
    menu.replace(label,'202612/팀별월정기예산/전략기획팀'),
    menu.replace('<option','<option disabled'),
    menu.replace(budget,budget.replace('전략기획팀','다른팀'))
  ])await assert.rejects(enter(job,async()=>invalid),/202611|예산 코드/)
  const unsafe=budgetEntry({RECEIPT_BUDGET_ENTRY_METHOD:'rigistDrawupReqDtlSave'},false)
  await assert.rejects(unsafe(job,request),/조회 메서드/)
  assert.equal(requests,1)
}
async function testCorporateReRegistration(){
  const {advanceHttpClaim,budgetEntry}=await import('../server/http-claims.mjs')
  const {prepareRows,readBudgetDetail,selectBudget}=await import('../server/budget-form.mjs')
  const {put,one}=await import('../server/gateway.mjs')
  const {classify,normalize}=await import('../src/domain/rules.mjs')
  const db=await openLocalDatabase(),s={owner:'fixture'},month='2026-11',card={first:'9999',last:'0007'}
  const detail=await readBudgetDetail(html([]),selectBudget(menu,month))
  const rows=Array.from({length:6},(_,i)=>normalize({id:'slip'+i,hash:'same-photo-'+i,category:'lunch',
    date:'2026-11-'+(20+i),business:'1111111119',merchant:'가게'+i,first:card.first,total:1100,
    ...(i===5?{exemptAmount:1100}:{net:1000,vat:100})}))
  const exempt=rows[5]
  assert.equal(classify(exempt,card,[]).status,'eligible')
  for(const patch of [{exemptAmount:500},{vat:100},{net:1000}]){
    const bad={...exempt,...patch}
    assert.equal(classify(bad,card,[]).status,'eligible')
    assert.equal(prepareRows(detail,{card,rows:[bad]}).expected[0].vat,100)
  }
  const zeroVat={...exempt,vat:0,exemptAmount:null}
  assert.equal(prepareRows(detail,{card,rows:[zeroVat]}).expected[0].tax,'N')
  const records=[],logged=[]
  let writes=0
  function append(fields,from,count){
    const params=new URLSearchParams(fields)
    for(let i=from;i<from+count;i++){
      const r={}
      for(const k of [...names.filter(n=>n!==' '),'budget_use_date'])r[k]=params.getAll(k)[i]
      records.push({...r,seq:String(i+1),status:'update',org_acct_attr_id:r.acct_attr_id})
    }
  }
  append(prepareRows(detail,{card,rows:rows.slice(0,4).map((r,i)=>({...r,date:'2026-11-'+(10+i)}))}).fields,0,4)
  const request=async(method,fields)=>{
    if(method==='selectBudgetCode')return menu
    if(method==='selectBudgetReqMgmtData'||method==='selectBudgetReqMgmtAllData')return html(records)
    assert.equal(method,'rigistDrawupReqDtlSave')
    assert.equal(records.length,4)
    assert.deepEqual(new URLSearchParams(fields).getAll('chk_tax_yn'),[])
    append(fields,4,6);writes++
    return 'ok'
  }
  async function submit(id){
    const prior=await one(db,s.owner,'job','current')
    const job=await put(db,s.owner,'job','current',{id,device:'fixture',transport:'http',month,card,rows,
      stage:'begin',status:'running'},prior?.rev)
    return advanceHttpClaim({db,s,job,request,entry:budgetEntry({},false),checkAccess:async()=>{},
      onVerified:async j=>logged.push([j.id,j.expected.length])})
  }
  assert.equal((await submit('initial')).status,'done')
  assert.equal(records.length,10)
  assert.deepEqual(records.slice(4).map(r=>r.tax_yn),['N','N','N','N','N','N'])
  assert.equal(records[9].additional_tax,'100')
  assert.equal(records[9].budget_req_amt,'1000')
  assert.equal(records[9].budget_use_method_code,'20')
  // Simulate the user removing the six rows in the intranet, then uploading the same slips.
  records.splice(4)
  assert.equal((await submit('new-upload')).status,'done')
  assert.equal(records.length,10)
  assert.match((await submit('still-present')).error.message,/현재 인트라넷/)
  assert.equal(writes,2)
  assert.deepEqual(logged,[['initial',6],['new-upload',6]])
}
async function main(){
  await testCorporateReRegistration()
  const {advanceHttpClaim,budgetEntry}=await import('../server/http-claims.mjs')
  const {isCardLabel}=await import('../src/domain/rules.mjs')
  assert.ok(isCardLabel('신한카드'));assert.ok(isCardLabel('[KB 국민 카드]'))
  assert.equal(isCardLabel('신한카드 아트홀'),false)
  const {selectBudget,readBudgetDetail}=await import('../server/budget-form.mjs')
  const {sealSession,openSession,budgetClient,localRecovery}=await import('../server/company-session.mjs')
  const {put,one,webGateway}=await import('../server/gateway.mjs')
  const {Response,Request}=require('undici')
  globalThis.Response ||= Response
  const state={session:'fixture-token',charset:'utf-8',expiresAt:Date.now()+600000}
  await testBudgetMenu(budgetEntry,budgetClient,state,Response)
  const sealed=await sealSession('device-A','employee-A',state)
  assert.ok(!JSON.stringify(sealed).includes('fixture-token'))
  assert.deepEqual(await openSession('device-A','employee-A',sealed),state)
  await assert.rejects(openSession('device-B','employee-A',sealed))
  await assert.rejects(openSession('device-A','employee-B',sealed))
  let calls=0
  const client=budgetClient(state,async()=>{},async(url,opt)=>{
    calls++;assert.equal(new URL(url).origin,'https://world.pionnet.co.kr:8096');assert.equal(opt.redirect,'manual')
    return new Response(null,{status:302,headers:{location:'https://elsewhere.invalid'}})
  })
  await assert.rejects(client('selectBudgetReqMgmtData'));assert.equal(calls,1)
  const entry=budgetEntry({},false),s={owner:'owner'}
  const selected=selectBudget(menu,'2026-11')
  await assert.rejects(readBudgetDetail(html([]).replace(budget,'another'),selected))
  assert.throws(()=>selectBudget(menu.replace('</select>','<option>'+label+'</option></select>'),'2026-11'))
  const db=await openLocalDatabase()
  let writes=0,lost=false,partialList=false
  const records=[]
  const request=async(method,fields,options)=>{
    if(method==='selectBudgetCode'){
      assert.equal(options.get,true)
      return menu
    }
    if(method==='selectBudgetReqMgmtAllData' && partialList)return html([])
    if(method==='selectBudgetReqMgmtData'||method==='selectBudgetReqMgmtAllData'){
      const displayed=records.map(r=>({...r,...(r.budget_use_method_code==='30' && {card_id:'',firm_name:' '+r.firm_name+' '})}))
      if(partialList && records.length>1)displayed.reverse().forEach((r,i)=>{displayed[i]=Object.fromEntries(Object.entries(r).reverse())})
      return html(displayed)
    }
    assert.equal(method,'rigistDrawupReqDtlSave')
    const p=new URLSearchParams(fields)
    assert.equal(p.get('temp_budget_code'),budget)
    const index=records.length
    assert.deepEqual(p.getAll('check'),[...records.map(()=> 'N'),'Y'])
    const r={}
    for(const key of [...names.filter(n=>n!==' '),'budget_use_date'])r[key]=p.getAll(key)[index]
    r.org_acct_attr_id=r.acct_attr_id;r.status='update';r.seq=String(index+1)
    records.push(r);writes++
    if(lost)throw Error('synthetic lost response')
    return 'ok'
  }
  const job=(id,personal=false)=>({id,device:'dev',transport:'http',month:'2026-11',stage:'begin',status:'running',personalTest:personal,
    rows:[{id,hash:id,category:personal?'learning':'lunch',date:personal?'2026-12-06':'2026-11-25',business:personal?'':'1111111119',merchant:'가게'+id,first:'9999',total:1100,net:1000,vat:100}],
    card:{first:'9999',last:'0007'}})
  async function start(value){
    const previous=await one(db,s.owner,'job','current')
    return put(db,s.owner,'job','current',value,previous?.rev)
  }
  const verified=[]
  const run=job=>advanceHttpClaim({db,s,job,request,entry,checkAccess:async()=>{},onVerified:async j=>verified.push(j.id)})
  const first=await run(await start(job('first')))
  assert.equal(first.status,'done',first.error?.message)
  assert.equal(writes,1)
  const duplicate=await run(await start(job('duplicate')))
  assert.equal(duplicate.status,'failed');assert.equal(writes,1)
  assert.deepEqual(verified,['first'])
  const shifted=job('shifted')
  shifted.rows[0].category='learning'
  shifted.rows[0].date='2026-11-24'
  const issuerJob={...shifted,rows:[{...shifted.rows[0],merchant:'신한카드'}]}
  assert.equal((await run(await start(issuerJob))).status,'failed');assert.equal(writes,1)
  partialList=true
  const done=await run(await start(shifted))
  partialList=false
  assert.equal(done.status,'done',done.error?.message)
  assert.equal(writes,2)
  assert.equal(records[1].budget_use_method_code,'20')
  assert.equal(records[1].tax_yn,'N')
  assert.equal(records[1].biz_no,'1111111119')
  assert.equal(records[1].card_no,number)
  const second=job('second');second.rows[0].date='2026-11-26'
  lost=true
  const employeeDB=await openLocalDatabase(),secret='1'.repeat(64)
  const device=require('node:crypto').createHash('sha256').update(secret).digest('hex')
  const recovery=localRecovery(employeeDB,secret,s.owner,device)
  second.id=crypto.randomUUID()
  second.device=device
  second.logName='모의직원'
  const uncertain=await advanceHttpClaim({db,s,job:await start(second),request,entry,checkAccess:async()=>{},recovery})
  assert.equal(uncertain.status,'uncertain')
  assert.equal((await localRecovery(employeeDB,'other',s.owner,'other-device').read()).otherDevice,true)
  assert.ok(!JSON.stringify((await employeeDB.prepare('SELECT data FROM web_receipt_state').all()).results).includes('가게second'))
  const restarted=await openLocalDatabase(),origin='https://receipts.example'
  await put(restarted,device,'session','browser',{phase:'ready',owner:s.owner,employee:'staff',draftId:crypto.randomUUID(),
    checked:Date.now(),companySession:await sealSession(secret,'staff',state)})
  const logged=[]
  const sheetLog={enqueue:async(j,name,categories)=>logged.push([j.id,name,categories[j.rows[0].category]])}
  const env={DB:restarted,employeeDB,httpClaims:true,localLogin:{},sheetLog,companyFetch:async(url,options)=>{
    const method=new URL(url).searchParams.get('method') || new URLSearchParams(options.body).get('method')
    assert.ok(['selectBudgetCode','selectBudgetReqMgmtAllData','selectBudgetReqMgmtData'].includes(method))
    return new Response(await request(method,[],{get:options.method==='GET'}))
  }}
  const post=async path=>(await webGateway(new Request(origin+'/api/web/'+path,{method:'POST',
    headers:{origin,cookie:'__Host-pion-web='+secret,'content-type':'application/json'},body:'{}'}),env)).json()
  const restored=(await post('session')).jobs[0]
  assert.equal(restored.id,second.id)
  assert.equal(restored.mayHaveSaved,true)
  assert.equal(restored.rows,undefined)
  assert.deepEqual(logged,[])
  assert.equal((await post('jobs/'+second.id+'/retry')).status,'running')
  assert.equal((await post('jobs/'+second.id)).status,'done')
  assert.equal((await post('jobs/'+second.id+'/retry')).status,'done')
  assert.deepEqual(logged,[[second.id,'모의직원','중식대']])
  assert.equal(await recovery.read(),null)
  assert.equal(writes,3)
  const retry=await put(db,s.owner,'job','current',{...uncertain,stage:'recheck',status:'running'})
  assert.equal((await run(retry)).status,'done');assert.equal(writes,3)
  const third=job('third');third.rows[0].date='2026-11-27'
  const interrupted=await run(await start(third))
  records[0].firm_name='수정된 기존 행'
  const recheck=await put(db,s.owner,'job','current',{...interrupted,stage:'recheck',status:'running'})
  assert.equal((await run(recheck)).status,'uncertain');assert.equal(writes,4)
  assert.deepEqual(verified,['first','shifted',second.id])
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM web_receipt_state WHERE kind='registered'").first()).n,0)
  assert.ok(!JSON.stringify((await db.prepare('SELECT data FROM web_receipt_state').all()).results).includes(number))
  const {resetConfirmedTest}=await import('../server/test-history.mjs')
  const owner='a'.repeat(64),id=crypto.randomUUID(),target=owner+'/'+id
  const prior={...shifted,personalTest:true,savePreviousMonthTest:true,id,status:'uncertain',mayHaveSaved:true}
  await put(db,owner,'job','current',prior)
  await put(db,owner,'plan',id,{id})
  await put(db,owner,'registered','corporate',{category:'lunch',hash:'corporate'})
  await db.prepare('INSERT INTO claim_lock(month,job) VALUES(?,?)').bind('2026-11-test',id).run()
  const current=await one(db,owner,'job','current')
  await put(db,owner,'job','current',{...current,month:'2026-11-test'})
  await resetConfirmedTest(db,owner+'/'+crypto.randomUUID())
  assert.equal((await one(db,owner,'job','current')).status,'uncertain')
  await resetConfirmedTest(db,target);await resetConfirmedTest(db,target)
  assert.equal((await one(db,owner,'job','current')).status,'cancelled')
  assert.deepEqual((await one(db,owner,'test-reset',id)).receiptIds,['shifted'])
  assert.equal((await one(db,owner,'registered','shifted')).hiddenFromHistory,1)
  assert.equal((await one(db,owner,'registered','corporate')).hiddenFromHistory,undefined)
  assert.equal(await one(db,owner,'plan',id),null)
  assert.equal(await db.prepare('SELECT job FROM claim_lock WHERE job=?').bind(id).first(),null)
  const secondId=crypto.randomUUID(),source='b'.repeat(64),other='c'.repeat(64)
  const deletedRows=[{...shifted.rows[0],hash:source+'-0'},{...shifted.rows[0],hash:other+'-1',id:'sibling'}]
  await put(db,owner,'job','current',{...prior,id:secondId,epoch:0,rows:deletedRows},(await one(db,owner,'job','current')).rev)
  await put(db,owner,'registered',source+'-0',{hash:source+'-0',category:'learning',hiddenFromHistory:1})
  await put(db,owner,'ocr-0',source,{status:'done',rows:[{}]})
  await put(db,owner,'ocr-0',other,{status:'done',rows:[{},{}]})
  await resetConfirmedTest(db,owner+'/'+secondId+'/upstream-deleted')
  assert.equal(await one(db,owner,'registered',source+'-0'),null)
  assert.equal(await one(db,owner,'ocr-0',source),null)
  assert.equal((await one(db,owner,'ocr-0',other)).rows.length,2)
  assert.ok(await one(db,owner,'registered','shifted'))
  assert.ok(await one(db,owner,'registered','corporate'))
}
main().then(()=>console.log('통과 · HTTP 세션 격리, 예산·카드 확인, 월 불일치 무전송, 신규 행 보존·재조회, 저장 응답 단절 시 중복 방지')).catch(e=>{console.error(e);process.exitCode=1})
