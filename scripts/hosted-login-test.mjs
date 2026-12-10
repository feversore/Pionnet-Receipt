import { agentCall, browserNavigationCode, inspectAgent, intranetMain, intranetOrigin, intranetStart, newAgent, respond } from '../server/agent.mjs'

const task = [
  'Read-only login check. Work only in this hosted browser. First open ' + intranetMain + '.',
  'A verified sign-in requires that exact final main URL, no visible login form, and a visible signed-in account menu or logout control. If already verified, finish immediately.',
  'Otherwise check ' + intranetStart + ' once. If the main navigation already landed on that login page, use the loaded page, without opening it again. Otherwise navigate to it once.',
  'Only if the actual company login form is visible on that company origin, request dedicated secure browser authentication. Honor required approvals and the selected authentication option. Never request credentials in messages.',
  'Submit a password only once. If rejected or asked for the password again, stop. A separate, explicitly requested MFA challenge may be completed once by the user through secure authentication. Never retry a password. After sign-in verify the main page in this same browser; reuse it if the redirect has already opened it.',
  'Never send credentials to another origin, inspect cookies, use shell or APIs, open claims or budgets, or make business changes.',
  'On verified success return JSON with finalUrl equal to the observed origin and pathname (omit query and fragment), loginFormVisible:false and marker equal to "logout" or "account_menu" for the observed signed-in control.',
  'On failure use error "PAGE_OPEN_FAILED" for an observed navigation error, "LOGIN_FORM_UNAVAILABLE" for missing secure sign-in, "LOGIN_REJECTED" only for explicit rejection, and "UNVERIFIED" otherwise.',
  'For a navigation error include browserCode only if the browser explicitly reports HTTP status (HTTP_ plus the three digits) or a Chromium ERR_ code.',
  'Only when directly observed, include attemptedUrl (origin and pathname only) and stage "main_check" (first main navigation), "login_page" (login page), or "verify_main" (post-sign-in main navigation). Omit both if unknown.',
  'Never report field values, employee details or page contents.'
].join(' ')

const messages = {
  KEY_MISSING: '개발 서버의 OpenAI API 키 설정을 확인해 주세요.',
  SESSION_FAILED: '호스팅 브라우저 세션을 열거나 유지하지 못했습니다.',
  TURN_FAILED: '호스팅 브라우저 작업이 완료되기 전에 종료됐습니다.',
  ENVIRONMENT_CONNECTION_FAILED: '호스팅 브라우저 환경에 연결하지 못했습니다.',
  SANDBOX_ERROR: '호스팅 브라우저 실행 환경에서 작업이 중단됐습니다.',
  OPENAI_API_ERROR: 'OpenAI API 요청이 실패했습니다.',
  ORIGIN_NOT_ALLOWED: '승인 요청의 주소가 회사 인트라넷 주소와 일치하지 않습니다.',
  APPROVAL_LIMIT: '브라우저 승인 요청 횟수를 초과했습니다.',
  UNSUPPORTED_APPROVAL: '지원할 수 있는 회사 로그인 입력 요청을 확인하지 못했습니다.',
  STALE_APPROVAL: '로그인 입력 요청이 만료되었거나 변경됐습니다.',
  AUTH_INPUT_REQUIRED: '선택한 로그인 방법의 필수 항목을 확인해 주세요.',
  AUTH_REPEAT: '이미 제출한 로그인 정보가 다시 요청되었거나 추가 인증 방법을 확인할 수 없어 중단했습니다.',
  PAGE_OPEN_FAILED: '호스팅 브라우저가 요청한 페이지를 열지 못했습니다.',
  LOGIN_FORM_UNAVAILABLE: '회사 페이지에서 보안 로그인 양식을 확인하지 못했습니다.',
  LOGIN_REJECTED: '회사 페이지에서 로그인이 거부됐습니다.',
  UNVERIFIED: '호스팅 브라우저에서 로그인 상태를 확인할 수 없었습니다.',
  CHECK_FAILED: '원격 로그인 점검을 완료하지 못했습니다.'
}

function problem(code) {
  return Object.assign(Error(), {diagnosticCode:code})
}

function failure(error, stage, run) {
  if (Number.isInteger(error?.upstreamStatus) && error.upstreamStatus >= 300 && error.upstreamStatus <= 599) {
    return {phase:'failed', stage, code:'OPENAI_API_ERROR', message:messages.OPENAI_API_ERROR,
      httpSource:'openai_api', httpStatus:error.upstreamStatus}
  }
  let code = error?.diagnosticCode
  if (error?.code === 'ORIGIN_APPROVAL') code = 'ORIGIN_NOT_ALLOWED'
  if (error?.code === 'AUTH_ORIGIN') code = 'LOGIN_FORM_UNAVAILABLE'
  if (!Object.hasOwn(messages, code)) code = 'CHECK_FAILED'
  if (['SESSION_FAILED','TURN_FAILED','SANDBOX_ERROR','ENVIRONMENT_CONNECTION_FAILED'].includes(code)) stage = 'session'
  if (['PAGE_OPEN_FAILED','LOGIN_FORM_UNAVAILABLE','LOGIN_REJECTED','UNVERIFIED'].includes(code)) {
    stage = 'browser_check'
    if (error.browserStage === 'login_page' ||
        (error.browserStage === 'main_check' && !run.submitted.size) ||
        (error.browserStage === 'verify_main' && run.submitted.size)) stage = error.browserStage
  }
  const result = {phase:'failed', stage, code, message:messages[code]}
  const browserCode = browserNavigationCode(error?.browserCode)
  if (code === 'PAGE_OPEN_FAILED' && browserCode) {
    if (browserCode.startsWith('HTTP_')) {
      result.httpSource = 'browser_page'
      result.httpStatus = Number(browserCode.slice(5))
    }
    result.browserCode = browserCode
  }
  return result
}

function inputAction(action) {
  if (!Array.isArray(action.fields) || !Array.isArray(action.options)) throw problem('LOGIN_FORM_UNAVAILABLE')
  const fields = action.fields.map(({id, type, label, required}) => ({id, type, label, ...(required === undefined ? {} : {required})}))
  const options = action.options.map(({id, label, field_ids}) => ({id, label, field_ids}))
  if (fields.some(field => typeof field.id !== 'string' || !field.id) ||
      options.some(option => typeof option.id !== 'string' || !option.id || !Array.isArray(option.field_ids) ||
        option.field_ids.some(id => !fields.some(field => field.id === id))) ||
      (!fields.length && !options.length)) throw problem('LOGIN_FORM_UNAVAILABLE')
  return {id:action.id, type:action.type, origin:intranetOrigin, fields, options}
}

function additionalChallenge(action, run) {
  // After sign-in, only present an explicit, previously unused MFA challenge.
  const identifiesMfa = value => /(?:\botp\b|totp|mfa|2fa|one[-_ ]?time|passkey|authenticator|security[-_ ]?key|인증번호|인증\s*코드|인증\s*앱|일회용|패스키|보안\s*키|추가\s*인증)/i.test(value)
  const available = action.fields.filter(field => !run.usedFields.has(field.id) && identifiesMfa(field.id + ' ' + field.label))
  const availableIds = new Set(available.map(field => field.id))
  const options = action.options.filter(option => option.field_ids.length
    ? option.field_ids.every(id => availableIds.has(id))
    : !run.usedOptions.has(option.id) && identifiesMfa(option.id + ' ' + option.label))
  if (action.options.length ? !options.length : (available.length !== action.fields.length || !available.length)) throw problem('AUTH_REPEAT')
  return {...action, fields:available, options}
}

function submission(action, body) {
  const selected = action.options.find(option => option.id === body.option)
  if (action.options.length && !selected) throw problem('AUTH_INPUT_REQUIRED')
  const fields = action.fields.filter(field => !selected || selected.field_ids.includes(field.id))
  const values = Object.fromEntries(fields.map(field => {
    const value = Object.hasOwn(body.values || {}, field.id) ? body.values[field.id] : ''
    if (typeof value !== 'string' || (field.required && !value)) throw problem('AUTH_INPUT_REQUIRED')
    return [field.id, value]
  }))
  return {requestId:action.id, values, ...(selected ? {option:selected.id} : {})}
}

export function createHostedLoginTest({
  key, model, createSession = newAgent, inspectSession = inspectAgent,
  sendResponse = respond, callAgent = agentCall
} = {}) {
  async function finish(run, result) {
    run.result = result
    run.pending = null
    if (run.id) {
      try {
        await callAgent(key, '/' + encodeURIComponent(run.id), 'DELETE')
        run.id = null
      } catch {
        // Explicit close or expiry can retry cleanup without replaying the login.
      }
    }
    return result
  }

  return async function hostedLogin(path, body, state) {
    const run = state.hosted ||= {id:null, handled:new Set(), pending:null, submitted:new Set(), usedFields:new Set(), usedOptions:new Set(), result:null}
    const working = () => ({phase:'working', stage:'browser_check'})
    let stage = 'session'
    try {
      if (path === 'close') return await finish(run, {phase:'closed'})
      if (run.result) return run.result
      if (path === 'start') {
        if (!key) return await finish(run, failure(problem('KEY_MISSING'), 'setup', run))
        if (!run.id) {
          const remote = await createSession(key, task, model)
          if (!remote?.id) throw problem('SESSION_FAILED')
          run.id = remote.id
        }
        return working()
      }
      if (!run.id) throw problem('SESSION_FAILED')
      if (path === 'respond') {
        stage = 'submit'
        if (run.submitted.has(body?.requestId)) return working()
        if (!run.pending || body?.requestId !== run.pending.id) throw problem('STALE_APPROVAL')
        const form = submission(run.pending, body)
        // A lost response cannot prove that credentials were not submitted. Never replay them.
        run.submitted.add(run.pending.id)
        for (const field of Object.keys(form.values)) run.usedFields.add(field)
        if (form.option) run.usedOptions.add(form.option)
        run.handled.add(run.pending.id)
        run.pending = null
        await sendResponse(key, run.id, form)
        return working()
      }
      if (path !== 'status') throw problem('CHECK_FAILED')
      stage = 'browser_check'
      const status = await inspectSession(key, run.id, null, {checkEnvironment:true})
      if (status.phase === 'working') return working()
      if (status.phase === 'finished') {
        const report = status.report
        if (report?.finalUrl !== intranetMain || report.loginFormVisible !== false ||
            !['account_menu','logout'].includes(report.marker)) throw problem('UNVERIFIED')
        return await finish(run, {phase:'authenticated', stage:run.submitted.size ? 'verify_main' : 'main_check',
          message:'원격 메인 화면에서 로그인 상태를 확인했습니다.'})
      }
      const action = status.action
      if (status.phase !== 'action' || !action?.id) throw problem('UNSUPPORTED_APPROVAL')
      if (action.origin !== intranetOrigin) throw problem(action.type === 'browser_authentication' ? 'LOGIN_FORM_UNAVAILABLE' : 'ORIGIN_NOT_ALLOWED')
      if (run.handled.has(action.id)) return working()
      if (run.handled.size >= 8) throw problem('APPROVAL_LIMIT')
      if (action.type === 'browser_origin_access') {
        await sendResponse(key, run.id, {requestId:action.id, decision:'approve'})
        run.handled.add(action.id)
        return working()
      }
      if (action.type !== 'browser_authentication') throw problem('UNSUPPORTED_APPROVAL')
      stage = 'login_page'
      const secure = inputAction(action)
      run.pending = run.submitted.size ? additionalChallenge(secure, run) : secure
      return {phase:'credentials', stage, action:run.pending}
    } catch (error) {
      return await finish(run, failure(error, stage, run))
    }
  }
}
