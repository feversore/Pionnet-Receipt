import React, { useEffect, useRef, useState } from 'react'
import { call } from './api.mjs'
import { photo } from '../domain/photos.mjs'
import { rowsForPhoto, receiptImage } from '../domain/images.mjs'
import { BusyOverlay, ErrorPage, FlowDialog } from './FlowFeedback.jsx'
import { categories, classify, normalize, countsMatch, koreaDay, shiftMonth, period, learningTestDate } from '../domain/rules.mjs'
import Settings, { UserApproval } from './Settings.jsx'
import { PhotoAdd, PhotoMenuItems, ReceiptHome, ReceiptList, Thumbnail } from './ReceiptViews.jsx'

import { brand } from '../app-images.mjs'

function receiptPage(route,user,batch){
  if(!batch || route?.owner!==user.owner || route.batchId!==batch.batchId || !user.member ||
    !Object.hasOwn(categories,route.category) || (!user.card && route.category!=='learning'))return 'home'
  if(route.page==='review' && batch.plan?.results.some(r=>r.category===route.category && r.status==='eligible'))return 'review'
  return ['photos','review'].includes(route.page)?'photos':'home'
}

export default function Workspace({session,storage,restoring,invalidate,logout}) {
  const [user,setUser]=useState(session.user)
  const [recovery,setRecovery]=useState(null)
  const [batch,setBatch]=useState(null)
  const [page,setPage]=useState('home')
  const [category,setCategory]=useState('')
  const [budgetMonth,setBudgetMonth]=useState(()=>shiftMonth(koreaDay().slice(0,7),-1))
  const [modal,setModal]=useState(null)
  const [busy,setBusy]=useState(null)
  const [error,setError]=useState('')
  const [failure,setFailure]=useState(null)
  const [restore,setRestore]=useState(0)
  const locked=useRef(false), alive=useRef(true), inputs=useRef({})
  const selection=useRef(null)
  const request=async(path,data)=>{
    try{return await call(path,data,user.owner,user.draftId)}
    catch(e){
      if(e.status===401 && ['AUTH','SESSION_STALE'].includes(e.code))invalidate(e)
      throw e
    }
  }
  async function run(task,stage='확인 중') {
    if(locked.current)return false
    locked.current=true;setBusy(stage);setError('')
    try{await task();return true}
    catch(e){
      if(alive.current){
        if(stage==='인트라넷 등록 중')setFailure({title:'저장 결과 확인 중',message:e.message})
        else setError(e.message)
      }
      return false
    }
    finally{locked.current=false;if(alive.current)setBusy(null)}
  }

  useEffect(()=>{
    alive.current=true
    let mounted=true
    async function init() {
      let saved=await storage.sync(user.owner,user.epoch)
      const cleared=(session.clearedTests||[session.clearedTest]).find(t=>t && (saved.job?.id===t.id || saved.plan?.id===t.id))
      if(cleared)
        saved=await storage.complete(user.owner,cleared)
      const pending=session.jobs.find(j=>j.epoch===saved.epoch && j.batchId===saved.batchId && (!j.testResult || saved.job?.id===j.id || saved.plan?.id===j.id))
      if(pending)saved=await storage.job(user.owner,pending)
      if(!mounted)return
      setRecovery(session.jobs.find(j=>j.mayHaveSaved && j.id!==saved.job?.id) || null)
      setBatch(saved);setCategory(saved.photos.length || saved.job ? saved.lastCategory : '')
      if(restoring && saved.job)setPage('review')
      else if(restoring){
        const route=window.history.state?.receipt
        const restored=receiptPage(route,user,saved)
        if(restored!=='home'){setCategory(route.category);setPage(restored)}
      }
    }
    init().catch(e=>setError(e.message))
    if(storage.channel)storage.channel.onmessage=async e=>{
      if(!mounted)return
      if(e.data.ended){
        if(!e.data.draftId || e.data.draftId===user.draftId)invalidate()
        return
      }
      try{
        const next=await storage.read(user.owner)
        if(mounted){setBatch(next);setModal(null)}
      }catch(e){if(mounted && e.code==='SESSION_STALE')invalidate(e)}
    }
    return ()=>{mounted=false;alive.current=false;if(storage.channel)storage.channel.onmessage=null}
  },[user.owner])

  useEffect(()=>{
    let active=true
    async function check(){
      if(document.hidden || !active)return
      try{const r=await call('/session',{},user.owner,user.draftId);if(active){
        if(r.user.owner!==user.owner || r.user.draftId!==user.draftId || r.user.admin!==user.admin)invalidate()
        else if(r.user.card?.first!==user.card?.first || r.user.card?.last!==user.card?.last ||
          r.user.member?.employeeId!==user.member?.employeeId || r.user.member?.name!==user.member?.name){
          setUser(r.user);setModal(null);setPage('home')
        }
      }}
      catch(e){if(active && [401,403].includes(e.status))invalidate(e)}
    }
    const timer=setInterval(check,30000)
    document.addEventListener('visibilitychange',check)
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',check)}
  },[user])

  const tracked=recovery || batch?.job
  useEffect(()=>{
    if(!tracked || !['running','done'].includes(tracked.status))return
    let active=true, timer
    async function poll(){
      try {
        const job=await request('/jobs/'+tracked.id)
        if(!active)return
        if(job.status==='running'){timer=setTimeout(poll,1800);return}
        if(job.status==='done'){
          const {show}=await request('/jobs/'+job.id+'/notice')
          if(!active)return
          if(recovery)setRecovery(null)
          const next=recovery?await storage.read(user.owner):await storage.complete(user.owner,job)
          if(active){
            setBatch(next);setPage(job.testResult?'review':'home')
            if(show)setModal(job.testResult?{type:'test',...job.testResult}:{type:'done',testSave:job.savePreviousMonthTest})
          }
        }else if(recovery){
          setRecovery(job)
        }else{
          const next=await storage.job(user.owner,job)
          if(active){setBatch(next);setFailure({title:'저장 결과 확인 중',message:job.error?.message || '인트라넷 저장 결과를 확인하고 있습니다.'})}
        }
      }catch(e){if(active){setError(e.message);timer=setTimeout(poll,4500)}}
    }
    poll()
    return ()=>{active=false;clearTimeout(timer)}
  },[tracked?.id,tracked?.status,restore])

  const visiblePhotos=(batch?.photos || []).filter(p=>p.category===category)
  const eligible=(batch?.plan?.results || []).filter(r=>r.status==='eligible')
  const canReview=eligible.some(r=>r.category===category)
  const personalTest=eligible.length>0 && eligible.every(row=>row.category==='learning')
  const selectedMonth=batch?.job?.budgetMonth || budgetMonth
  const monthMismatch=selectedMonth && eligible.every(row=>row.date.slice(0,7)!==selectedMonth)
  const testDatesMatch=eligible.every(row=>row.testDate===learningTestDate && row.testDate.slice(0,7)===selectedMonth && period(row.testDate)==='eligible')
  const showTestSave=personalTest && (batch?.job ? batch.job.savePreviousMonthTest : user.admin)
  const processing=Boolean(busy || ['running','done'].includes(tracked?.status))
  function choose(key,anchor=null) {setCategory(key);setModal({type:'menu',anchor})}
  function go(next,back=false,routeCategory=category){
    const nav=window.history
    const route={owner:user.owner,batchId:batch?.batchId,category:routeCategory,page:next}
    if(back && nav.state?.receipt?.from===next && nav.state.receipt.batchId===batch?.batchId){nav.back();return}
    if(!back && next!==page){
      nav.replaceState({...nav.state,receipt:{...nav.state?.receipt,...route,page}},'')
      nav.pushState({receipt:{...route,from:page}},'')
    }else nav.replaceState({...nav.state,receipt:route},'')
    setError('');setModal(null);setPage(next)
  }
  useEffect(()=>{
    function navigate(e){
      if(processing){
        window.history.replaceState({receipt:{owner:user.owner,batchId:batch?.batchId,page,category}},'')
        return
      }
      const route=e.state?.receipt
      let target=receiptPage(route,user,batch)
      if(route?.owner===user.owner && ['settings','admin'].includes(route.page))target=route.page==='admin'&&!user.admin?'settings':route.page
      if(route?.owner===user.owner && route.batchId===batch?.batchId)setCategory(route.category)
      setError('');setFailure(null);setModal(null);setPage(target)
    }
    window.addEventListener('popstate',navigate)
    return ()=>window.removeEventListener('popstate',navigate)
  },[batch,category,page,processing,user])
  async function canEdit(){
    if(!batch.job)return
    const r=await request('/jobs/'+batch.job.id+'/cancel-unsent',{})
    if(!r.cancelled)throw Error('기존 등록 결과를 먼저 확인해 주세요.')
    setBatch(await storage.job(user.owner,null))
  }
  async function recognize(item,batchId){
    return rowsForPhoto(item,'openai',async blob=>{
      const result=await request('/recognitions?batch='+batchId,await receiptImage(blob))
      return result.receipts.length?result.receipts:[{source:result.source,index:0,manualReview:true}]
    })
  }
  function openPicker(kind,replaceConfirmed=false){
    const other=[...new Set(batch.photos.map(p=>p.category).filter(key=>key!==category))]
    if(other.length && !replaceConfirmed){
      const previous=other.includes(batch.lastCategory)?batch.lastCategory:other[0]
      setModal({type:'switch',kind,other,previous})
      return
    }
    selection.current={snapshot:batch,category,replaceConfirmed}
    setModal(null)
    inputs.current[kind]?.click()
  }
  function cancelSwitch(){
    setCategory(modal.previous)
    go('photos',false,modal.previous)
  }
  function selectFiles(event) {
    const files=Array.from(event.target.files || [])
    const picked=selection.current
    selection.current=null
    event.target.value=''
    if(!files.length || !picked)return
    run(async()=>{
      const snap=await storage.read(user.owner)
      if(picked.snapshot.batchId!==snap.batchId || picked.snapshot.revision!==snap.revision ||
        picked.snapshot.job?.id!==snap.job?.id || picked.category!==category)
        throw Error('사진 목록이 변경되었습니다. 다시 선택해 주세요.')
      await canEdit()
      const additions=await Promise.all(files.map(photo))
      const current=snap.photos.filter(p=>p.category===category)
      const hashes=new Set(current.map(p=>p.hash))
      const backfilled=new Map()
      let retake=null
      if(additions.some(p=>!hashes.has(p.hash))){
        // Drafts created before thumbnail-time recognition may have no transaction details yet.
        for(const draft of current.filter(p=>!p.receipts?.length && !p.recognitionAttempted)){
          try{backfilled.set(draft.id,await recognize(draft,snap.batchId))}
          catch(e){if(e.status===401 || e.status===403)throw e}
        }
      }
      for(const item of additions){
        if(hashes.has(item.hash))continue
        hashes.add(item.hash);item.category=category;item.recognitionAttempted=true
        try{
          item.receipts=await recognize(item,snap.batchId)
          item.recognitionProvider='openai'
          const unreadable=item.receipts.map(row=>classify(normalize(row),user.card,[])).find(r=>r.status==='unreadable')
          if(unreadable)retake={type:'retake',message:unreadable.reason}
        }catch(e){
          if(e.status===401 || e.status===403)throw e
          retake={type:'retake',message:e.message}
        }
      }
      const {batch:next,duplicateCount}=await storage.add(user.owner,user.epoch,additions,category,true,snap,backfilled,picked.replaceConfirmed)
      setBatch(next)
      if(page!=='photos')go('photos')
      setModal(duplicateCount?{type:'duplicate',count:duplicateCount,next:retake}:retake)
    },'영수증 판독 중')
  }
  async function upload(){
    await canEdit()
    let snap=await storage.read(user.owner)
    if(snap.photos.some(p=>Boolean(p.parked)!==(p.category!==category))){
      snap=await storage.resume(user.owner,category)
      setBatch(snap)
    }
    const byPhoto=new Map()
    for(const item of snap.photos.filter(p=>!p.parked)){
      try{byPhoto.set(item.id,await recognize(item,snap.batchId))}
      catch(e){
        if(e.status===401 || e.status===403)throw e
        setModal({type:'retake',message:e.message});return
      }
    }
    const records=Array.from(byPhoto.values()).flat()
    if(!records.length)throw Error('등록할 사진을 선택해 주세요.')
    const plan=await request('/plans',{batchId:snap.batchId,epoch:snap.epoch,rows:records.map(({id,category,source,index})=>({id,category,source,index}))})
    if(!countsMatch(records.length,plan.results))throw Error('판독 건수를 확인할 수 없습니다.')
    const firstTestReceipt=plan.results.find(r=>r.status==='eligible' && r.testDate)
    if(firstTestReceipt)setBudgetMonth(firstTestReceipt.testDate.slice(0,7))
    setBatch(await storage.analysis(user.owner,snap,byPhoto,plan,'openai'))
    const count=plan.results.filter(r=>r.status==='eligible').length
    const unreadable=plan.results.find(r=>r.status==='unreadable')
    if(unreadable){setModal({type:'retake',message:unreadable.reason});return}
    if(!count){setFailure({title:'등록 대상 0건',message:plan.results.find(r=>r.reason)?.reason || '등록할 영수증이 없습니다.'});return}
    setModal({type:'upload',count,excluded:plan.results.length-count,reason:plan.results.find(r=>r.reason)?.reason})
  }
  async function save(savePreviousMonthTest=false){
    if(!batch.plan)return
    let plan=batch.plan
    const snapshot=await storage.read(user.owner)
    if(snapshot.revision!==batch.revision || snapshot.batchId!==batch.batchId || snapshot.plan?.id!==plan.id)
      throw Error('목록이 변경되었습니다. 등록할 영수증을 다시 확인해 주세요.')
    if(plan.needsRefresh){
      // Revalidate only the remaining rows against server OCR before submitting a new plan ID.
      const rows=plan.results.map(row=>{
        const [source,index]=row.hash.split('-')
        return {id:row.id,category:row.category,source,index:Number(index)}
      })
      const revised=await request('/plans',{batchId:batch.batchId,epoch:batch.epoch,rows})
      setBatch(await storage.replacePlan(user.owner,snapshot,revised))
      if(JSON.stringify(plan.results)!==JSON.stringify(revised.results)){
        setError('등록 예정 목록이 변경되었습니다. 내용을 다시 확인해 주세요.');return
      }
      plan=revised
    }
    const path=batch.job?'/jobs/'+batch.job.id+'/retry':'/jobs'
    const job=await request(path,{planId:plan.id,...(personalTest && {budgetMonth:selectedMonth,savePreviousMonthTest})})
    setBatch(await storage.job(user.owner,job));setRestore(n=>n+1)
  }
  const titles={settings:'설정',admin:'사용자 승인 관리',photos:'영수증 사진',review:'등록 예정 목록'}
  const saving=page==='review' && (busy==='인트라넷 등록 중' || ['running','done'].includes(batch?.job?.status))
  if(failure)return <ErrorPage title={failure.title} message={failure.message} onBack={()=>setFailure(null)}/>
  return <><div inert={Boolean(processing)} className={'shell '+(page==='review'?'receipt-page with-action':'')+(saving?' saving-receipts':'')} aria-busy={Boolean(processing)}>
    <header>{page==='home'?<><span className="brand"><img src={brand} width="28" height="28" alt=""/>파이언넷 UI/UX 팀 법인카드 청구</span>
        <button className="settings-button" disabled={busy} onClick={()=>go('settings')}><span className="icon app-icon icon-settings" aria-hidden="true"/>설정</button></>:
      <><button className="icon-button" aria-label="돌아가기" disabled={processing}
        onClick={()=>go(page==='admin'?'settings':page==='review'?'photos':'home',true)}><span className="icon app-icon icon-back" aria-hidden="true"/></button><h1>{titles[page]}</h1></>}</header>
    <main>
      {page==='home' && recovery && <div className="account">
        <p role="status">{processing?'이전 청구의 저장 결과를 확인하고 있습니다.':recovery.error?.message || '이전 청구의 저장 결과를 먼저 확인해 주세요.'}</p>
        <button className="primary" disabled={processing} onClick={()=>run(async()=>setRecovery(await request('/jobs/'+recovery.id+'/retry')))}>저장 결과 재조회</button>
      </div>}
      {page==='home' && !recovery && <ReceiptHome user={user} disabled={!batch||processing} category={category} onCategory={setCategory}
        onAdd={()=>choose(category)}/>}
      {page==='admin' && user.admin && <UserApproval request={request} run={run} busy={processing}/>}
      {page==='settings' && <Settings user={user} onManage={()=>go('admin')} run={run} busy={processing} onReset={()=>setModal({type:'reset'})} onLogout={logout}/>}
      {page==='photos' && <><PhotoAdd disabled={processing} onClick={e=>choose(category,e.currentTarget)}/>
        <div className="gallery">{visiblePhotos.map(p=><Thumbnail key={p.id} entry={p} disabled={processing} onRemove={()=>run(async()=>{await canEdit();setBatch(await storage.remove(user.owner,p.id))})}/>)}
          {Array.from({length:Math.max(0,3-visiblePhotos.length)},(_,i)=><div key={'empty-'+i} className="thumbnail empty-slot" aria-hidden="true"/>)}</div></>}
      {page==='review' && <>
        {personalTest && <div className="account"><label>테스트 예산 기준월<input type="month" value={selectedMonth} disabled={Boolean(batch.job)} onChange={e=>setBudgetMonth(e.target.value)}/></label>
          <p>{selectedMonth.replace('-','')}/팀별월정기예산/전략기획팀 · 개인카드 · 면세</p>
          {user.admin && <p>테스트 행을 등록하면 위 예산의 실제 청구 합계가 증가합니다. 비고에 원본 결제일을 남깁니다.</p>}
          {user.admin && !testDatesMatch && <p>11월 1일 테스트 사용일이 보이도록 다시 업로드하고 청구 가능한 2026년 11월 예산을 선택하세요.</p>}
          {showTestSave && !batch.job && <button className="secondary" disabled={processing||!monthMismatch} onClick={()=>run(()=>save(),'인트라넷 등록 중')}>HTTP 예산 조회 테스트</button>}</div>}
        <ReceiptList rows={eligible} label={personalTest?'자기계발비 테스트 대상':'등록 예정'} processing={processing} action={
          <button className="primary" disabled={processing||!eligible.length||(personalTest&&!batch.job&&!(showTestSave?testDatesMatch:monthMismatch))}
            onClick={()=>run(()=>save(Boolean(showTestSave)),'인트라넷 등록 중')}>
            {saving?'인트라넷 처리 중':batch?.job?.status==='uncertain'?'저장 결과 재조회':showTestSave?'11월 1일로 테스트 행 등록':personalTest?'HTTP 예산 조회 테스트':'인트라넷 등록'}
          </button>}/></>}
      {['camera','photos','file'].map(kind=><input hidden key={kind} type="file" accept="image/*" capture={kind==='camera'?'environment':undefined}
        multiple={kind!=='camera'} ref={node=>{inputs.current[kind]=node}} onChange={selectFiles}/>)}
    </main>
    {error && <p role="alert" className="notice">{error}</p>}
    {page==='photos' && <footer><button className="primary" disabled={processing||!visiblePhotos.length}
      onClick={()=>canReview?go('review'):run(upload,'영수증 판독 중')}>{canReview?'등록 예정 목록 보기':'영수증 업로드'}</button></footer>}
    </div>
    {modal && !busy && <FlowDialog menu={modal.type==='menu'} anchor={modal.anchor} label={{menu:'사진 추가 방법',switch:'계정항목 변경',duplicate:'중복 영수증',retake:'영수증 재촬영',upload:'판독 결과',done:'등록 결과',test:'예산 조회 테스트 결과',reset:'초기화 확인'}[modal.type]} onClose={()=>modal.type==='switch'?cancelSwitch():modal.type==='done'?go('home'):setModal(modal.next || null)}>
      {modal.type==='menu' && <PhotoMenuItems onPick={openPicker}/>}
      {modal.type==='switch' && <><h2>계정항목을 변경할까요?</h2>
        <p>{categories[category]} 영수증을 추가하면 기존 {modal.other.map(k=>categories[k]).join(', ')} 사진과 등록 예정 목록이 삭제됩니다.</p>
        <button className="primary" onClick={()=>openPicker(modal.kind,true)}>확인</button>
        <button className="text-button" onClick={cancelSwitch}>취소</button></>}
      {modal.type==='duplicate' && <><h2>중복 영수증</h2><p>이미 목록에 있는 영수증 사진 {modal.count}장을 제외했습니다.</p>
        <button className="primary" onClick={()=>setModal(modal.next || null)}>확인</button></>}
      {modal.type==='retake' && <><h2>영수증 재촬영</h2><p>{modal.message}</p><p>사진을 다시 촬영해 추가하거나 기존 사진으로 다시 시도해 주세요.</p>
        <button className="primary" onClick={()=>setModal(null)}>확인</button></>}
      {modal.type==='upload' && <><h2>{modal.count?'업로드 완료':'등록 대상 0건'}</h2><p>등록 대상 {modal.count}건 · 제외 {modal.excluded}건</p>{modal.reason&&<p>{modal.reason}</p>}
        <button className="primary" onClick={()=>go(modal.count?'review':'photos')}>{modal.count?'확인':'돌아가기'}</button></>}
      {modal.type==='done' && <><h2>{modal.testSave?'테스트 등록 성공':'영수증 등록 완료'}</h2><button className="primary" onClick={()=>go('home')}>확인</button></>}
      {modal.type==='test' && <><h2>{modal.readOnly?'예산 조회 완료':'테스트 결과'}</h2>
        <p>{modal.readOnly ? `${modal.month} 전략기획팀 청구 내역 ${modal.count}건을 확인했습니다. 영수증 결제월이 달라 저장 요청을 보내지 않았습니다.` : modal.alert}</p>
        <button className="primary" onClick={()=>go('home')}>확인</button></>}
      {modal.type==='reset' && <><h2>사용내역 초기화</h2><p>현재 작업 사진과 등록 예정 목록을 비울까요?</p><button className="primary" onClick={()=>run(async()=>{
        const r=await request('/reset');setUser(r.user);setBatch(await storage.reset(user.owner,r.user.epoch));go('home')
      })}>초기화</button><button className="text-button" onClick={()=>setModal(null)}>취소</button></>}
    </FlowDialog>}
    {saving?<span className="saving-announcement" role="status">인트라넷 등록 중</span>:busy && <BusyOverlay label={busy}/>}</>
}
