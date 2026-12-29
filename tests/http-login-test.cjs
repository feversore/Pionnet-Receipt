const assert=require('node:assert/strict')
const {Readable}=require('node:stream')
const {createHttpLoginTest}=require('../scripts/http-login-test.cjs')

const topMenuPath = '/system/menu.do?method=searchUpperMenu'
const frameset = '<frameset id="frameset_main" rows="85,*"><frame id="frame_main_top" src="' + topMenuPath + '">' +
  '<frameset id="frameset_body" cols="185,*"><frame id="frame_main_leftmenu" src="/main/LeftMenu.jsp">' +
  '<frame id="frame_body" src="/main/Welcome.jsp?viewYn=null"></frameset></frameset>'

async function compressedLogin(form, denied, logout, goMain) {
  const { createServer } = require('node:http')
  const { Agent, request } = require('undici')
  const { gzipSync } = require('node:zlib')
  let authorized = false
  let submits = 0
  const requests = []
  const userAgents = []
  const server = createServer(async (req, res) => {
    requests.push([req.method, req.url])
    userAgents.push(req.headers['user-agent'])
    res.setHeader('Content-Type', 'text/html; charset=UTF-8')
    let html
    if (req.method === 'GET' && req.url === '/index.jsp') {
      res.setHeader('Set-Cookie', 'PION_JSESSIONID=initial; Path=/')
      html = form
    } else if (req.method === 'POST' && req.url === '/common.do') {
      submits++
      let encoded = ''
      for await (const chunk of req) encoded += chunk.toString('ascii')
      authorized = req.headers.cookie === 'PION_JSESSIONID=initial' &&
        encoded === 'method=authenticate&current_sys=10&login_id=fixture&password=a%2Bb'
      if (authorized) res.setHeader('Set-Cookie', 'PION_JSESSIONID=rotated; Path=/')
      res.setHeader('Content-Encoding', 'gzip')
      html = authorized ? goMain : denied
    } else if (req.method === 'GET' && req.url === '/main/Main.do') {
      html = authorized && req.headers.cookie === 'PION_JSESSIONID=rotated' ? frameset : denied
    } else if (req.method === 'GET' && req.url === topMenuPath) {
      html = authorized && req.headers.cookie === 'PION_JSESSIONID=rotated' ? logout : denied
    } else {
      res.writeHead(404).end()
      return
    }
    res.end(res.hasHeader('Content-Encoding') ? gzipSync(html) : html)
  })
  const dispatcher = new Agent()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const local = 'http://127.0.0.1:' + server.address().port
    const login = createHttpLoginTest({request:(url, options) =>
      request(local + new URL(url).pathname + new URL(url).search, {...options, dispatcher})})
    const state = {}
    const start = await login('start', {}, state)
    assert.equal(start.phase, 'credentials')
    const result = await login('respond', {requestId:start.action.id, values:{login_id:'fixture', password:'a+b'}}, state)
    assert.equal(result.phase, 'authenticated')
    assert.equal(result.submission.outcome, 'main_redirect')
    assert.equal(result.submission.bodyMentionsMain, true)
    assert.equal(submits, 1)
    assert.deepEqual(requests, [['GET','/main/Main.do'], ['GET','/index.jsp'], ['POST','/common.do'], ['GET','/main/Main.do'], ['GET',topMenuPath]])
    assert.match(result.message, /상단 메뉴/)
    const { name, version } = require('../package.json')
    assert.deepEqual(userAgents, Array(requests.length).fill(name + '/' + version))
  } finally {
    await dispatcher.close()
    await new Promise(resolve => server.close(resolve))
  }
}

async function main(){
  const origin='https://world.pionnet.co.kr:8096'
  const form='<form name="login" method="post"><input name="login_id"><input type=password name=password><input type=hidden name=method><input type=hidden name=current_sys value=10></form><script>function fn_login(){let f=document.login;f.action="/common.do"; f.method.value="authenticate"; f.submit()}</script>'
  const logout='<a href="/common.do?method=logout">Logout</a>'
  const denied='<script>location.href="/index.jsp"</script>'
  const headers={'content-type':'text/html; charset=EUC-KR'}
  function page(html,extra={},status=200){return {statusCode:status,headers:{...headers,...extra},body:Readable.from([Buffer.from(html)])}}
  const cookie=(id,extras='')=>({'set-cookie':['PION_JSESSIONID='+id+'; Path=/; HttpOnly'+extras]})
  const fixture={requestId:'http-login',values:{login_id:'employee',password:'sample&value'}}
  let queue=[],calls=[],state={}
  const test=createHttpLoginTest({request:async(url,opts)=>{
    assert(url.startsWith(origin+'/'))
    calls.push({url,...opts})
    assert(queue.length,'unexpected company request')
    const response=queue.shift()
    if(response instanceof Error)throw response
    return response
  }})
  const step=(path,body={})=>test(path,body,state)
  queue.push(page(denied),page(form,cookie('one')),page(denied,cookie('two')),page(logout))
  const action=await step('start')
  assert.equal(action.phase,'credentials')
  assert.equal(action.stage,'login_page')
  assert.equal((await step('status')).stage,'login_page')
  assert.deepEqual(action.action.fields.map(f=>f.id),['login_id','password'])
  assert.equal((await step('respond',fixture)).phase,'authenticated')
  assert.deepEqual(calls.map(c=>[c.method,c.url.slice(origin.length)]),[['GET','/main/Main.do'],['GET','/index.jsp'],['POST','/common.do'],['GET','/main/Main.do']])
  assert.equal(calls[2].headers.cookie,'PION_JSESSIONID=one')
  assert.equal(calls[3].headers.cookie,'PION_JSESSIONID=two')
  assert.equal(calls[2].headers['content-type'],'application/x-www-form-urlencoded')
  assert.equal(calls[2].body,'method=authenticate&current_sys=10&login_id=employee&password=sample%26value')
  assert.equal(new URLSearchParams(calls[2].body).get('method'),'authenticate')
  assert.equal(new URLSearchParams(calls[2].body).get('current_sys'),'10')
  assert.equal((await step('respond',fixture)).phase,'authenticated')
  assert.equal(calls.length,4)
  assert(!JSON.stringify(state).includes('sample&value'))
  assert(!state.http.session)
  const existing={session:'active',expiresAt:Date.now()+3600000}
  calls=[]
  queue=[page(logout,cookie('rotated')),page(denied)]
  assert.equal(await test.verify(existing),true)
  assert.equal(existing.session,'rotated')
  assert.equal(await test.verify(existing),false)
  assert.deepEqual(calls.map(c=>c.headers.cookie),['PION_JSESSIONID=active','PION_JSESSIONID=rotated'])
  assert.ok(calls.every(c=>c.method==='GET'&&c.url===origin+'/main/Main.do'))
  assert.equal(await test.verify({...existing,expiresAt:Date.now()-1}),false)
  assert.equal(calls.length,2)
  for(const [first,second] of [
    [page('<title>main</title>'),page('<form>unrecognized</form>')],
    [page(denied+logout),page(form,cookie('gone','; Max-Age=0'))],
    [page(denied),page(form.replace('authenticate','unknown'),cookie('one'))],
    [page(denied),page(form,{'set-cookie':'PION_JSESSIONID=foreign; Domain=elsewhere.invalid; Path=/'})],
    [page('',{location:'https://elsewhere.invalid/'},302),null]
  ]){
    state={};queue=[first,...(second?[second]:[])];calls=[]
    assert.equal((await step('start')).phase,'failed')
    assert(!calls.some(c=>c.method==='POST'))
  }
  state={};queue=[page(denied),page(form,cookie('one')),page('',{location:'https://elsewhere.invalid/auth'},307)];calls=[]
  await step('start')
  assert.equal((await step('respond',fixture)).phase,'failed')
  assert.equal(calls.length,3)
  state={};queue=[page(denied),page(form,cookie('one'))];calls=[]
  await step('start')
  assert.equal((await step('respond',{...fixture,values:{login_id:'employee',password:'🙂'}})).phase,'failed')
  assert.equal(calls.length,2)
  state={};queue=[page(denied),page(form,cookie('one')),page(logout),page(denied)]
  await step('start')
  assert.equal((await step('respond',fixture)).phase,'failed')
  state={};queue=[new Error('test connection error'),page(form,cookie('one')),page(''),page(logout)];calls=[]
  assert.equal((await step('start')).phase,'credentials')
  assert.equal((await step('respond',{...fixture,values:{login_id:'employee',password:'한글+ &'}})).phase,'authenticated')
  assert.equal(calls[2].body,'method=authenticate&current_sys=10&login_id=employee&password=%C7%D1%B1%DB%2B+%26')
  state={};queue=[page(logout)]
  assert.equal((await step('start')).phase,'authenticated')

  // Report only the observed stage, approved code and HTTP status. Keep the main
  // error when fallback to the login endpoint also fails, without returning HTML.
  state = {}
  calls = []
  queue = [
    Object.assign(new Error('private fixture detail'), { code: 'ENOTFOUND' }),
    page('<h1>private fixture detail</h1>', {}, 502),
  ]
  const upstream = await step('start')
  assert.deepEqual([upstream.stage, upstream.code, upstream.httpStatus], ['login_page', 'UPSTREAM_HTTP_STATUS', 502])
  assert.deepEqual(upstream.mainCheck, { stage: 'main_check', code: 'ENOTFOUND' })
  assert(!JSON.stringify(upstream).includes('private fixture detail'))
  assert.deepEqual(calls.map(call => call.method), ['GET', 'GET'])

  state = {}
  queue = [page(denied), page('<h1>unknown form</h1>')]
  const mismatch = await step('start')
  assert.deepEqual([mismatch.stage, mismatch.code, mismatch.httpStatus], ['login_page', 'LOGIN_FORM_MISMATCH', 200])
  assert(!mismatch.action)

  state = {}
  queue = [page(denied), Object.assign(new Error('sample password'), { code: 'untrusted provider message' })]
  const transport = await step('start')
  assert.deepEqual([transport.stage, transport.code, transport.httpStatus], ['login_page', 'CONNECTION_FAILED', undefined])
  assert(!JSON.stringify(transport).includes('sample password'))

  state = {}
  queue = [page(denied), page(form, cookie('one')), page('<p>private detail</p>', {}, 503)]
  await step('start')
  const postFailure = await step('respond', fixture)
  assert.deepEqual([postFailure.stage, postFailure.code, postFailure.httpStatus], ['submit', 'UPSTREAM_HTTP_STATUS', 503])

  for (const [main, code, status] of [
    [page(denied), 'LOGIN_REQUIRED_AFTER_SUBMIT', 200],
    [page(form), 'LOGIN_REQUIRED_AFTER_SUBMIT', 200],
    [page('', { location: '/index.jsp' }, 302), 'LOGIN_REQUIRED_AFTER_SUBMIT', 302],
    [page('<p>unknown main markup</p>'), 'MAIN_UNVERIFIED', 200],
  ]) {
    state = {}
    queue = [page(denied), page(form, cookie('one')), page(''), main]
    await step('start')
    const verified = await step('respond', fixture)
    assert.deepEqual([verified.stage, verified.code, verified.httpStatus], ['verify_main', code, status])
  }
  state = {}
  queue = [page('<script>function logout(){location.href="/index.jsp"}</script>' + logout)]
  assert.equal((await step('start')).phase, 'authenticated')

  const korean = { 'content-type': 'text/html; charset=UTF-8' }
  const goMain = '<script>top.location.replace("/main/Main.do");</script>'
  await compressedLogin(form, denied, logout, goMain)
  const { gzipSync, deflateSync, brotliCompressSync } = require('node:zlib')
  for (const [encoding, bytes, expected] of [
    ['br', brotliCompressSync(goMain), 'main_redirect'],
    ['deflate', deflateSync(goMain), 'main_redirect'],
    ['gzip, br', brotliCompressSync(gzipSync(goMain)), 'main_redirect'],
    ['gzip', Buffer.from('not compressed'), 'INVALID_CONTENT_ENCODING'],
    ['gzip', gzipSync(Buffer.alloc(1024 * 1024 + 1)), 'PAGE_TOO_LARGE'],
    ['unknown', Buffer.from('unknown encoding'), 'UNSUPPORTED_CONTENT_ENCODING'],
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('one')), page(bytes, {'content-encoding':encoding}), page(denied)]
    await step('start')
    const result = await step('respond', fixture)
    if (expected === 'main_redirect') {
      assert.equal(result.submission.outcome, expected)
      assert.equal(result.submission.contentEncoding, encoding)
      assert.equal(result.code, 'LOGIN_REQUIRED_AFTER_SUBMIT')
      assert.match(result.message, /이동하도록 응답/)
    } else {
      assert.equal(result.code, expected)
      assert.equal(result.stage, 'submit')
      assert.equal(calls.length, 3)
    }
  }
  const popup = 'alert("세션을 확인해 주세요."); if (opener != null) { if (opener.opener !== undefined) {' +
    'opener.opener.top.location.href="/index.jsp"; opener.close(); self.close();' +
    '} else { opener.top.location.href = \'/index.jsp\'; self.close(); } } else {top.location.href="/index.jsp";}'
  for (const [markup, code] of [
    ['<script>' + popup + '</script>', 'LOGIN_REQUIRED_AFTER_SUBMIT'],
    ['<script>' + popup.replace('top.location.href="/index.jsp";}', 'top.location.href="/other.do";}') + '</script>', 'MAIN_UNVERIFIED'],
    ['<script>function legacyRedirect(){' + popup + '}</script>', 'MAIN_UNVERIFIED'],
    ['<script>const quoted = ' + JSON.stringify(popup) + ';</script>', 'MAIN_UNVERIFIED'],
    ['<textarea><script>' + popup + '</script></textarea>', 'MAIN_UNVERIFIED'],
  ]) {
    state = {}
    queue = [page(denied), page(form, cookie('one')), page(goMain), page(markup, korean)]
    await step('start')
    assert.equal((await step('respond', fixture)).code, code)
  }
  const exceptionName = 'kr.co.pionworld.biz.AuthenticationException'
  const report = '<table><tr><th>에러 메시지</th><td>' + exceptionName + '</td></tr>' +
    '<tr><th>에러&nbsp;스택 추적 정보</th><td><pre>' + exceptionName + ' at private-fixture-frame</pre></td></tr></table>'
  state = {}
  calls = []
  queue = [page(denied), page(form, cookie('private-fixture-cookie')), page(report, korean)]
  await step('start')
  const exception = await step('respond', fixture)
  assert.deepEqual([exception.phase, exception.stage, exception.code, exception.httpStatus],
    ['failed', 'submit', 'UPSTREAM_AUTH_EXCEPTION', 200])
  assert.equal(exception.submission.outcome, 'authentication_exception')
  assert.equal(exception.submission.mainCookieAttached, undefined)
  assert.equal(calls.length, 3)
  assert.equal((await step('respond', fixture)).code, 'UPSTREAM_AUTH_EXCEPTION')
  assert.equal(calls.length, 3)
  assert.doesNotMatch(JSON.stringify(exception), /private-fixture|kr\.co\.pionworld|sample&value/)
  const rejected = '<script>alert("아이디 또는 비밀번호가 일치하지 않습니다."); history.back();</script>'
  for (const [post, outcome] of [
    [page('', { location: '/main/Main.do' }, 303), 'main_redirect'],
    [page(goMain), 'main_redirect'],
    [page(denied), 'login_return'],
    [page(form, cookie('one')), 'login_return'],
    [page(rejected, korean), 'credential_rejected'],
    [page('<p>' + exceptionName + '</p>', korean), 'unclassified'],
    [page('<!--' + report + '--><div hidden>' + report + '</div>', korean), 'unclassified'],
    [page('<script type="text/plain">' + report + '</script>', korean), 'unclassified'],
    [page(report.replace(/AuthenticationException/g, 'AuthenticationExceptionExample'), korean), 'unclassified'],
    [page('<script>alert("private fixture details");</script>'), 'script_notice'],
    [page('<script>alert("private fixture details");history.go(-1);</script>'), 'history_back'],
    [page('<script>window.history.back();</script>'), 'history_back'],
    [page('<script>function previous(){history.back();}</script>'), 'unclassified'],
    [page('<script>// history.back();</script>'), 'unclassified'],
    [page('<script>alert("private fixture details");</script>' + goMain), 'main_redirect'],
    [page('   '), 'empty_body'],
    [page('<script>function report(){alert("비밀번호가 일치하지 않습니다.");}</script>', korean), 'unclassified'],
    [page('<template>' + rejected + '</template>', korean), 'unclassified'],
    [page('<textarea>' + rejected + '</textarea>', korean), 'unclassified'],
    [page('<form hidden>' + rejected + '</form>', korean), 'unclassified'],
    [page('<p>private fixture details</p>'), 'unclassified'],
    [page('', { location: '/other.do' }, 302), 'other_redirect'],
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('one')), post, page(denied)]
    await step('start')
    const result = await step('respond', fixture)
    assert.equal(result.submission.outcome, outcome)
    assert.equal(result.submission.httpStatus, post.statusCode)
    assert.equal(result.submission.postCookieAttached, true)
    assert.equal(result.submission.mainCookieAttached, true)
    assert.equal(result.code, 'LOGIN_REQUIRED_AFTER_SUBMIT')
    if (outcome === 'unclassified') assert.match(result.message, /별도로 조회한/)
    assert.equal(calls.filter(call => call.method === 'POST').length, 1)
    assert(!JSON.stringify(result).includes('private fixture details'))
  }

  // The diagnostic describes the outgoing main request, even if the connection fails.
  // A literal path mentioned in a comment is not evidence of a redirect.
  const comment = '<!-- /main/Main.do private-response-marker -->'
  for (const [post, outcome, mentionsMain, sessionCookie, nextCookie, responseType] of [
    [page(goMain), 'main_redirect', true, 'retained', 'before-secret', 'text/html'],
    [page(comment, {...cookie('after-secret'), 'content-type':'text/plain; private=private-header-marker'}),
      'unclassified', true, 'replaced', 'after-secret', 'text/plain'],
    [page('', {location:'/main/Main.do', ...cookie('gone-secret','; Max-Age=0')}, 302),
      'main_redirect', false, 'expired', null, 'text/html'],
    [page('', {'content-type':'private-header-marker'}), 'empty_body', false, 'retained', 'before-secret', 'other'],
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('before-secret')), post, new Error('unavailable')]
    await step('start')
    const result = await step('respond', fixture)
    assert.equal(result.stage, 'verify_main')
    assert.deepEqual(result.submission, {
      outcome, httpStatus:post.statusCode, responseType, contentEncoding:'identity',
      bodyMentionsMain:mentionsMain, sessionCookie, postCookieAttached:true, mainCookieAttached:Boolean(nextCookie),
    })
    assert.equal(calls[3].headers.cookie, nextCookie ? 'PION_JSESSIONID=' + nextCookie : undefined)
    assert.equal(calls.filter(call => call.method === 'POST').length, 1)
    assert.doesNotMatch(JSON.stringify(result), /before-secret|after-secret|gone-secret|private-(response|header)-marker|sample&value/)
  }
  assert.equal(postFailure.submission.responseType, 'text/html')
  assert.equal(postFailure.submission.mainCookieAttached, undefined)
  assert.equal(postFailure.submission.bodyMentionsMain, undefined)

  // Only the menu actually embedded in Main.do may provide evidence for the frameset.
  for (const [menu, expected] of [
    [page('<p>private-employee-name</p><img onclick="javascript:fn_logOut();">'), 'authenticated'],
    [page('<p>private-employee-name</p><img alt="Logout">'), 'main_reached'],
    [page('<div hidden><button>Logout</button></div>'), 'main_reached'],
    [page(denied + logout), 'LOGIN_REQUIRED_AFTER_SUBMIT'],
    [page(form), 'LOGIN_REQUIRED_AFTER_SUBMIT'],
    [page('', {location:'/index.jsp'}, 302), 'LOGIN_REQUIRED_AFTER_SUBMIT'],
    [page(logout, cookie('gone', '; Max-Age=0')), 'LOGIN_REQUIRED_AFTER_SUBMIT'],
    [page('', {}, 503), 'main_reached'],
    [page('', {}, 403), 'UPSTREAM_HTTP_STATUS'],
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('before')), page(goMain, cookie('after')), page(frameset), menu]
    await step('start')
    const result = await step('respond', fixture)
    assert.equal(result.code || result.phase, expected)
    if (result.code) assert.equal(result.stage, 'verify_menu')
    if (menu.statusCode === 503) assert.equal(result.menuError.httpStatus, 503)
    assert.equal(calls.length, 5)
    const child = calls[4]
    assert.deepEqual([child.url, child.method, child.headers.cookie, child.body], [origin + topMenuPath, 'GET', 'PION_JSESSIONID=after', undefined])
    assert.doesNotMatch(JSON.stringify(result), /private-employee-name|PION_JSESSIONID=/)
  }
  for (const [post, shell] of [
    [page('unclassified response'), frameset],
    [page(goMain), frameset.replace('frame_main_leftmenu', 'other_frame')],
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('start')), post, page(shell), page('no logout control')]
    await step('start')
    assert.equal((await step('respond', fixture)).code, 'MAIN_FRAME_UNVERIFIED')
  }
  for (const inactive of [
    '<frame src="https://elsewhere.invalid' + topMenuPath + '">',
    '<frame src="' + topMenuPath + '&amp;extra=1">',
    '<frame hidden src="' + topMenuPath + '">',
    '<iframe src="' + topMenuPath + '" srcdoc="local"></iframe>',
    '<noframes><iframe src="' + topMenuPath + '"></iframe>' + logout + '</noframes>',
    '<script>const example = \'<frame src="' + topMenuPath + '">\'</script>',
    "<div title='<frame src=\"" + topMenuPath + "\">'></div>",
    '<base href="https://elsewhere.invalid/"><frame src="' + topMenuPath + '">',
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('start')), page(goMain), page('<frameset>' + inactive + '</frameset>')]
    await step('start')
    const result = await step('respond', fixture)
    assert.equal(result.code, 'MAIN_FRAME_UNVERIFIED')
    assert.equal(calls.length, 4)
  }
  state = {}
  calls = []
  const relativeMenu = '<frame src="../system/menu.do?method=searchUpperMenu">'
  queue = [page('<frameset>' + relativeMenu + relativeMenu + '</frameset>', cookie('start')), page(logout)]
  assert.equal((await step('start')).phase, 'authenticated')
  assert.deepEqual(calls.map(call => call.url), [origin + '/main/Main.do', origin + topMenuPath])

  for (const [markup, expected] of [
    ['<a href="/common.do?current_sys=10&amp;method=logout"><i></i></a>', 'authenticated'],
    ['<input type="button" value="로그아웃">', 'authenticated'],
    ['<input type="image" alt="로그아웃" src="/img/exit.png">', 'authenticated'],
    ['<frameset rows="100%"><frame src="/menu.do"></frameset>', 'MAIN_FRAME_UNVERIFIED'],
    ['<iframe src="/part.do"></iframe>', 'MAIN_FRAME_UNVERIFIED'],
    ['<!-- <a href="/logout.do"></a> --><script>function logout(){}</script>', 'MAIN_UNVERIFIED'],
    ['<a href="https://other.invalid/logout.do"><i></i></a>', 'MAIN_UNVERIFIED'],
  ]) {
    state = {}
    calls = []
    queue = [page(denied), page(form, cookie('one')), page(goMain), page(markup, korean)]
    await step('start')
    const result = await step('respond', fixture)
    assert.equal(result.code || result.phase, expected)
    assert.equal(calls.length, 4)
  }

  state = {}
  calls = []
  queue = [
    page(denied, { 'set-cookie': 'PION_JSESSIONID=main_only; HttpOnly' }),
    page(form, { 'set-cookie': 'PION_JSESSIONID=initial; HttpOnly' }),
    page(goMain, { 'set-cookie': 'PION_JSESSIONID=rotated; HttpOnly' }),
    page(logout),
  ]
  await step('start')
  assert.equal((await step('respond', fixture)).phase, 'authenticated')
  assert.equal(calls[1].headers.cookie, undefined)
  assert.equal(calls[2].headers.cookie, 'PION_JSESSIONID=initial')
  assert.equal(calls[3].headers.cookie, 'PION_JSESSIONID=rotated')

  for (const markup of [
    '<a href="https://other.invalid/logout">로그아웃</a>',
    '<a href="#">로그아웃</a><a>로그아웃</a><a href="javascript:void(0)">로그아웃</a>',
    '<button hidden>로그아웃</button><input type="button" value="로그아웃" disabled>',
    '<div style="display:none;"><div><a href="/logout.do">로그아웃</a></div></div>',
    '<fieldset inert><button>로그아웃</button></fieldset>',
    '<button aria-hidden="true">로그아웃</button>',
    '<button formaction="https://other.invalid/">로그아웃</button>',
    '<form action="https://other.invalid/"><button>로그아웃</button></form>',
  ]) {
    state = {}
    queue = [page(denied), page(form, cookie('one')), page(goMain), page(markup, korean)]
    await step('start')
    assert.equal((await step('respond', fixture)).code, 'MAIN_UNVERIFIED')
  }
  for (const markup of [
    '<script>"use strict"; location.replace("/index.jsp")</script>',
    '<meta HTTP-EQUIV="refresh" content="0; URL=/index.jsp">',
  ]) {
    state = {}
    queue = [page(denied), page(form, cookie('one')), page(goMain), page(markup + logout)]
    await step('start')
    assert.equal((await step('respond', fixture)).code, 'LOGIN_REQUIRED_AFTER_SUBMIT')
  }
  state = {}
  calls = []
  queue = [page(denied), page(form, cookie('one')), page(rejected, korean), page(logout)]
  await step('start')
  const conflict = await step('respond', fixture)
  assert.equal(conflict.code, 'CONFLICTING_LOGIN_EVIDENCE')
  assert.equal(conflict.phase, 'failed')
  assert.equal(conflict.submission.outcome, 'credential_rejected')
  assert.equal(calls.filter(call => call.method === 'POST').length, 1)
  console.log('통과 · HTTP 로그인 테스트 (합성 HTTP 응답, 폼 확인, 세션 회전, 메인 재조회)')
}
main().catch(e=>{console.error(e);process.exitCode=1})
