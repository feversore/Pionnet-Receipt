const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs/promises')
const esbuild = require('esbuild')
const { createLocalApi } = require('../server/local-api.cjs')

const root = path.resolve(__dirname,'..')
const privateIP = ip => /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip || '')
const ipv4 = addr => (addr || '').replace(/^::ffff:/,'')
const mime = {html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',png:'image/png',svg:'image/svg+xml'}
const appPages = new Set(['/','/index.html','/web','/web/','/web/index.html'])

function createDevServer({tls,directLogin,employeeDB,teamSettings,loginPreview=false,enableSheetLog=false} = {}) {
  const handleWeb = createLocalApi({directLogin,employeeDB,teamSettings,enableSheetLog})
  const compiling = new Map()
  function bundle(entry) {
    if (!compiling.has(entry)) {
      compiling.set(entry, esbuild.build({
        absWorkingDir:root,entryPoints:[entry],bundle:true,format:'esm',write:false,
        target:['safari15','chrome95'],define:{'process.env.NODE_ENV':'"development"'}
      }).then(r=>r.outputFiles[0].contents).finally(()=>compiling.delete(entry)))
    }
    return compiling.get(entry)
  }

  async function handle(req,res) {
    const local = ipv4(req.socket.localAddress), remote = ipv4(req.socket.remoteAddress)
    const port = req.socket.localPort
    const host = req.headers.host
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    const reply = (status,body,type='text/plain; charset=utf-8') => res.writeHead(status,{'Content-Type':type}).end(body)
    const loopback = local.startsWith('127.') && remote.startsWith('127.')
    if (!privateIP(local) || !privateIP(remote) || (host!==local+':'+port && !(loopback && host==='localhost:'+port)))
      return reply(403,'터미널에 표시된 주소로 접속해 주세요.')
    const origin = (req.socket.encrypted?'https://':'http://')+host
    const url = new URL(req.url,origin)
    const route = url.pathname
    if (req.method==='POST') {
      if (req.headers.origin!==origin) return reply(403,'같은 개발 주소에서 요청해 주세요.')
      if (route.startsWith('/api/web/')) {
        if (loginPreview && !['bootstrap','status','connect','respond','session','logout','history'].includes(route.slice('/api/web/'.length)))
          return reply(409, JSON.stringify({message:'모의 로그인에서는 로그인과 설정 화면만 확인할 수 있습니다.'}), 'application/json')
        req.originalUrl=req.url
        return handleWeb(req,res)
      }
    }
    if (!['GET','HEAD'].includes(req.method)) return reply(405,'지원하지 않는 요청입니다.')
    if (route==='/dev' || route==='/dev/') return reply(200,await fs.readFile(path.join(__dirname,'dev-index.html')),mime.html)
    if (appPages.has(route)) {
      const template=await fs.readFile(path.join(root,'src/index.html'),'utf8')
      return reply(200,template.replaceAll('./assets/css/','/src/assets/css/')
        .replace('./main.jsx','/src/main.js'),mime.html)
    }
    if (route==='/src/main.js') return reply(200,await bundle('src/main.jsx'),mime.js)
    if (route==='/coding-list') { res.writeHead(302,{Location:'/coding-list/'}).end();return }
    const asset = route==='/coding-list/'?'/coding-list/index.html':route
    const appImage = /^\/src\/assets\/images\/(?:brand\.png|icons\/[a-z0-9-]+\.svg)$/.test(asset)
    if (appImage || /^\/src\/assets\/css\/[a-z0-9-]+\.css$/.test(asset) || /^\/coding-list\/(?:[a-z0-9-]+\.html|assets\/[a-z0-9-]+\.(?:css|js|png))$/.test(asset)) {
      return reply(200,await fs.readFile(path.join(root,asset)),mime[path.extname(asset).slice(1)])
    }
    return reply(404,'요청한 화면을 찾을 수 없습니다.')
  }
  const listener = (req,res)=>handle(req,res).catch(err=>{
    if (!res.headersSent) res.writeHead(err.code==='ENOENT'?404:500,{'Content-Type':'text/plain; charset=utf-8'})
    res.end(err.code==='ENOENT'?'파일을 찾을 수 없습니다.':'개발 화면을 불러오지 못했습니다.')
    if (err.code!=='ENOENT') console.error(err.message)
  })
  const server = tls ? https.createServer(tls,listener) : http.createServer(listener)
  if(enableSheetLog){
    server.once('listening',()=>handleWeb.startLog().catch(()=>console.error('로컬 서버 초기화 실패 · 팀원 및 Google Sheets 설정 파일을 확인해 주세요.')))
    server.once('close',handleWeb.stopLog)
  }
  return server
}

async function main(){
  const {RECEIPTS_DEV_TLS_CERT:cert,RECEIPTS_DEV_TLS_KEY:key}=process.env
  if (Boolean(cert)!==Boolean(key)) throw Error('개발 HTTPS 인증서와 개인 키 경로를 함께 설정해 주세요.')
  const tls=cert?{cert:await fs.readFile(cert),key:await fs.readFile(key)}:undefined
  const server=createDevServer({tls,enableSheetLog:true})
  const protocol=tls?'https':'http'
  server.on('error',err=>{
    console.error(err.code==='EADDRINUSE'?'3100 포트를 사용 중입니다. 기존 개발 서버를 종료한 후 다시 실행해 주세요.':err.message)
    process.exitCode=1
  })
  server.listen(3100,'0.0.0.0',()=>{
    console.log('이 PC 전용  '+protocol+'://localhost:3100/')
    const addresses=Object.values(os.networkInterfaces()).flat().filter(n=>!n.internal && privateIP(n.address))
    if(tls && addresses.length) {
      for(const ip of new Set(addresses.map(n=>n.address))) console.log('같은 사내망의 PC·휴대폰  https://'+ip+':3100/')
      console.log('각 직원은 본인의 인트라넷 계정으로 로그인해 주세요.')
    } else if(tls) {
      console.log('공유할 사설 IPv4 주소가 없습니다. 사내망에 연결한 후 다시 실행해 주세요.')
    }
  })
}
module.exports={createDevServer,main}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
