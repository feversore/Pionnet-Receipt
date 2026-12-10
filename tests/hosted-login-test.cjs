const assert = require('node:assert/strict')

async function main() {
  const {createHostedLoginTest} = await import('../scripts/hosted-login-test.mjs')
  const origin = 'https://world.pionnet.co.kr:8096'
  const mainUrl = origin + '/main/Main.do'
  const success = {phase:'finished',report:{finalUrl:mainUrl,loginFormVisible:false,marker:'logout'}}
  const originAction = {phase:'action',action:{id:'origin',origin,type:'browser_origin_access'}}
  const credentials = {phase:'action',action:{id:'sign-in',origin,type:'browser_authentication',fields:[{id:'password',type:'password',label:'비밀번호'}],options:[]}}
  const results = []
  const submitted = []
  const closed = []
  let count = 0
  const check = createHostedLoginTest({
    key:'fixture',model:'fixture',
    async createSession(key,task,model) {
      assert.equal(key,'fixture')
      assert.equal(model,'fixture')
      assert(task.indexOf(mainUrl)<task.indexOf(origin+'/index.jsp'))
      return {id:'run-'+(++count)}
    },
    async inspectSession() { const next=results.shift(); if(next instanceof Error)throw next; return next },
    async sendResponse(key,id,data) { submitted.push(data) },
    async callAgent(key,path,method) { assert.equal(method,'DELETE');closed.push(path) }
  })
  let state={}
  const step=(path,body={})=>check(path,body,state)
  assert.equal((await step('start')).phase,'working')
  assert.equal((await step('start')).phase,'working')
  assert.equal(count,1)
  results.push(originAction,originAction,credentials,credentials,success)
  assert.equal((await step('status')).phase,'working')
  assert.equal((await step('status')).phase,'working')
  assert.deepEqual(submitted,[{requestId:'origin',decision:'approve'}])
  assert.deepEqual((await step('status')).action,credentials.action)
  const form={requestId:'sign-in',values:{password:'fixture-password'}}
  assert.equal((await step('respond',form)).phase,'working')
  assert.equal(submitted[1].values.password,form.values.password)
  assert(!JSON.stringify(state).includes('fixture-password'))
  assert.equal((await step('status')).phase,'working')
  assert.equal((await step('status')).phase,'authenticated')
  assert.equal((await step('status')).phase,'authenticated')
  assert.deepEqual(closed,['/run-1'])
  state={}
  await step('start'); results.push(success)
  assert.equal((await step('status')).phase,'authenticated') // Already signed in.
  for(const next of [
    {phase:'finished',report:{...success.report,finalUrl:origin+'/index.jsp'}},
    {phase:'finished',report:{...success.report,loginFormVisible:true}},
    {phase:'finished',report:{...success.report,marker:'page_title'}},
    {phase:'action',action:{...originAction.action,origin:'https://example.test'}},
    Error('연결을 확인할 수 없습니다.')
  ]){
    state={}
    await step('start');results.push(next)
    assert.equal((await step('status')).phase,'failed')
    assert.equal(closed.at(-1),'/run-'+count)
  }
  assert.equal(submitted.length,2)
  state={};await step('start');await step('close');assert.equal(closed.at(-1),'/run-'+count)
  console.log('통과 · 호스팅 브라우저 로그인 테스트 (합성 세션 및 승인 응답)')
}

main().catch(error=>{console.error(error);process.exitCode=1})
