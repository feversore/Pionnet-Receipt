const { webcrypto } = require('node:crypto')
const http = require('undici')
const { readTeamSettings } = require('./local-settings.cjs')
const { openLocalDatabase, employeeDatabaseFile } = require('./local-db.cjs')
const { createDevelopmentLogin } = require('./development-login.cjs')
async function configure(options) {
  for (const name of ['Request','Response','Headers','fetch']) globalThis[name] ||= http[name]
  globalThis.Blob ||= require('node:buffer').Blob
  globalThis.crypto ||= webcrypto
  globalThis.btoa ||= text=>Buffer.from(text,'binary').toString('base64')
  const { webGateway } = await import('./gateway.mjs')
  const teamSettings = options.teamSettings ?? readTeamSettings()
  const employeeDB=options.employeeDB || await openLocalDatabase(employeeDatabaseFile)
  const sheetLog=options.enableSheetLog ? require('./sheet-log.cjs').localSheetLog(employeeDB) : null
  const vault=options.vault || (options.enableSheetLog ? await require('./receipt-vault.cjs').openVault() : null)
  const {sweep}=await import('./receipt-book.mjs')
  if(vault)await sweep(vault)
  return { webGateway, teamSettings, DB:await openLocalDatabase(), employeeDB, sheetLog, vault, sweep }
}

function createLocalApi(options={}) {
  let runtime
  const login = createDevelopmentLogin(options)
  async function handleLocal(req,res) {
  try {
    const remote=(req.socket.remoteAddress || '').replace(/^::ffff:/,'')
    const loopback=(remote==='::1'||remote.startsWith('127.')) && ['localhost','127.0.0.1','[::1]'].includes(new URL('http://'+req.headers.host).hostname)
    if (!loopback && !req.socket.encrypted) {
      const route=(req.originalUrl || req.url).split('?')[0].split('/').pop()
      const initial=route==='bootstrap'||route==='status'
      res.writeHead(initial?200:403,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'})
      res.end(JSON.stringify(initial?(route==='status'?{phase:'idle'}:{ok:true}):{message:'휴대폰에서 실제 인트라넷에 로그인하려면 이 기기가 신뢰하는 HTTPS 개발 주소로 접속해 주세요.'}))
      return
    }
    const { webGateway, teamSettings, DB, employeeDB, sheetLog, vault } = await (runtime ||= configure(options))
    const headers = new Headers(req.headers)
    // Local requests do not receive the production dispatcher's trusted identity.
    headers.delete('oai-authenticated-user-id')
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size+=chunk.length
      if (size>4*1024*1024) {res.writeHead(413).end();return}
      chunks.push(chunk)
    }
    const url = new URL(req.originalUrl || '/api/web'+req.url, (req.socket.encrypted?'https://':'http://')+req.headers.host)
    const request = new Request(url, { method:req.method,headers,
      ...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)}) })
    const response = await webGateway(request,{
      DB, employeeDB, sheetLog, vault, RECEIPT_TEAM_MEMBERS_JSON:teamSettings, OPENAI_API_KEY:process.env.OPENAI_API_KEY,
      httpClaims:true,RECEIPT_BUDGET_ENTRY_METHOD:process.env.RECEIPT_BUDGET_ENTRY_METHOD,
      RECEIPT_BUDGET_ENTRY_VERB:process.env.RECEIPT_BUDGET_ENTRY_VERB,
      localLogin:login,
      logLoginFailure: trace => console.info('[OpenAI login trace]', JSON.stringify(trace)),
      OPENAI_OCR_MODEL:process.env.OPENAI_OCR_MODEL,
      OPENAI_BROWSER_MODEL:process.env.OPENAI_BROWSER_MODEL
    })
    res.writeHead(response.status,Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch {
    res.writeHead(503,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'})
    res.end(JSON.stringify({message:'로컬 API를 실행하지 못했습니다.'}))
  }
  }
  let cleanup
  handleLocal.startLog=async()=>{
    const {sheetLog,vault,sweep}=await (runtime ||= configure(options))
    if(vault){
      const schedule=()=>{
        const day=86400000
        cleanup=setTimeout(async()=>{
          try{await sweep(vault)}catch{console.warn('영수증 만료 내역 정리 실패')}
          schedule()
        },day-((Date.now()+9*3600000)%day)+50)
        cleanup.unref()
      }
      schedule()
    }
    if(sheetLog){
      sheetLog.start()
      console.log('Google Sheets · 법인카드 청구 기록 사용')
    }
  }
  handleLocal.stopLog=()=>runtime?.then(({sheetLog})=>{clearTimeout(cleanup);sheetLog?.stop()},()=>{})
  return handleLocal
}
module.exports = createLocalApi()
module.exports.createLocalApi = createLocalApi
