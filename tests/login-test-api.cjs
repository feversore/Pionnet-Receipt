const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')
const { request } = require('undici')
const { openLocalDatabase } = require('../server/local-db.cjs')
const { createLocalApi } = require('../server/local-api.cjs')
const { createDevServer } = require('../scripts/dev.cjs')

const members={
  '90000001':{loginId:'manager',name:'테스트 관리자',corporateCard:{first4:'1234',last4:'0456'}},
  '90000002':{loginId:'new-staff',name:'테스트 직원',corporateCard:{first4:'1111',last4:'0007'}},
  '90000003':{name:'개인카드 직원',corporateCard:null}
}
const teamSettings=JSON.stringify(members)

async function migration() {
  const SQL = await require('sql.js')()
  const db = new SQL.Database()
  const apply = name=>db.exec(fs.readFileSync(path.join(__dirname,'../drizzle',name),'utf8'))
  try {
    apply('0000_receipts.sql')
    db.run("INSERT INTO device_request VALUES ('staff','a','1',1),('staff','b','2',1),('pending','c','3',0)")
    apply('0001_employee_registration.sql')
    assert.deepEqual(db.exec('SELECT employee,is_admin FROM employee_registration'),[])
    assert.equal(db.exec('SELECT count(*) FROM device_request')[0].values[0][0],3)
  } finally {db.close()}
}

async function mobileAccess(employeeDB,directLogin) {
  const api=createLocalApi({employeeDB,directLogin,teamSettings})
  const host='192.168.1.7:3100', origin='https://'+host
  const first={ip:'192.168.1.8',cookie:''}, second={ip:'192.168.1.9',cookie:''}
  async function post(route,body={},encrypted=true,device=first) {
    const req=Readable.from([Buffer.from(JSON.stringify(body))])
    req.headers={host,origin,cookie:device.cookie,'content-type':'application/json'}
    req.method='POST'
    req.originalUrl='/api/web/'+route
    req.socket={encrypted,remoteAddress:device.ip}
    let status,data
    await api(req,{writeHead(code,headers){
      status=code
      if(headers['set-cookie'])device.cookie=headers['set-cookie'].split(';')[0]
    },end(bytes){data=JSON.parse(bytes)}})
    return {status,...data}
  }
  assert.deepEqual(await post('bootstrap'),{status:200,ok:true,loginMethod:'http'})
  const input={account:'manager'}
  assert.equal((await post('connect',input,false)).status,403)
  assert.equal((await post('connect',{...input,account:''})).code,'INVALID_CREDENTIAL_INPUT')
  assert.equal((await post('connect',input)).phase,'credentials')
  const other=(route,body)=>post(route,body,true,second)
  assert.deepEqual(await other('bootstrap'),{status:200,ok:true,loginMethod:'http'})
  assert.notEqual(first.cookie,second.cookie)
  assert.equal((await other('connect',{account:'new-staff'})).phase,'credentials')
  const results=await Promise.all([
    post('respond',{account:'manager',password:'test-password'}),
    other('respond',{account:'new-staff',password:'test-password'})
  ])
  for(const result of results)assert.equal(result.loginSucceeded,true)
  assert.equal((await post('session')).user.card.last,'0456')
  assert.equal((await other('session')).user.card.last,'0007')
  await post('logout')
  assert.equal((await post('session')).code,'AUTH')
  assert.equal((await other('session')).user.card.last,'0007')
  await other('logout')
}

async function hostedHttpLogin() {
  const {webGateway}=await import('../server/gateway.mjs')
  const {createWorkerHttpLogin}=await import('../server/worker-http-login.mjs')
  const {Response,Request}=require('undici')
  globalThis.Response ||= Response
  globalThis.crypto ||= require('node:crypto').webcrypto
  const db=await openLocalDatabase()
  await db.prepare('CREATE TABLE device_request(employee TEXT, approved INTEGER)').run()
  await db.prepare("INSERT INTO device_request VALUES('staff',1),('pending',0)").run()
  const env={DB:db,httpClaims:true,RECEIPT_TEAM_MEMBERS_JSON:teamSettings,RECEIPT_OWNER_SITE_SUBJECT:'site-owner'}
  const form='<form name="login" method="post"><input name="login_id"><input type=password name=password><input type=hidden name=method><input type=hidden name=current_sys value=10></form><script>function fn_login(){let f=document.login;f.action="/common.do"; f.method.value="authenticate"; f.submit()}</script>'
  const upstream=[],origin='https://receipts.test'
  let cookie='',accept=true
  const fetchCompany=async(url,opts)=>{
    assert.equal(new URL(url).origin,'https://world.pionnet.co.kr:8096')
    assert.equal(opts.redirect,'manual')
    const path=new URL(url).pathname
    upstream.push(path)
    if(path==='/index.jsp')return new Response(form,{headers:{'set-cookie':'PION_JSESSIONID=pre-login; Path=/','content-type':'text/html;charset=UTF-8'}})
    if(path==='/common.do'){
      assert.equal(opts.method,'POST')
      assert.equal(opts.headers.cookie,'PION_JSESSIONID=pre-login')
      assert.equal(new URLSearchParams(opts.body).get('password'),'fixture-pass')
      return new Response('',{status:302,headers:{location:'/main/Main.do','set-cookie':'PION_JSESSIONID=rotated; Path=/'}})
    }
    assert.equal(path,'/main/Main.do')
    return new Response(accept && opts.headers.cookie==='PION_JSESSIONID=rotated'?'<a href="/common.do?method=logout">Logout</a>':'<script>location.href="/index.jsp"</script>')
  }
  async function post(route,body={}){
    // Each request gets a fresh adapter as it would on different Worker isolates.
    const r=await webGateway(new Request(origin+'/api/web/'+route,{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)}),
      {...env,httpLogin:createWorkerHttpLogin(fetchCompany)})
    if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
    return r.json()
  }
  assert.deepEqual(await post('bootstrap'),{ok:true,loginMethod:'http'})
  assert.equal((await post('connect',{account:' '})).code,'INVALID_CREDENTIAL_INPUT')
  assert.equal(upstream.length,0)
  assert.equal((await post('connect',{account:'manager'})).phase,'credentials')
  assert.deepEqual(await post('respond',{account:'manager',password:'fixture-pass'}),{phase:'ready',loginSucceeded:true})
  assert.deepEqual(upstream,['/main/Main.do','/index.jsp','/common.do','/main/Main.do'])
  assert.equal((await post('session')).user.admin,false)
  const manager=(await post('session')).user
  assert.equal(manager.card.last,'0456')
  assert.deepEqual(manager.member,{name:'테스트 관리자'})
  assert.doesNotMatch(JSON.stringify(manager),/90000001|90000002|manager/)
  assert.equal((await post('card',{first:'9999',last:'0007'})).code,'NOT_FOUND')
  await db.prepare("INSERT INTO web_receipt_state(owner,kind,id,revision,data) VALUES(?,'profile','card',1,?)")
    .bind(manager.owner,JSON.stringify({epoch:4,card:{first:'8888',last:'7777'}})).run()
  assert.equal((await post('session')).user.card.last,'0456')
  env.RECEIPT_TEAM_MEMBERS_JSON=JSON.stringify({...members,'90000001':{...members['90000001'],corporateCard:null}})
  assert.equal((await post('session')).user.card,null)
  assert.equal((await post('plans',{batchId:crypto.randomUUID(),epoch:4,rows:[{category:'lunch'}]})).code,'NO_CORPORATE_CARD')
  env.RECEIPT_TEAM_MEMBERS_JSON='{}'
  assert.equal((await post('session')).user.member,null)
  assert.equal((await post('recognitions')).code,'TEAM_MEMBER')
  env.RECEIPT_TEAM_MEMBERS_JSON=teamSettings
  assert.equal((await post('browser/connect')).code,'HTTP_CLAIMS')
  assert.equal((await post('status')).loginSucceeded,undefined)
  assert.equal((await post('connect',{account:'manager'})).loginSucceeded,undefined)
  assert.ok(!JSON.stringify((await db.prepare('SELECT data FROM web_receipt_state').all()).results).match(/fixture-pass|pre-login|rotated/))
  await post('logout')
  accept=false
  await post('connect',{account:'staff'})
  const failure=await post('respond',{account:'staff',password:'fixture-pass'})
  assert.equal(failure.phase,'failed')
  assert.equal(failure.loginSucceeded,undefined)
  assert.equal((await post('session')).code,'AUTH')
}

async function run() {
  const {teamMemberFor}=await import('../server/team-members.mjs')
  assert.equal(teamMemberFor(teamSettings,'90000003').card,null)
  assert.equal(teamMemberFor(teamSettings,'unknown'),null)
  assert.throws(()=>teamMemberFor('{broken','manager'),{code:'TEAM_CONFIG'})
  assert.throws(()=>teamMemberFor(JSON.stringify({...members,'99':members['90000001']}),'manager'),{code:'TEAM_CONFIG'})
  assert.throws(()=>teamMemberFor(JSON.stringify({'1':{name:'A',corporateCard:{first4:'1234',last4:456}}}),'1'),{code:'TEAM_CONFIG'})
  await migration()
  await hostedHttpLogin()
  const employeeDB=await openLocalDatabase()
  await employeeDB.prepare('INSERT INTO employee_registration(employee,is_admin) VALUES(?,1)').bind('manager').run()
  const upstream=[]
  async function directLogin(action,body,state,onVerifiedSession){
    upstream.push(action)
    if(action==='start')return {phase:'credentials'}
    assert.equal(body.values.password,'test-password')
    onVerifiedSession?.({session:'fixture-cookie',expiresAt:Date.now()+600000,charset:'utf-8'})
    return {phase:'authenticated',submission:{outcome:'main_redirect'}}
  }
  await mobileAccess(employeeDB,directLogin)
  assert.deepEqual(upstream,['start','start','respond','respond'])
  upstream.length=0
  const server=createDevServer({employeeDB,directLogin,teamSettings})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  function client() {
    let cookie=''
    return async (route,body={},headers={})=>{
      const res=await request(origin+'/api/web/'+route,{method:'POST',headers:{origin,cookie,'content-type':'application/json',connection:'close',...headers},body:JSON.stringify(body)})
      if(res.headers['set-cookie'])cookie=res.headers['set-cookie'].split(';')[0]
      const bodyText=await res.body.text()
      const result=res.headers['content-type'].includes('application/json') ? JSON.parse(bodyText) : {message:bodyText}
      return {status:res.statusCode,...result}
    }
  }
  const admin=client(), staff=client(), second=client()
  async function login(post,account) {
    await post('bootstrap')
    assert.equal((await post('connect',{account})).phase,'credentials')
    const signed=await post('respond',{account,password:'test-password'})
    assert.equal(signed.phase,'ready')
    assert.equal(signed.loginSucceeded,true)
    assert.equal((await post('status')).loginSucceeded,undefined)
    return (await post('session')).user
  }
  try {
    for(const [url,fragment] of [['/','/src/main.js'],['/coding-list/','connect.html?success=1'],['/coding-list/connect.html','로그인 성공']]){
      const page=await request(origin+url,{headers:{connection:'close'}})
      assert.equal(page.statusCode,200)
      assert.ok((await page.body.text()).includes(fragment))
    }
    await staff('bootstrap')
    assert.equal((await staff('connect',{account:'new-staff'},{origin:'https://elsewhere.invalid'})).status,403)
    assert.deepEqual(upstream,[])
    assert.equal((await login(staff,'new-staff')).card.last,'0007')
    await staff('logout')
    const owner=await login(admin,'manager')
    assert.equal(owner.admin,true)
    assert.equal(owner.card.last,'0456')
    assert.equal((await admin('card',{first:'0000',last:'1234'})).status,404)
    for(let i=0;i<2;i++)assert.equal((await admin('employees',{action:'approve',employee:'new-staff'})).status,200)
    assert.deepEqual((await admin('employees',{action:'list'})).users,['new-staff'])
    assert.equal((await staff('connect',{account:'new-staff'})).phase,'credentials')
    const before=upstream.length
    assert.equal((await staff('respond',{account:'manager',password:'test-password'})).code,'ACCOUNT_CHANGED')
    assert.equal(upstream.length,before)
    assert.equal((await staff('respond',{account:'new-staff',password:'test-password'})).phase,'ready')
    const user=(await staff('session')).user
    assert.equal(user.admin,false)
    assert.equal(user.card.last,'0007')
    for(const action of ['list','approve','revoke'])
      assert.equal((await staff('employees',{action,employee:'new-staff',admin:true})).status,403)
    assert.equal((await staff('card',{first:'1111',last:'9999'})).status,404)
    assert.equal((await login(second,'new-staff')).card.last,'0007')
    await admin('employees',{action:'revoke',employee:'new-staff'})
    for(const post of [staff,second])assert.equal((await post('session')).user.admin,false)
    const unlisted=await login(client(),'valid-company-account')
    assert.equal(unlisted.member,null)
    assert.equal(unlisted.card,null)
    assert.equal(unlisted.admin,false)
    await admin('logout')
    assert.equal((await admin('employees',{action:'list'})).status,401)
    assert.equal((await login(admin,'manager')).card.last,'0456')
    console.log('통과 · 회사 로그인, 사전 등록 없는 세션, 관리자 권한, 팀원 JSON 카드 배정·회수, 두 기기 동시 로그인과 세션 분리')
  } finally {await new Promise(resolve=>server.close(resolve))}
}
run().catch(error=>{console.error(error);process.exitCode=1})
