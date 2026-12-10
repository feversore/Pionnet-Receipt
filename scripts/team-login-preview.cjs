const fs = require('node:fs')
const path = require('node:path')
const {openLocalDatabase} = require('../server/local-db.cjs')
const {createDevServer} = require('./dev.cjs')

async function main() {
  const teamSettings = fs.readFileSync(path.join(__dirname, '../config/team-members.example.json'), 'utf8')
  const employeeDB = await openLocalDatabase()
  async function directLogin(action, body, state, onVerifiedSession) {
    if (action === 'start') return {phase:'credentials'}
    if (body.values.login_id !== 'demo-card' || body.values.password !== 'demo-pass')
      throw Object.assign(Error('모의 계정 정보를 확인해 주세요.'), {code:'LOGIN_CREDENTIALS'})
    onVerifiedSession({session:'preview-only', expiresAt:Date.now()+600000, charset:'utf-8'})
    return {phase:'authenticated', submission:{outcome:'main_redirect'}}
  }
  const server = createDevServer({employeeDB, teamSettings, directLogin, loginPreview:true})
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? '3101 포트를 사용 중입니다. 기존 테스트 창을 확인해 주세요.' : error.message)
    process.exitCode=1
  })
  server.listen(3101, '127.0.0.1', () => {
    console.log('모의 로그인 화면  http://127.0.0.1:3101/')
    console.log('아이디  demo-card    비밀번호  demo-pass')
  })
}
main().catch(error => {console.error(error.message);process.exitCode=1})
