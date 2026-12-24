// End-to-end API contract with isolated SQLite and synthetic company/OpenAI responses.
const assert=require('node:assert/strict')
const { webcrypto }=require('node:crypto')
const { openLocalDatabase }=require('../server/local-db.cjs')
Object.assign(globalThis,{Request:require('undici').Request,Response:require('undici').Response,Headers:require('undici').Headers,Blob:require('node:buffer').Blob})
globalThis.crypto ||= webcrypto
const Clock=Date
globalThis.Date=class extends Clock {
  constructor(...args){super(...(args.length?args:['2026-11-27T06:00:00Z']))}
  static now(){return new Clock('2026-11-27T06:00:00Z').getTime()}
}
async function run(){
  const {mySiteIdPage}=await import('../server/my-site-id.mjs')
  const pageUrl='https://receipts.example/my-site-id?subject=untrusted'
  const anonymous=mySiteIdPage(new Request(pageUrl,{headers:{cookie:'subject=untrusted','oai-authenticated-user-email':'private@example.test'}}))
  assert.equal(anonymous.status,401)
  assert.match(anonymous.headers.get('cache-control'),/no-store/)
  const loginPage=await anonymous.text()
  assert.match(loginPage,/href="\/signin-with-chatgpt\?return_to=%2Fmy-site-id"/)
  assert.doesNotMatch(loginPage,/private@example|untrusted|id="copy"/)
  const signedHeaders={'oai-authenticated-user-id':'my<&"site','oai-authenticated-user-email':'private@example.test'}
  const signed=mySiteIdPage(new Request(pageUrl,{headers:signedHeaders}))
  assert.equal(signed.status,200)
  assert.match(signed.headers.get('cache-control'),/no-store/)
  const idPage=await signed.text()
  assert.match(idPage,/value="my&lt;&amp;&quot;site"/)
  assert.doesNotMatch(idPage,/private@example|untrusted|my<&"/)
  assert.match(idPage,/id="copy"/)
  for (const [method,headers,status] of [['HEAD',signedHeaders,200],['HEAD',{},401],['POST',signedHeaders,405]]) {
    const response=mySiteIdPage(new Request(pageUrl,{method,headers}))
    assert.equal(response.status,status)
    assert.match(response.headers.get('cache-control'),/no-store/)
    assert.equal(await response.text(),'')
  }
  const {webGateway}=await import('../server/gateway.mjs')
  const {safeAction}=await import('../server/agent.mjs')
  const {registration,isAdministrator,manageEmployees}=await import('../server/employees.mjs')
  const {period,classify,duplicate,koreaDay}=await import('../src/domain/rules.mjs')
  const {recognizeOpenAI}=await import('../server/recognition.mjs')
  const origin='https://receipts.example',company='https://world.pionnet.co.kr:8096'
  const db=await openLocalDatabase(),env={DB:db,OPENAI_API_KEY:'fixture',RECEIPT_OWNER_SITE_SUBJECT:'site-owner',
    RECEIPT_TEAM_MEMBERS_JSON:JSON.stringify({'90000001':{loginId:'A01',name:'테스트직원',corporateCard:{first4:'0456',last4:'0007'}}})}
  await db.prepare('INSERT INTO employee_registration(employee,is_admin) VALUES(?,1)').bind('admin-fixture').run()
  const admin=await registration(db,'admin-fixture')
  const siteOwner=new Request(origin,{headers:{'oai-authenticated-user-id':'site-owner'}})
  assert.equal(isAdministrator(admin,siteOwner,env),true)
  assert.equal(isAdministrator(admin,new Request(origin),env),false)
  assert.equal(isAdministrator(admin,siteOwner,{DB:db}),false)
  assert.equal(isAdministrator(await registration(db,'other'),siteOwner,env),false)
  assert.equal((await manageEmployees(db,true,{action:'revoke',employee:'admin-fixture'})).status,404)
  await manageEmployees(db,true,{action:'approve',employee:'A01'})
  assert.throws(()=>safeAction({type:'computer_use_approval_request',request:{type:'browser_authentication',credential_origin:'https://example.com'}}))
  assert.equal(period('2026-12-10',koreaDay(new Date('2026-12-15T14:59:59Z'))),'waiting')
  assert.equal(period('2026-12-10',koreaDay(new Date('2026-12-15T15:00:00Z'))),'eligible')
  assert.equal(period('2026-12-16','2026-12-16'),'eligible')
  assert.equal(period('2026-12-10','2026-12-25'),'eligible')
  assert.equal(period('2026-12-10','2026-12-26'),'eligible')
  assert.equal(period('2026-12-10','2027-01-15'),'eligible')
  assert.equal(period('2026-12-10','2027-01-16'),'expired')
  assert.equal(period('2026-12-31','2026-12-29'),'future')
  const prior={owner:'A',first:'0456',last:'0007',date:'2026-11-23',business:'1234567890',total:5500,approval:'0012'}
  const earlyReceipt={...prior,date:'2026-11-01',merchant:'테스트 식당',category:'lunch'}
  assert.deepEqual(classify(earlyReceipt,prior,[],'2026-11-15'),{status:'waiting',reason:'해당 사용월의 16일부터 등록할 수 있습니다.'})
  assert.deepEqual(classify(earlyReceipt,prior,[],'2026-11-16'),{status:'eligible',reason:''})
  assert.equal(duplicate(prior,{...prior,approval:''}),'suspect')
  assert.equal(duplicate(prior,{...prior,approval:'0013'}),'')
  const sample=new Blob([Uint8Array.from([137,80,78,71,13,10,26,10])],{type:'image/png'})
  for(const [status,detail,expected] of [
    [401,{code:'invalid_api_key'},'OCR_AUTH'], [403,{},'OCR_ACCESS'], [404,{code:'model_not_found'},'OCR_MODEL'],
    [429,{code:'insufficient_quota'},'OCR_QUOTA'], [429,{type:'rate_limit_exceeded'},'OCR_RATE_LIMIT'],
    [429,{},'OCR_UPSTREAM'], [400,{code:'invalid_image'},'OCR_REQUEST'], [503,{},'OCR_UPSTREAM']
  ]){
    const reply=await recognizeOpenAI(sample,'fixture','fixture',async()=>Response.json({error:{...detail,message:'PRIVATE_FIXTURE'}},{status}))
    const error=await reply.json()
    assert.equal(error.code,expected)
    assert.equal(reply.status,status===429?429:502)
    assert.ok(error.message.includes(String(status)))
    assert.ok(!error.message.includes('PRIVATE_FIXTURE'))
  }
  let attempts=0
  const redirected=await recognizeOpenAI(sample,'fixture','fixture',async(url,options)=>{
    attempts++
    assert.equal(url,'https://api.openai.com/v1/responses')
    assert.equal(options.redirect,'manual')
    return new Response(null,{status:307,headers:{location:'https://redirect.invalid'}})
  })
  assert.equal((await redirected.json()).code,'OCR_REDIRECT')
  assert.equal(attempts,1)
  for(const [fetcher,expected] of [
    [async()=>{throw new TypeError('fixture')},'OCR_CONNECTION'],
    [async()=>{throw Object.assign(Error(),{name:'TimeoutError'})},'OCR_TIMEOUT'],
    [async()=>Response.json({status:'incomplete'}),'OCR_INCOMPLETE'],
    [async()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]}),'OCR_REFUSAL'],
    [async()=>Response.json({status:'completed',output:[]}),'OCR_RESPONSE']
  ]){
    const failed=await recognizeOpenAI(sample,'fixture','fixture',fetcher)
    assert.equal((await failed.json()).code,expected)
  }
  let cookies='',state='idle',task='',turn=0,saves=0,reads=0,ocrCalls=0,browserStarts=0;
  const loginReport={origin:company,employee:'A01',claimant:'테스트직원',screen:'비용청구'};
  const receipt={merchant:'테스트 식당',business:'1234567890',date:'2026-11-25',total:11000,first:'0456',net:null,vat:null,approval:'00000001',approvedAt:'12:05',paidAt:'12:05',manualReview:false,cancelled:false};
  const actual={key:'42',claimant:'테스트직원',category:'lunch',date:receipt.date,business:receipt.business,merchant:receipt.merchant,total:11000,net:10000,vat:1000,usage:'법인(0007)',last:'0007'};
  const personal={...receipt,date:'2026-10-06',merchant:'책 & 배움',business:null,first:null,total:15000};
  let personalRun=false,personalClicks=0,alertText='2번째 행의 사용날짜는 기준월[2026-11]에 해당하지 않는 날짜입니다',changed=false,badDraft=false;
  const pending=(type)=>({type:'computer_use_approval_request',request_id:type,request:type==='access'?{type:'browser_origin_access',origin:company}:{type:'browser_authentication',credential_origin:company,options:[],fields:[{id:'login_id',label:'회사 아이디',type:'text'},{id:'pw',label:'비밀번호',type:'password',required:true}]}});
  globalThis.fetch=async(url,opt)=>{
    const path=new URL(url).pathname,body=opt.body&&JSON.parse(opt.body);
    if(path === '/v1/responses'){
      assert.equal(body.store,false);assert.equal(body.text.format.strict,true);assert.equal(body.input[0].content[1].type,'input_image');
      ocrCalls++;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({receipts:[{...(personalRun?personal:receipt),prefixPosition:'visible_start',cardSource:'payment'}]})}]}]});
    }
    if(path==='/v1/agents/sessions'){assert.deepEqual(body.environment.network.allowed_domains,['world.pionnet.co.kr']);browserStarts++;turn=1;state='access';return Response.json({id:'S'});}
    if(path.endsWith('/events')){
      const event=body.events[0];if(event.response){state=state==='access'?'login':'ready';}
      else{
        task=event.input[0].content[0].text;turn++;
        if(task.includes('single authorized Save')){saves++;throw Error('lost reply');}
        if(task.includes('Click 저장 exactly once'))personalClicks++;
        if(task.includes('Read only. Open a fresh'))reads++;
      }
      return Response.json({});
    }
    if(path.endsWith('/S'))return Response.json({status:'idle',required_actions:['access','login'].includes(state)?[pending(state)]:[]});
    if(path.endsWith('/turns'))return Response.json({data:[{id:'T'+turn,status:'completed',usage:{input_tokens:30,output_tokens:10}}]});
    if(path.endsWith('/items')){
      const r=task?{origin:company,employee:'A01',budget:'202611/팀별월정기예산/전략기획팀',nonce:task.match(/nonce ([0-9a-f-]{36})/)[1]}:loginReport;
      if(task.includes('No Save.'))r.drafts=[actual];
      else if(task.includes('This is a month validation test')){
        assert.ok(task.includes('"date":"2026-10-06"') && task.includes('"merchant":"책 & 배움"'));
        if(task.includes('Do not save.'))r.drafts=[{date:personal.date,merchant:personal.merchant,total:personal.total,claimant:loginReport.claimant,
          category:'자기계발비',usage:'개인카드',business:'',cardNumberEmpty:true,taxExempt:!badDraft}];
        else Object.assign(r,{clicked:true,alertText});
      }
      else if(changed)r.snapshot={rows:[actual,{...actual,key:'43'}],count:2,total:22000};
      else if(task)r.snapshot={rows:saves?[actual]:[],count:saves,total:saves*11000};
      return Response.json({data:[{type:'computer_use_call',status:'completed',turn_id:'T'+turn},{role:'assistant',type:'message',status:'completed',phase:'final_answer',content:[{type:'output_text',text:JSON.stringify(r)}]}]});
    }
    throw Error('Unexpected fixture path '+path);
  };
  async function post(path,body={},otherCookie=null,headers={}){
    const image=body instanceof Uint8Array;
    const req=new Request(origin+'/api/web/'+path,{method:'POST',headers:{origin,cookie:otherCookie??cookies,'content-type':image?'image/png':'application/json',...headers},body:image?body:JSON.stringify(body)});
    const r=await webGateway(req,env);
    const cookie=r.headers.get('set-cookie');if(cookie)cookies=cookie.split(';')[0];
    return {status:r.status,...await r.json()};
  }
  await post('bootstrap');
  assert.equal((await post('connect',{account:''})).code,'INVALID_CREDENTIAL_INPUT');
  assert.equal(turn,0);
  await post('connect',{account:'A01'});
  assert.equal((await post('history')).status,401);
  assert.equal((await post('session')).status,401);
  assert.equal((await post('status')).action.type,'browser_origin_access');
  await post('respond',{requestId:'access',decision:'approve'});
  assert.equal((await post('status')).action.type,'browser_authentication');
  assert.equal((await post('respond',{requestId:'login',values:{login_id:'other',pw:'fixture'}})).code,'ACCOUNT_CHANGED');
  assert.equal(state,'login');
  await post('respond',{requestId:'login',values:{login_id:'A01',pw:'synthetic-fixture'}});
  const authenticated=await post('status');
  assert.equal(authenticated.phase,'ready');
  assert.equal(authenticated.loginSucceeded,true);
  assert.equal((await post('session')).user.admin,false);
  assert.equal((await post('session')).user.card.last,'0007');
  assert.equal((await post('employees',{action:'approve',employee:'other'})).status,403);
  assert.equal((await post('session',{},'')).status,401);
  const otherRow={hash:'other-receipt',merchant:'다른 직원',date:'2026-11-25',total:33000};
  await db.prepare("INSERT INTO web_receipt_state(owner,kind,id,revision,data) VALUES(?,'registered',?,1,?)").bind('other-owner',otherRow.hash,JSON.stringify(otherRow)).run();
  assert.deepEqual((await post('history',{owner:'other-owner'})).rows,[]);
  assert.equal((await post('card',{first:'0000',last:'1234'})).status,404);
  await post('logout')
  env.localLogin={close(){},perform:async(device,action)=>action==='start'?{phase:'credentials'}:{phase:'authenticated',submission:{outcome:'main_redirect'}}}
  async function httpLogin(){
    assert.equal((await post('connect',{account:'A01'})).phase,'credentials')
    assert.equal((await post('respond',{account:'A01',password:'http-fixture'})).loginSucceeded,true)
  }
  async function browserSignIn(){
    assert.equal((await post('browser/connect')).phase,'working')
    const starts=browserStarts
    assert.equal((await post('browser/connect')).phase,'working')
    assert.equal(browserStarts,starts)
    assert.equal((await post('browser/status')).action.type,'browser_origin_access')
    await post('browser/respond',{requestId:'access',decision:'approve'})
    assert.equal((await post('browser/status')).action.type,'browser_authentication')
    assert.equal((await post('browser/respond',{requestId:'login',values:{login_id:'other',pw:'fixture'}})).code,'ACCOUNT_CHANGED')
    await post('browser/respond',{requestId:'login',values:{login_id:'A01',pw:'browser-fixture'}})
    return post('browser/status')
  }
  assert.equal((await post('browser/connect')).status,401)
  await httpLogin()
  assert.equal((await post('session')).user.remoteBrowserReady,false)
  assert.equal((await post('jobs',{})).code,'HTTP_CLAIMS_UNAVAILABLE')
  await post('browser/connect')
  assert.equal((await post('browser/cancel')).phase,'idle')
  loginReport.employee='another-user'
  assert.equal((await browserSignIn()).phase,'failed')
  assert.equal((await post('session')).user.remoteBrowserReady,false)
  loginReport.employee='A01'
  assert.equal((await browserSignIn()).phase,'ready')
  const linkedStarts=browserStarts
  const originalDraft=(await post('session')).user.draftId
  assert.ok(originalDraft)
  assert.equal((await post('session')).user.draftId,originalDraft)
  assert.equal((await post('browser/connect')).phase,'ready')
  assert.equal(browserStarts,linkedStarts)
  await db.prepare("UPDATE web_receipt_state SET data=json_set(data,'$.checked',0),revision=revision+1 WHERE kind='session' AND json_extract(data,'$.employee')='A01'").run()
  assert.equal((await post('session')).code,'SESSION_STALE')
  await httpLogin()
  assert.notEqual((await post('session')).user.draftId,originalDraft)
  assert.equal((await post('logout',{},null,{'x-web-draft':originalDraft})).status,401)
  assert.equal((await post('session')).user.remoteBrowserReady,true)
  assert.equal(browserStarts,linkedStarts)
  assert.ok(!JSON.stringify((await db.prepare('SELECT data FROM web_receipt_state').all()).results).match(/http-fixture|browser-fixture/))
  const photo=Uint8Array.from([137,80,78,71,13,10,26,10,12]);
  const batchId=crypto.randomUUID(),recognition='recognitions?batch='+batchId;
  const first=await post(recognition,photo);
  assert.equal(first.receipts.length,1);
  assert.equal((await post(recognition,photo)).cached,true);assert.equal(ocrCalls,1);
  const rows=[{...first.receipts[0],id:crypto.randomUUID(),category:'lunch',total:999}];
  const plan=await post('plans',{batchId,epoch:0,rows});
  assert.equal(plan.results[0].total,11000);assert.equal(plan.results[0].status,'eligible');assert.equal(saves,0);
  assert.equal((await post('jobs',{planId:plan.id})).status,'running');
  const job='jobs/'+plan.id;
  await post(job);await post(job);assert.equal((await post(job)).status,'uncertain');assert.equal(saves,1);
  await db.prepare("UPDATE web_receipt_state SET data=json_set(data,'$.checked',0),revision=revision+1 WHERE kind='session'").run()
  assert.equal((await post('status')).phase,'stale')
  await httpLogin()
  const recoveryJob=(await post('session')).jobs[0]
  assert.equal(recoveryJob.id,plan.id)
  assert.equal(recoveryJob.mayHaveSaved,true)
  assert.equal(recoveryJob.rows,undefined)
  assert.deepEqual((await post('history')).rows,[]);
  await post(job+'/retry');await post(job);assert.equal((await post(job)).status,'done');
  assert.equal(saves,1);assert.equal(reads,2);
  assert.equal((await post(job+'/retry')).status,'done');
  assert.equal((await post('reset')).status,404);
  const {epoch}=(await post('session')).user;
  assert.equal(epoch,0);
  const history=await post('history');
  assert.deepEqual(history.rows,[]);
  assert.equal(saves,1);
  const stored=(await db.prepare('SELECT * FROM web_receipt_state').all()).results
  assert.ok(!stored.some(r=>r.kind==='registered' && r.owner!=='other-owner'))
  assert.ok(!stored.some(r=>r.kind==='plan' && r.id===plan.id || r.kind.startsWith('ocr-') && r.id===first.source))
  const newBatch=crypto.randomUUID();
  const reupload=await post('recognitions?batch='+newBatch,photo);
  assert.equal(reupload.cached,false);
  const revised=await post('plans',{batchId:newBatch,epoch,rows:[{...rows[0],source:reupload.source,category:'meet'}]});
  assert.equal(revised.results[0].status,'eligible');assert.equal(saves,1);
  assert.ok(!JSON.stringify(stored).includes('synthetic-fixture'))
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM claim_lock').first()).n,0)
  personalRun=true;
  const ocr=await post('recognitions',Uint8Array.from([...photo,99]));
  const input={id:crypto.randomUUID(),source:ocr.source,index:0,category:'learning',date:'2026-11-06',merchant:'변경',total:1};
  const planFor=(items)=>post('plans',{batchId:crypto.randomUUID(),epoch,rows:items});
  assert.equal((await planFor([input,{...input,id:crypto.randomUUID(),category:'lunch'}])).status,409);
  assert.equal((await planFor([{...input,category:'lunch'}])).results[0].status,'unreadable');
  async function startTest(){
    const p=await planFor([input]);
    assert.equal(p.results[0].status,'eligible');
    assert.equal(p.results[0].date,personal.date);assert.equal(p.results[0].merchant,personal.merchant);assert.equal(p.results[0].total,15000);
    assert.equal(p.results[0].testDate,'2026-11-01');
    assert.equal((await post('jobs',{planId:p.id,budgetMonth:'2026-09',savePreviousMonthTest:true})).status,409);
    assert.equal((await post('jobs',{planId:p.id,budgetMonth:'2026-10'})).status,409);
    assert.equal((await post('jobs',{planId:p.id,budgetMonth:'2026-11'})).status,'running');
    const path='jobs/'+p.id;
    await post(path);await post(path);
    return path;
  }
  badDraft=true;
  let personalJob=await startTest();
  assert.equal((await post(personalJob)).status,'failed');assert.equal(personalClicks,0);
  await post(personalJob+'/cancel-unsent');
  badDraft=false;personalJob=await startTest();
  await post(personalJob);await post(personalJob);
  changed=true;assert.equal((await post(personalJob)).status,'uncertain');
  changed=false;await post(personalJob+'/retry');await post(personalJob);
  assert.deepEqual((await post(personalJob)).testResult,{passed:true,month:'2026-11',alert:alertText});
  assert.equal(personalClicks,1);
  alertText='2번째 행의 사용날짜는 기준월[2026-10]에 해당하지 않는 날짜입니다';
  personalJob=await startTest();await post(personalJob);await post(personalJob);
  assert.equal((await post(personalJob)).testResult.passed,false);
  assert.deepEqual((await post('history')).rows,history.rows);
  const unsent=await planFor([input])
  assert.equal((await post('jobs',{planId:unsent.id,budgetMonth:'2026-11'})).status,'running')
  assert.equal((await post('logout')).ok,true)
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM web_receipt_state WHERE kind='plan' OR kind LIKE 'ocr-%'").first()).n,0)
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM web_receipt_state WHERE kind='job'").first()).n,0)
  assert.equal((await post('employees',{action:'list'})).status,401)
  delete env.localLogin
  task=''
  async function signInAsManager(){
    await post('connect',{account:'admin-fixture'})
    await post('respond',{requestId:'access',decision:'approve'})
    await post('respond',{requestId:'login',values:{login_id:'admin-fixture',pw:'fixture'}})
    return post('status')
  }
  assert.equal((await signInAsManager()).code,'ACCOUNT_CHANGED')
  assert.equal((await post('session')).status,401)
  loginReport.employee='admin-fixture'
  assert.equal((await signInAsManager()).phase,'ready')
  for(const subject of ['','another-subject','site-owner']){
    const headers={'oai-authenticated-user-id':subject}
    const allowed=subject==='site-owner'
    assert.equal((await post('session',{},null,headers)).user.admin,allowed)
    assert.equal((await post('employees',{action:'list'},null,headers)).status,allowed?200:403)
  }
}
run().then(()=>console.log('통과 · 로그인·승인·판독·등록·단절 재조회·중복·권한·월 경계')).catch(e=>{console.error(e);process.exitCode=1})
