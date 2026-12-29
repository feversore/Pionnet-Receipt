import React, { useEffect, useRef, useState } from 'react'
import { call } from './api.mjs'
import { Local } from '../domain/photos.mjs'
import { BusyOverlay, ErrorPage, FlowDialog } from './FlowFeedback.jsx'
import Workspace from './Workspace.jsx'
import { isAccountField } from '../domain/login.mjs'

import { brand } from '../app-images.mjs'

import Approval from './BrowserApproval.jsx'

const directStages={main_check:'첫 메인 화면 확인',login_page:'회사 로그인 화면 열기',submit:'회사 계정 제출',verify_main:'로그인 후 메인 화면 확인',verify_menu:'상단 메뉴 확인'}
const companyOrigin='https://world.pionnet.co.kr:8096'

function loginResponse(action,attempt) {
  if(action.origin!==companyOrigin)throw Error('회사 인트라넷 주소를 확인할 수 없습니다.')
  if(action.type==='browser_origin_access')return {decision:'approve'}
  if(action.type!=='browser_authentication')return null
  const options=action.options || []
  if(options.length>1)return null
  const fields=(action.fields || []).filter(f=>!options.length || options[0].field_ids.includes(f.id))
  const account=fields.find(isAccountField)
  const password=fields.find(f=>f.type==='password' || (!f.type && /비밀번호|password|passwd|^pw$/i.test(f.label || f.id)))
  if(fields.length!==2 || !account || !password || account.id===password.id)return null
  if(!attempt.password)throw Object.assign(Error('회사 아이디와 비밀번호를 확인해 주세요.'),{code:'LOGIN_CREDENTIALS'})
  return {values:{[account.id]:attempt.account,[password.id]:attempt.password},...(options.length?{option:options[0].id}:{})}
}

export default function Connection() {
  const [state,setState]=useState({phase:'loading'})
  const [config,setConfig]=useState(null)
  const direct=config?.loginMethod==='http'
  const [busy,setBusy]=useState(false)
  const timer=useRef(null), expiry=useRef(null), version=useRef(0)
  const pending=useRef(null),locked=useRef(false)
  const active=useRef(null)

  async function discard(current){
    if(current?.storage?.server)return
    const storage=current?.storage || new Local()
    try{await storage.discard(current?.user)}
    finally{storage.channel?.close();storage.database?.close()}
  }

  function forget(){
    clearTimeout(expiry.current)
    if(pending.current)pending.current.password=''
    pending.current=null
  }
  function stop(){
    version.current++
    clearTimeout(timer.current)
    forget()
    locked.current=false
  }
  function fail(message,code,details={}){
    stop();setBusy(false)
    setState({phase:'error',code,stage:details.stage,httpStatus:details.httpStatus,title:code==='ORIGIN_APPROVAL'?'회사 사이트 접속 승인 실패':code==='LOGIN_CREDENTIALS'?'인트라넷 로그인 실패':'인트라넷 연결 실패',message:message || '인트라넷 연결을 확인할 수 없습니다.'})
  }
  function poll(id){
    clearTimeout(timer.current)
    timer.current=setTimeout(()=>refresh(id).catch(e=>{if(id===version.current)fail(e.message,e.code)}),1500)
  }
  async function refresh(id,initial=false,result) {
    const status=result || await call('/status')
    if(id!==version.current)return
    if(status.phase==='ready'){
      forget()
      const session=await call('/session')
      if(id!==version.current)return
      const storage=session.receiptBook?{server:true}:new Local(undefined,{keepUnreadable:true})
      if(session.receiptBook)await discard(null).catch(()=>{})
      else await storage.begin(session.user)
      if(id!==version.current){storage.channel?.close();return}
      active.current={storage,user:session.user}
      setState({phase:'ready',session,storage,restoring:initial,showSuccess:!initial && status.loginSucceeded===true})
      return
    }
    if(initial && ['idle','signed-out','stale','failed'].includes(status.phase)){
      await discard(null).catch(()=>{})
      if(id!==version.current)return
    }
    if(['credentials','main_reached','authenticated'].includes(status.phase)){setState(status);return}
    if(status.phase==='failed' && !initial){fail(status.message,status.code,status);return}
    if(initial && status.phase!=='opening'){setState({phase:'idle',renewing:status.phase==='stale'});return}
    if(status.phase==='action' && status.action.type==='browser_origin_access' && (!pending.current || status.action.origin!==companyOrigin)){
      fail('회사 사이트 접속을 승인하지 못했습니다. 다시 로그인해 주세요.','ORIGIN_APPROVAL');return
    }
    if(status.phase==='action' && pending.current){
      const attempt=pending.current,action=status.action
      if(!attempt.handled.has(action.id)){
        const response=loginResponse(action,attempt)
        if(!response){forget();setState(status);return}
        attempt.handled.add(action.id)
        if(response.values)attempt.password=''
        try{await call('/respond',{requestId:action.id,...response})}
        catch(e){
          if(action.type==='browser_origin_access')e.code='ORIGIN_APPROVAL'
          throw e
        }
        if(id!==version.current)return
      }
      setState({phase:'working'});poll(id);return
    }
    if(['working','opening','job-auth'].includes(status.phase)){
      setState(status);poll(id);return
    }
    forget();setState(status)
  }
  async function bootstrap(){
    const id=version.current
    try{
      const settings=await call('/bootstrap')
      if(id!==version.current)return
      setConfig(settings)
      await refresh(id,true)
    }catch(e){if(id===version.current)fail(e.message,e.code)}
  }
  useEffect(()=>{
    bootstrap()
    return ()=>{stop();active.current?.storage.channel?.close()}
  },[])
  async function run(task,useResult=false) {
    if(locked.current)return
    const id=version.current
    clearTimeout(timer.current)
    locked.current=true;setBusy(true)
    try{const result=await task();if(id===version.current)await refresh(id,false,useResult?result:undefined)}
    catch(e){if(id===version.current)fail(e.message,e.code)}
    finally{if(id===version.current){locked.current=false;setBusy(false)}}
  }
  function signIn(event){
    event.preventDefault()
    if(locked.current||pending.current)return
    if(!window.isSecureContext){fail('휴대폰에서 로그인하려면 이 기기가 신뢰하는 HTTPS 개발 주소로 접속해 주세요.');return}
    const form=event.currentTarget
    const account=form.elements.account.value.trim()
    pending.current={account,password:form.elements.password.value,handled:new Set()}
    form.reset()
    setState({phase:'working'})
    expiry.current=setTimeout(()=>fail('로그인 확인 시간이 지났습니다. 다시 시도해 주세요.'),180000)
    const id=version.current
    run(async()=>{
      const result=await call('/connect',{account})
      if(id!==version.current)return
      if(direct && result.phase==='credentials'){
        const password=pending.current.password
        forget()
        return call('/respond',{account,password})
      }
      if(direct)forget()
      return result
    },true)
  }
  function invalidate(){
    const current=active.current
    if(!current || current.storage!==state.storage)return
    active.current=null
    stop();setBusy(false);setState({phase:'idle',renewing:true})
    const id=version.current
    discard(current).catch(()=>{if(id===version.current)fail('기기의 영수증 목록을 지우지 못했습니다. 화면을 새로고침해 주세요.')})
  }
  async function logout(){
    const current=active.current
    try{await call('/logout',{},current?.user.owner,current?.user.draftId)}
    catch(e){if(e.status!==401)throw e}
    active.current=null
    stop();setBusy(false);setState({phase:'idle'})
    if(current)await discard(current).catch(()=>fail('기기의 영수증 목록을 지우지 못했습니다. 화면을 새로고침해 주세요.'))
  }

  const confirmLogin=()=>setState(current=>({...current,showSuccess:false}))
  if(state.phase==='ready' && !state.showSuccess)
    return <Workspace key={state.session.user.draftId} storage={state.storage} session={state.session} restoring={state.restoring} invalidate={invalidate} logout={logout}/>
  const returnToLogin=()=>logout().catch(e=>fail(e.message,e.code))
  if(state.phase==='error')return <ErrorPage title={state.title} message={state.message} onBack={()=>config?returnToLogin():bootstrap()}>
    {direct && state.code && <dl className="login-test-details"><dt>오류 코드</dt><dd>{state.code}</dd>
      {directStages[state.stage] && <><dt>실패 단계</dt><dd>{directStages[state.stage]}</dd></>}
      {state.httpStatus && <><dt>회사 서버 응답</dt><dd>HTTP {state.httpStatus}</dd></>}</dl>}
  </ErrorPage>
  const working=['working','opening','job-auth'].includes(state.phase)
  const loading=busy || working || state.phase==='loading'
  return <><div className="shell" inert={Boolean(loading || state.showSuccess)} aria-busy={loading}><header><span className="brand"><img src={brand} width="28" height="28" alt=""/>P월드 법인카드 청구</span></header>
    <main className="onboarding">
      {state.phase==='action' ? <Approval key={state.action.id} action={state.action} busy={busy}
        submit={data=>run(()=>call('/respond',{...data,requestId:state.action.id}))}/> :
          direct && ['main_reached','authenticated'].includes(state.phase) ? <><h1 className="home-title">{state.phase==='main_reached'?'로그인 후 메인 화면 도달 확인':'인트라넷 로그인 확인'}</h1>
            <div className="account"><p role="status">{state.message}</p><button className="secondary" onClick={()=>logout().catch(e=>fail(e.message,e.code))}>다시 로그인</button></div></> :
          <><h1 className="home-title">인트라넷 로그인</h1><form className="account" onSubmit={signIn}>
            {state.renewing && <p>세션이 만료되었습니다. 다시 로그인해 주세요. <button className="text-button" type="button" onClick={returnToLogin}>다른 계정 사용</button></p>}
            <label>회사 아이디<input name="account" autoComplete="username" autoCapitalize="none" spellCheck={false} disabled={!window.isSecureContext} required/></label>
            <label>비밀번호<input name="password" type="password" autoComplete="current-password" disabled={!window.isSecureContext} required/></label>
            <button className="primary" disabled={busy||state.phase==='loading'||!window.isSecureContext}>확인</button>
            {!window.isSecureContext && <p>휴대폰에서 회사 계정을 입력하려면 이 기기가 신뢰하는 HTTPS 주소로 접속해 주세요.</p>}
          </form></>}
    </main></div>{loading && <BusyOverlay label="인트라넷 연결 중"/>}
    {state.showSuccess && <FlowDialog label="로그인 성공">
      <h2>로그인 성공</h2><p>회사 인트라넷에 로그인했습니다.</p>
      <button type="button" className="primary" autoFocus onClick={confirmLogin}>확인</button>
    </FlowDialog>}</>
}
