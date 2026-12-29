import login from './http-login-core.cjs'

const origin='https://world.pionnet.co.kr:8096'
export const budgetPath='/budget/budgetMgmt.do'
const utf8=new TextEncoder()
function base64(bytes){
  const data=new Uint8Array(bytes)
  let text=''
  for(let i=0;i<data.length;i+=8192)text+=String.fromCharCode(...data.subarray(i,i+8192))
  return btoa(text)
}
const bytes=text=>Uint8Array.from(atob(text),ch=>ch.charCodeAt(0))
const expired=()=>Object.assign(Error('비용청구를 위해 같은 회사 아이디로 다시 로그인해 주세요.'),{code:'SESSION_STALE',status:401})

// The random HttpOnly application cookie is not in D1. Bind every encrypted company
// session to its employee and device; a database copy cannot be used as a credential.
async function cipher(secret,employee){
  const material=await crypto.subtle.importKey('raw',utf8.encode(secret),'HKDF',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:utf8.encode('receipt-company-session-v1'),info:utf8.encode(employee)},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export async function sealSession(secret,employee,state){
  // Session cookies have no timestamp. Infinity would serialize to null.
  if(state.expiresAt===Infinity)state={...state,expiresAt:Number.MAX_SAFE_INTEGER}
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const body=await crypto.subtle.encrypt({name:'AES-GCM',iv},await cipher(secret,employee),utf8.encode(JSON.stringify(state)))
  return {iv:base64(iv),body:base64(body)}
}
async function unseal(secret,employee,envelope){
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(envelope.iv)},await cipher(secret,employee),bytes(envelope.body))
  return JSON.parse(new TextDecoder().decode(plain))
}
export async function openSession(secret,employee,envelope){
  try {
    const state=await unseal(secret,employee,envelope)
    if(!state.session || !(state.expiresAt>Date.now()))throw expired()
    return state
  } catch {throw expired()}
}

// Only the original browser can reopen an unconfirmed local save after restart.
// No login, image, OCR payload or draft is written to the persistent database.
export function localRecovery(db,secret,owner,device){
  const context='claim-recheck:'+owner
  return {
    async remember(job){
      const {id,month,batchId,epoch,personalTest,savePreviousMonthTest,budgetCode,leader,before,expected,sentAt}=job
      const envelope=await sealSession(secret,context,{id,month,batchId,epoch,personalTest,savePreviousMonthTest,
        budgetCode,leader,before,expected,sentAt,logName:job.logName,rows:job.rows.map(({id,category})=>({id,category}))})
      await db.prepare("INSERT INTO web_receipt_state(owner,kind,id,revision,data) VALUES(?,'pending-save',?,1,?)")
        .bind(owner,id,JSON.stringify({device,envelope})).run()
    },
    async read(){
      const record=await db.prepare("SELECT data FROM web_receipt_state WHERE owner=? AND kind='pending-save'").bind(owner).first()
      if(!record)return null
      const value=JSON.parse(record.data)
      if(value.device!==device)return {otherDevice:true}
      const job=await unseal(secret,context,value.envelope)
      return {...job,device,transport:'http',mayHaveSaved:true,status:'uncertain',stage:'recheck'}
    },
    async forget(id){
      await db.prepare("DELETE FROM web_receipt_state WHERE owner=? AND kind='pending-save' AND id=?").bind(owner,id).run()
    }
  }
}
export function budgetClient(state,persist,fetchCompany=fetch){
  return async function request(method,fields=[],options={}){
    if(state.expiresAt<=Date.now())throw expired()
    const params=[['method',method],...fields]
    const encoded=state.charset==='utf-8'?new URLSearchParams(params).toString():
      params.map(([k,v])=>login.koreanFormValue(k)+'='+login.koreanFormValue(v)).join('&')
    const get=options.get===true
    const path=budgetPath+(get?'?'+encoded:'')
    const resp=await fetchCompany(origin+path,{
      method:get?'GET':'POST',redirect:'manual',signal:AbortSignal.timeout(20000),
      headers:{cookie:login.sessionName+'='+state.session,accept:'text/html',...(get?{}:{origin,referer:origin+budgetPath,'content-type':'application/x-www-form-urlencoded'})},
      ...(get?{}:{body:encoded})
    })
    const old=state.session,until=state.expiresAt
    login.updateSession(state,{'set-cookie':resp.headers.getSetCookie?.() ?? resp.headers.getAll?.('Set-Cookie') ?? []},path.split('?')[0])
    state.expiresAt=Math.min(state.followExpiry?Number.MAX_SAFE_INTEGER:until,state.expiresAt)
    if(!state.session || state.expiresAt<=Date.now() || [401,403].includes(resp.status))throw expired()
    if(old!==state.session || until!==state.expiresAt)await persist(state)
    if(resp.status!==200){
      if(resp.status>=300 && resp.status<400 && /\/index\.jsp(?:$|\?)/.test(resp.headers.get('location')||''))throw expired()
      throw Error('비용청구 요청에서 회사 서버가 HTTP '+resp.status+'을 반환했습니다.')
    }
    const chunks=[];let size=0
    const reader=resp.body.getReader()
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.length
      if(size>4*1024*1024){await reader.cancel();throw Error('비용청구 응답이 너무 큽니다.')}
      chunks.push(value)
    }
    const data=new Uint8Array(size);let offset=0
    for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}
    const charset=/charset\s*=\s*["']?([\w-]+)/i.exec((resp.headers.get('content-type')||'')+' '+String.fromCharCode(...data.subarray(0,2048)))?.[1]||state.charset
    const html=new TextDecoder(charset).decode(data)
    if(/<input\b[^>]*type\s*=\s*["']?password\b/i.test(html))throw expired()
    return html
  }
}
