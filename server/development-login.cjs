const { createHttpLoginTest } = require('../scripts/http-login-test.cjs')

// Only this development server owns the intranet cookie. A web device can resume
// its pending form until the timeout, but cannot choose another device's session.
function createDevelopmentLogin({code, directLogin = createHttpLoginTest()} = {}) {
  const pending = new Map()
  let nextCodeAttempt = 0
  const failure = (code, message, status=409) => Object.assign(Error(message), {code,status})
  function close(device) {
    const run = pending.get(device)
    if (!run) return
    pending.delete(device)
    clearTimeout(run.timer)
  }
  function checkAccess(body,loopback) {
    if (loopback) return
    if (Date.now() < nextCodeAttempt) throw failure('ACCESS_CODE_RATE_LIMITED','잠시 후 다시 시도해 주세요.',429)
    if (!code || body.accessCode !== code) {
      nextCodeAttempt = Date.now()+1500
      throw failure('ACCESS_CODE_INVALID','개발 PC 터미널의 접속 코드 8자리를 확인해 주세요.',403)
    }
  }
  async function perform(device, action, body, onVerifiedSession) {
    let run = pending.get(device)
    if (action === 'start') {
      if (run?.busy) throw failure('BUSY','이전 로그인 요청을 처리하고 있습니다.')
      if (!run && pending.size >= 8) throw failure('LOGIN_CAPACITY','잠시 후 다시 시도해 주세요.',429)
      close(device)
      run = {state:{}, busy:false, timer:setTimeout(()=>close(device),300000)}
      run.timer.unref()
      pending.set(device,run)
    }
    if (!run) throw failure('SESSION_EXPIRED','회사 로그인 시간이 지났습니다. 다시 연결해 주세요.')
    if (run.busy) throw failure('BUSY','이전 로그인 요청을 처리하고 있습니다.')
    run.busy=true
    try {
      if (action==='respond' && !/^[-A-Za-z0-9_]{1,40}$/.test(typeof body.values?.login_id==='string'?body.values.login_id:'')) {
        throw failure('INVALID_CREDENTIAL_INPUT','회사 아이디를 확인해 주세요.',400)
      }
      const result=await directLogin(action,body,run.state,onVerifiedSession)
      if (pending.get(device)!==run) throw failure('SESSION_EXPIRED','회사 로그인 시간이 지났습니다. 다시 연결해 주세요.')
      if (result.phase!=='credentials') close(device)
      return result
    } catch(error) {
      if (pending.get(device)===run) close(device)
      throw error
    } finally { run.busy=false }
  }
  return {checkAccess,perform,close,waiting:device=>pending.has(device)}
}
module.exports={createDevelopmentLogin}
