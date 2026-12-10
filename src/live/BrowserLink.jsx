import React, {useEffect,useRef,useState} from 'react'
import {FlowDialog} from './FlowFeedback.jsx'
import BrowserApproval from './BrowserApproval.jsx'

export default function BrowserLink({initial,account,request,onClose,onReady,continueLabel}) {
  const [state,setState]=useState(initial)
  const [busy,setBusy]=useState(false)
  const active=useRef(true), locked=useRef(false)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  useEffect(()=>{
    if(state.phase!=='working' || busy)return
    let current=true
    const timer=setTimeout(async()=>{
      try {
        const result=await request('/browser/status')
        if(current)setState(result)
      }catch(e){if(current)setState({phase:'error',message:e.message})}
    },1500)
    return ()=>{current=false;clearTimeout(timer)}
  },[state,busy])
  async function send(route,body={}){
    if(locked.current)return
    locked.current=true;setBusy(true)
    try{
      const result=await request('/browser/'+route,body)
      if(active.current){if(route==='cancel')onClose();else setState(result)}
    }catch(e){if(active.current)setState({phase:'error',message:e.message})}
    finally{locked.current=false;if(active.current)setBusy(false)}
  }
  const cancel=()=>send('cancel')
  const action=state.action
  const ready=state.phase==='ready'
  return <FlowDialog label="원격 브라우저 연결" onClose={ready?()=>onReady(false):cancel}>
    {state.phase==='action' && action.type==='browser_authentication'
      ? <><p>원격 브라우저에서 {action.origin}에 로그인합니다.</p>
        <BrowserApproval key={action.id} account={account} action={action} busy={busy}
          submit={input=>input.cancel?cancel():send('respond',{requestId:action.id,...input})}/></>
      : <><h2>{ready?'원격 브라우저 연결 완료':'원격 브라우저 연결'}</h2>
        {ready ? <><p>같은 직원의 비용청구 화면을 확인했습니다.</p>
          <button className="primary" onClick={()=>onReady(true)}>{continueLabel}</button></>
        : state.phase==='action' ? <><p>원격 브라우저가 {action.origin}에 접속하도록 허용할까요?</p>
          <button className="primary" disabled={busy} onClick={()=>send('respond',{requestId:action.id,decision:'approve'})}>접속 허용</button></>
        : state.phase==='working' ? <p role="status">회사 화면을 확인하고 있습니다.</p>
        : <><p role="alert">{state.message || '연결이 종료됐습니다. 다시 연결해 주세요.'}</p>
          <button className="primary" disabled={busy} onClick={()=>send('connect')}>다시 연결</button></>}
        <button className="secondary" disabled={busy} onClick={ready?()=>onReady(false):cancel}>{ready?'목록으로':'취소'}</button></>}
  </FlowDialog>
}
