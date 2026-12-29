import React, { useLayoutEffect, useRef } from 'react'

export function BusyOverlay({label}) {
  return <div className="busy-layer" role="status" aria-label={label}><span className="busy-spinner" aria-hidden="true"/>{label&&<span className="busy-caption">{label}</span>}</div>
}

export function FlowDialog({label,menu=false,anchor,onClose,children}) {
  const ref=useRef(null)
  useLayoutEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    function position(){
      if(!anchor)return
      const rect=anchor.getBoundingClientRect()
      dialog.style.left=Math.max(8,Math.min(innerWidth-dialog.offsetWidth-8,rect.right-dialog.offsetWidth))+'px'
      dialog.style.top=Math.max(8,rect.top-dialog.offsetHeight-8)+'px'
    }
    position()
    window.addEventListener('resize',position)
    return ()=>{window.removeEventListener('resize',position);dialog.close()}
  },[anchor])
  return <dialog ref={ref} role={menu?'dialog':'alertdialog'} aria-label={label}
    className={'flow-dialog '+(menu?'attachment':'popup')+(anchor?' anchored':'')}
    onCancel={event=>{event.preventDefault();onClose?.()}}
    onClick={event=>{
      if(!menu || event.target!==ref.current)return
      const r=ref.current.getBoundingClientRect()
      if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)onClose()
    }}>{children}</dialog>
}

export function ErrorPage({title,message,onBack,children}) {
  return <dialog open className="error-dialog" aria-labelledby="error-title" aria-describedby="error-message">
    <header className="centered"><h1 id="error-title">{title}</h1></header>
    <div className="error-screen"><span className="error-symbol" aria-hidden="true"><svg width="20" height="34" viewBox="0 0 20 34">
      <path d="M10 3.5v18" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/><circle cx="10" cy="30" r="2.5" fill="currentColor"/></svg></span>
      <p id="error-message" role="alert">{message}</p>{children}<button type="button" className="primary" autoFocus onClick={onBack}>돌아가기</button>
    </div></dialog>
}
