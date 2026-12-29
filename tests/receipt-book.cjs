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
const defaults=['0','insert','123','', '', '', '', 'Y','모의직원','','10/88','','','','0','','Y','20000001;'+number+'/30000000','','','']
const display=names.map(name=>({acct_attr_id:'중식대/자기계발비',tmp_budget_use_method_code:'법인(0007)/개인카드'})[name]||'')
const arr=x=>'new Array('+x.map(v=>"'"+v+"'").join(',')+');'
function html(rows){
  const total=rows.reduce((n,r)=>n+Number(r.budget_req_sum_amt),0)
  const inputs=r=>Object.entries(r).map(([k,v])=>'<input name="'+k+'" value="'+v+'">').join('')
  return '<script>add_name='+arr(names)+'add_value='+arr(defaults)+'add_disp='+arr(display)+'function fn_selectAcct_code(index,i){var tokens_value="N/N".split("/");}</script>'+
    '<form name=frm><img onclick="fn_check_asset_no()"><input name=temp_budget_code value="'+budget+'"><input name=leader_yn value=N><table id=add_col>'+
    rows.map(r=>'<tr id=drawup><td>'+inputs(r)+'</td></tr>').join('')+'</table><table id=tbl_sum><tr><td>청구 합계</td><td></td><td></td><td>'+total+' 원</td></tr></table></form>'
}
// No live credentials, API calls or employee records. Use synthetic ledger HTML only.
const fs=require('node:fs')
const path=require('node:path')
const {openVault}=require('../server/receipt-vault.cjs')
const {createHash}=require('node:crypto')
const {Request,Response,Headers}=require('undici')
Object.assign(globalThis,{Request,Response,Headers})
globalThis.Blob ||= require('node:buffer').Blob
const sha=v=>createHash('sha256').update(v).digest('hex')
const raw={date:'2026-11-22',business:'1111111119',merchant:'테스트가게',total:1100,net:1100,vat:0,exemptAmount:1100,
  first:'9999',printedLast:'0007',approval:'1234',approvedAt:'13:00:00',paidAt:null,manualReview:false,cancelled:false,
  prefixPosition:'visible_start',cardSource:'payment'}
async function exercise(dir){
  const {webGateway,put}=await import('../server/gateway.mjs')
  const {sealSession}=await import('../server/company-session.mjs')
  const {expires,sweep}=await import('../server/receipt-book.mjs')
  assert.equal(expires({date:'2026-11-21',added:'2026-12-04'}),'2026-12-16')
  assert.equal(expires({date:'',added:'2026-12-04'}),'2027-01-16')
  let items=[raw],calls=0,writes=0,records=[],limit=100,lost=false,logged=[]
  const readVault=()=>openVault(path.join(dir,'store'),path.join(dir,'keys'))
  const env={DB:await openLocalDatabase(),vault:await readVault(),employeeDB:await openLocalDatabase(),
    localLogin:{close(){}},httpClaims:true,OPENAI_API_KEY:'test',
    RECEIPT_TEAM_MEMBERS_JSON:JSON.stringify(Object.fromEntries(['alice','bob'].map((loginId,i)=>
      [String(i+123),{name:loginId,loginId,corporateCard:{first4:'9999',last4:'0007'}}]))),
    sheetLog:{check:async()=>{},enqueue:async j=>logged.push(j.rows.map(r=>r.id))},
    ocrFetch:async()=>{calls++;if(!items)throw Error('simulated')
      return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({receipts:items})}]}]})},
    companyFetch:async(url,opt)=>{
      const p=new URLSearchParams(opt.body)
      const method=new URL(url).searchParams.get('method')||p.get('method')
      if(method==='selectBudgetCode')return new Response(menu)
      if(['selectBudgetReqMgmtData','selectBudgetReqMgmtAllData'].includes(method))return new Response(html(records))
      assert.equal(method,'rigistDrawupReqDtlSave')
      writes++
      assert.ok(p.getAll('tax_yn').every(t=>t==='N'))
      for(let i=records.length,n=0;i<p.getAll('check').length&&n<limit;i++,n++){
        const record={}
        for(const k of [...names.filter(k=>k!==' '),'budget_use_date'])record[k]=p.getAll(k)[i]
        records.push({...record,seq:String(i+1),status:'update',org_acct_attr_id:record.acct_attr_id})
      }
      if(lost)throw Error('lost')
      return new Response('ok')
    }}
  async function client(employee,ttl=3600000){
    const secret=sha(crypto.randomUUID()),owner=sha('pionnet:'+employee),draftId=crypto.randomUUID()
    const companySession=await sealSession(secret,employee,{session:'mock',charset:'utf-8',expiresAt:Date.now()+ttl})
    await put(env.DB,sha(secret),'session','browser',{phase:'ready',owner,employee,draftId,companySession,checked:Date.now()})
    let version=0
    return async(action,data={},img,kind='photos')=>{
      const origin='https://test.invalid'
      const suffix=img?'?category=lunch&kind='+kind+'&version='+version:''
      const response=await webGateway(new Request(origin+'/api/web/'+(action==='logout'?'':'receipts/')+action+suffix,
        {method:'POST',headers:{origin,cookie:'__Host-pion-web='+secret,'x-web-owner':owner,'x-web-draft':draftId,
        'content-type':img?'image/jpeg':'application/json'},body:img?Buffer.from([255,216,255,img,65,66,67,68,69]):JSON.stringify({version,...data})}),env)
      if(action==='image'&&response.ok)return (await response.arrayBuffer()).byteLength
      const body=await response.json()
      if(body.version!=null)version=body.version
      return body
    }
  }
  const clock=Date.now
  let elapsed=0,checks=0
  Date.now=()=>clock()+elapsed
  env.localLogin.verify=async state=>{
    assert.equal(state.session,checks?'rotated':'mock')
    state.session='rotated'
    checks++
    return true
  }
  const active=await client('alice'),idle=await client('bob'),expired=await client('alice',60000)
  elapsed=90000
  assert.equal((await expired('activity')).code,'SESSION_STALE')
  assert.equal((await active('activity')).ok,true)
  assert.equal(checks,0)
  for(elapsed=120000;elapsed<=720000;elapsed+=120000){
    if(elapsed<=600000)assert.deepEqual((await idle('list')).rows,[])
    assert.equal((await active('activity')).ok,true)
    assert.equal((await active('activity')).ok,true)
  }
  assert.equal(checks,6)
  assert.equal((await idle('list')).code,'SESSION_STALE')
  env.localLogin.verify=async()=>{throw Error('network')}
  assert.equal((await active('activity')).code,'SESSION_NETWORK')
  assert.deepEqual((await active('list')).rows,[])
  env.localLogin.verify=async()=>false
  assert.equal((await active('activity')).code,'SESSION_STALE')
  assert.equal((await active('list')).code,'SESSION_STALE')
  assert.equal(writes,0)
  Date.now=clock
  env.localLogin.verify=async()=>true
  let post=await client('alice')
  const add=(n,k)=>post('add',{},n,k)
  const list=()=>post('list')
  const send=async()=>{const prepared=await post('prepare');assert.ok(prepared.preview,JSON.stringify(prepared))
    return post('submit',{token:prepared.preview.token})}
  assert.deepEqual((await list()).rows,[])
  items=[]
  assert.equal((await add(1,'camera')).camera,'retake')
  items=null
  assert.equal((await add(1,'camera')).camera,'retry')
  const outage=await add(1)
  assert.ok(outage.rows[0].retry)
  items=[raw,{...raw,business:null,approval:'5678'},{...raw,printedLast:'7777'}]
  const next=await post('retry',{id:outage.rows[0].id})
  assert.equal(next.rows.length,3)
  const [a,b,c]=next.rows
  assert.equal(a.error,'')
  assert.equal(b.canEdit,true);assert.equal(c.canEdit,false)
  assert.equal((await add(1)).duplicates,1)
  assert.equal(calls,4)
  assert.equal(await post('image',{id:b.image}),9)
  assert.equal((await (await client('bob'))('image',{id:b.image})).code,'RECEIPT')
  assert.equal(fs.readdirSync(path.join(dir,'store','images')).length,1)
  assert.ok(!fs.readFileSync(path.join(dir,'store','receipts.sqlite')).includes('테스트가게'))
  const values={category:'learning',date:raw.date,business:raw.business,merchant:'다른가게',total:2200}
  assert.ok((await post('edit',{id:b.id,values:{...values,first:'0000'}})).code)
  assert.ok((await post('edit',{id:c.id,values})).code)
  assert.equal((await post('edit',{id:b.id,values})).rows[1].error,'')
  await post('delete',{id:c.id})
  assert.equal((await post('logout')).ok,true)
  assert.equal((await list()).code,'AUTH')
  env.vault=await readVault()
  post=await client('alice')
  assert.equal((await list()).rows[1].merchant,values.merchant)
  const other=await client('alice')
  await other('list')
  items=[raw]
  assert.equal((await add(3)).duplicates,1)
  items=[{...raw,approval:null,approvedAt:null}]
  const candidate=(await add(4)).rows.at(-1)
  assert.equal((await other('delete',{id:a.id})).code,'STALE_LIST')
  assert.equal(candidate.suspects[0],a.id)
  assert.equal((await post('distinct',{id:candidate.id})).rows.at(-1).error,'')
  await post('delete',{id:candidate.id})
  const log=env.sheetLog
  env.sheetLog=null
  assert.equal((await post('prepare')).code,'LOG')
  env.sheetLog=log
  defaults[2]='999'
  assert.equal((await post('prepare')).code,'CHECK')
  defaults[2]='123'
  const prepared=await post('prepare')
  assert.equal(prepared.preview.total,3300)
  const replies=await Promise.all([1,2].map(()=>post('submit',{token:prepared.preview.token})))
  assert.equal(writes,1)
  assert.equal(replies.filter(r=>r.completed===2).length,1,JSON.stringify(replies))
  assert.equal(records[1].budget_req_amt,'2000')
  assert.equal(records[1].acct_attr_id,'88')
  assert.equal(fs.readdirSync(path.join(dir,'store','images')).length,0)
  items=[raw]
  await add(1)
  const conflict=await post('prepare')
  assert.equal(conflict.conflicts.length,1)
  records=[]
  await post('revalidate',{id:conflict.rows[0].id})
  lost=true
  assert.equal((await send()).pending,true)
  env.vault=await readVault()
  post=await client('alice')
  const pending=await list()
  assert.equal((await post('delete',{id:pending.rows[0].id})).code,'PENDING')
  assert.equal((await post('check')).completed,1)
  assert.equal(writes,2)
  assert.equal(logged.length,2)
  records=[];lost=false;limit=1
  items=[raw,{...raw,total:4500}]
  await add(5)
  assert.equal((await send()).pending,true)
  const now=Date.now
  Date.now=()=>now()+4000
  const partial=await post('check')
  Date.now=now
  assert.equal(partial.completed,1)
  assert.equal(partial.rows.length,1)
  assert.equal(partial.rows[0].blocked,true)
  assert.equal(partial.rows[0].canEdit,true)
  const correction=await post('edit',{id:partial.rows[0].id,values})
  assert.equal(correction.rows[0].error,'')
  await post('delete',{id:partial.rows[0].id})
  items=[raw]
  await add(5)
  globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-12-16T01:00:00Z']))}}
  await sweep(env.vault)
  const owner=sha('receipt-book:123:'+sha('pionnet:alice'))
  assert.equal((await env.vault.use(owner,tx=>tx.book.rows.length)),0)
  assert.equal(fs.readdirSync(path.join(dir,'store','images')).length,0)
  console.log('통과 · 계정 격리, 부분 판독, 재촬영, 수정·삭제, 시트 준비, 동시 전송, 부분 저장, 재시작 복원, 만료 정리')
}
async function test(){
  const parent=path.resolve(__dirname,'../work')
  fs.mkdirSync(parent,{recursive:true})
  const dir=fs.mkdtempSync(path.join(parent,'.receipt-test-'))
  try{await exercise(dir)}
  finally{if(path.dirname(dir)===parent&&path.basename(dir).startsWith('.receipt-test-'))fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})}
}
test().catch(e=>{console.error(e);process.exitCode=1})
