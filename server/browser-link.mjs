import {agentCall, inspectAgent, intranetOrigin, loginTask, newAgent, respond} from './agent.mjs'

export function closeBrowser(key,id) {
  if (key && id) return agentCall(key,'/'+encodeURIComponent(id),'DELETE').catch(()=>{})
}

// The HTTP session stays usable while this device verifies a separate company browser.
export async function browserLink({path,s,key,model,update,payload,reserve}) {
  if (!key) throw Error('원격 브라우저 서비스가 설정되지 않았습니다.')
  if (s.session && s.claimant) return {phase:'ready'}
  const link=s.browserLink
  async function clear(){
    await update({browserLink:null})
    await closeBrowser(key,link?.id)
  }
  if (path==='/browser/cancel') {
    if (link) await clear()
    return {phase:'idle'}
  }
  if (link && Date.now()-link.started>300000) {
    await clear()
    return {phase:'failed',message:'원격 브라우저 연결 시간이 지났습니다. 다시 연결해 주세요.'}
  }
  if (path==='/browser/connect') {
    if (link) return {phase:'working'}
    const started=Date.now()
    await update({browserLink:{started}})
    let remote
    try {
      await reserve()
      remote=await newAgent(key,loginTask(),model)
      if (!remote.id) throw Error('원격 브라우저 세션을 받지 못했습니다.')
      await update({browserLink:{started,id:remote.id}})
    } catch(error) {
      await closeBrowser(key,remote?.id)
      if (error.code!=='BUSY') await update({browserLink:null})
      throw error
    }
    return {phase:'working'}
  }
  if (!link?.id) return {phase:link?'working':'idle'}
  if (path==='/browser/respond') {
    const input=await payload()
    if (link.lastRequest && link.lastRequest===input.requestId) return {phase:'working'}
    if (link.submitting && Date.now()-link.submitting<30000) return {phase:'working'}
    await update({browserLink:{...link,submitting:Date.now()}})
    let accepted
    try {
      accepted=await respond(key,link.id,input,s.employee)
    } finally {
      await update({browserLink:{...link,submitting:null,...(accepted && {lastRequest:input.requestId,authenticated:Boolean(link.authenticated || accepted.authenticated)})}})
    }
    return {phase:'working'}
  }
  if (path!=='/browser/status') throw Error('원격 브라우저 요청을 확인해 주세요.')
  if (link.submitting && Date.now()-link.submitting<30000) return {phase:'working'}
  try {
    const result=await inspectAgent(key,link.id,null)
    if (result.phase==='action' && result.action.id===link.lastRequest) return {phase:'working'}
    if (result.phase!=='finished') return result
    const r=result.report
    if (!link.authenticated || r?.origin!==intranetOrigin || r.screen!=='비용청구' ||
        r.employee!==s.employee || typeof r.claimant!=='string' || !r.claimant.trim() || r.claimant.length>60)
      throw Error('원격 브라우저에서 같은 직원과 비용청구 화면을 확인하지 못했습니다.')
    await update({browserLink:null,session:link.id,claimant:r.claimant,previous:result.turn,authSubmitted:true,checked:Date.now()})
    return {phase:'ready'}
  } catch(error) {
    if (error.code==='BUSY' || error.upstreamStatus>=500 || error.name==='TimeoutError') throw error
    await clear()
    return {phase:'failed',message:error.message}
  }
}
