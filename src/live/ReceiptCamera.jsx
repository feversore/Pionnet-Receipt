import React, { useLayoutEffect, useRef, useState } from 'react'

function stopCamera(stream){
  stream?.getTracks().forEach(track=>track.stop())
}

export default function ReceiptCamera({onCancel,onNative,onCapture}){
  const dialog=useRef(null), video=useRef(null), canvas=useRef(null)
  const [state,setState]=useState('opening')

  useLayoutEffect(()=>{
    const modal=dialog.current, preview=video.current
    let closed=false
    modal.showModal()
    function release(){
      closed=true
      stopCamera(preview.srcObject)
      preview.srcObject=null
    }
    function fail(){
      if(closed)return
      release()
      setState('failed')
    }
    async function start(){
      const stream=await navigator.mediaDevices.getUserMedia({
        audio:false,
        video:{facingMode:{exact:'environment'},width:{ideal:2560},height:{ideal:1920}}
      })
      // Permission can be granted after the user has already left the camera.
      if(closed){stopCamera(stream);return}
      const track=stream.getVideoTracks()[0]
      const facing=track?.getSettings?.().facingMode
      if(!track || track.readyState==='ended' || (facing && facing!=='environment')){
        stopCamera(stream)
        fail()
        return
      }
      track.addEventListener('ended',fail)
      preview.srcObject=stream
      await preview.play()
      if(!closed)setState('ready')
    }
    function leave(){
      release()
      modal.close()
    }
    function visibility(){if(document.hidden)leave()}
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',leave)
    preview.addEventListener('error',fail)
    start().catch(fail)
    return ()=>{
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('pagehide',leave)
      preview.removeEventListener('error',fail)
      leave()
    }
  },[])

  function frameError(){
    stopCamera(video.current.srcObject)
    video.current.srcObject=null
    setState('failed')
  }
  function shoot(){
    const preview=video.current, frame=canvas.current
    if(!preview.videoWidth || !preview.videoHeight)return frameError()
    try{
      frame.width=preview.videoWidth
      frame.height=preview.videoHeight
      frame.getContext('2d').drawImage(preview,0,0)
      setState('review')
    }catch{frameError()}
  }
  function accept(){
    setState('saving')
    canvas.current.toBlob(image=>{
      if(!dialog.current?.open)return
      if(image)onCapture(image)
      else frameError()
    },'image/jpeg',0.95)
  }
  const reviewing=state==='review' || state==='saving'
  return <dialog ref={dialog} className="receipt-camera" aria-label="영수증 촬영" onClose={onCancel}>
    <div className="camera-view">
      <video ref={video} muted playsInline aria-label="후면 카메라 미리보기"/>
      <canvas ref={canvas} hidden={!reviewing} aria-label="촬영한 영수증"/>
      {state==='opening' && <p role="status">후면 카메라를 여는 중입니다.</p>}
      {state==='failed' && <p role="alert">후면 카메라로 촬영할 수 없습니다.<br/>기본 카메라를 이용해 주세요.</p>}
    </div>
    <div className="camera-controls">
      {reviewing ? <>
        <button disabled={state==='saving'} onClick={()=>setState('ready')}>다시 촬영</button>
        <button disabled={state==='saving'} onClick={accept}>사진 사용</button>
      </> : <>
        <button onClick={onCancel}>취소</button>
        <button className="camera-shutter" aria-label="촬영" disabled={state!=='ready'} onClick={shoot}/>
        <button onClick={()=>{stopCamera(video.current.srcObject);onNative()}}>기본 카메라</button>
      </>}
    </div>
  </dialog>
}
