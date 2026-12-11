import {createServer} from 'node:http'
import {access} from 'node:fs/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {join} from 'node:path'
import serveStatic from 'serve-static'
import {webGateway} from './gateway.mjs'
import {createWorkerHttpLogin} from './worker-http-login.mjs'
import {openReceiptDatabase} from './postgres.mjs'
import {teamMemberFor} from './team-members.mjs'

const clientRoot=fileURLToPath(new URL('../dist/client/',import.meta.url))

export function createReceiptServer(env,root=clientRoot) {
  const assets=serveStatic(root,{index:'index.html',redirect:false,dotfiles:'deny'})
  let pendingProbe
  async function handle(req,res) {
    // Cloudtype terminates TLS. Use the request host, never a client-supplied identity header.
    const origin='https://'+req.headers.host
    const url=new URL(req.url,origin)
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    if(url.origin!==origin){res.writeHead(400).end();return}
    if(req.method==='GET' || req.method==='HEAD'){
      if(url.pathname==='/healthz' || url.pathname==='/readyz'){
        res.setHeader('Cache-Control','no-store')
        res.setHeader('Content-Type','text/plain; charset=utf-8')
        if(url.pathname==='/readyz'){
          // Share the in-flight query, including the pool's bounded connection wait.
          try {
            pendingProbe ??= env.DB.ping().finally(()=>{pendingProbe=null})
            await pendingProbe
          } catch {res.writeHead(503).end('unavailable');return}
        }
        res.writeHead(200).end('ok');return
      }
      if(url.pathname!=='/' && !url.pathname.startsWith('/web/')){res.writeHead(404).end();return}
      req.url=url.pathname==='/'?'/index.html':url.pathname.slice(4)
      assets(req,res,()=>res.writeHead(404).end())
      return
    }
    if(req.method!=='POST' || !url.pathname.startsWith('/api/web/')){res.writeHead(404).end();return}
    if(req.headers.origin!==origin){res.writeHead(403).end();return}
    const chunks=[]
    const limit=url.pathname==='/api/web/recognitions'?4*1024*1024:160000
    let size=0
    for await(const chunk of req){
      size+=chunk.length
      if(size>limit){res.writeHead(413).end();return}
      chunks.push(chunk)
    }
    const headers=new Headers()
    for(const key of ['origin','cookie','content-type','x-web-owner']){
      if(req.headers[key])headers.set(key,req.headers[key])
    }
    const result=await webGateway(new Request(url,{method:'POST',headers,body:Buffer.concat(chunks)}),env)
    res.writeHead(result.status,Object.fromEntries(result.headers))
    res.end(Buffer.from(await result.arrayBuffer()))
  }
  return createServer((req,res)=>handle(req,res).catch(()=>{
    if(!res.headersSent)res.writeHead(500)
    res.end()
  }))
}

async function start() {
  if(Number(process.versions.node.split('.')[0])<20)throw Error('Cloudtype Node.js 버전을 20 이상으로 설정하세요.')
  await access(join(clientRoot,'index.html')).catch(()=>{throw Error('먼저 npm run build:client를 실행하세요.')})
  const {DATABASE_URL,RECEIPT_TEAM_MEMBERS_JSON,OPENAI_API_KEY,OPENAI_OCR_MODEL}=process.env
  if(!RECEIPT_TEAM_MEMBERS_JSON)throw Error('서버 비밀 환경변수 RECEIPT_TEAM_MEMBERS_JSON을 설정하세요.')
  teamMemberFor(RECEIPT_TEAM_MEMBERS_JSON,'')
  const DB=await openReceiptDatabase(DATABASE_URL)
  const server=createReceiptServer({DB,RECEIPT_TEAM_MEMBERS_JSON,OPENAI_API_KEY,OPENAI_OCR_MODEL,
    httpClaims:true,httpLogin:createWorkerHttpLogin()})
  const port=Number(process.env.PORT || 3000)
  server.listen(port,'0.0.0.0',()=>console.log('영수증 서버 시작 · 포트 '+port))
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  start().catch(error=>{console.error(error.message);process.exitCode=1})
}
