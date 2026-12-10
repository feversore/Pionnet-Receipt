// Local UI preview. Only the app's static assets are shared with the development server.
const http = require('node:http')
const { randomUUID,randomBytes,createHash } = require('node:crypto')
const { createDevServer } = require('../../scripts/dev.cjs')

const assets = createDevServer()
const user = {
  owner:'receipt-entry-preview', employee:'preview', member:{name:'예시 직원',employeeId:'DEMO'},
  card:{first:'0000',last:'0000'}, admin:false, connected:true, epoch:0,
}
// Only opaque draft identifiers are needed to demonstrate navigation and reset.
const sessions=new Map()
async function preview(req,res){
  const path=new URL(req.url,'http://localhost').pathname
  let key=req.headers.cookie?.match(/(?:^|; )receipt_preview=([a-f0-9]{32})(?:;|$)/)?.[1]
  if(path==='/api/web/bootstrap'){
    if(!key || !sessions.has(key)){
      key=randomBytes(16).toString('hex');sessions.set(key,{})
      res.setHeader('Set-Cookie','receipt_preview='+key+'; Path=/; HttpOnly; SameSite=Strict')
    }
    return {ok:true,loginMethod:'http'}
  }
  const state=sessions.get(key)
  if(!state)throw Error('미리보기를 새로고침해 주세요.')
  if(path==='/api/web/status')return {phase:'ready'}
  if(path==='/api/web/session')return {user,jobs:state.job?[state.job]:[]}
  if(path==='/api/web/recognitions'){
    const hash=createHash('sha256')
    for await(const chunk of req)hash.update(chunk)
    const source=hash.digest('hex')
    return {source,receipts:[{source,index:0,date:'2026-11-01',merchant:'미리보기 예시 가맹점',
      total:1000,business:'0000000000',first:'0000',approval:String(parseInt(source.slice(0,10),16)).padStart(12,'0')}]}
  }
  if(path==='/api/web/plans' || path==='/api/web/jobs'){
    let text=''
    for await(const chunk of req){text+=chunk;if(text.length>160000)throw Error('사진이 너무 많습니다.')}
    const body=JSON.parse(text)
    if(path==='/api/web/plans'){
      const id=randomUUID()
      state.plan={id,batchId:body.batchId,epoch:body.epoch}
      return {id,results:body.rows.map(r=>({id:r.id,category:r.category,hash:r.source+'-'+r.index,status:'eligible',merchant:'미리보기 예시 가맹점',date:'2026-11-01',business:'0000000000',total:1000}))}
    }
    if(state.job?.id===body.planId)return state.job
    if(!state.plan || state.plan.id!==body.planId)throw Error('미리보기 사진을 다시 업로드해 주세요.')
    state.job={...state.plan,status:'done',receiptIds:[]}
    delete state.plan;state.notified=false
    return state.job
  }
  if(state.job && path==='/api/web/jobs/'+state.job.id)return state.job
  if(state.job && path==='/api/web/jobs/'+state.job.id+'/notice'){
    const show=!state.notified;state.notified=true;return {show}
  }
  throw Error('미리보기에서 지원하지 않는 작업입니다.')
}

http.createServer(async(req,res)=>{
  if(req.method==='POST'){
    res.setHeader('Content-Type','application/json; charset=utf-8')
    res.setHeader('Cache-Control','no-store')
    try{res.end(JSON.stringify(await preview(req,res)))}
    catch(error){res.statusCode=409;res.end(JSON.stringify({message:error.message}))}
    return
  }
  if((req.method==='GET'||req.method==='HEAD') && (req.url==='/' || req.url.startsWith('/src/'))){
    assets.emit('request',req,res)
    return
  }
  res.writeHead(404).end()
}).listen(3102,'127.0.0.1',()=>console.log('영수증 등록 미리보기  http://127.0.0.1:3102/'))
