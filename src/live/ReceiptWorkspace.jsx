import React,{useCallback,useEffect,useRef,useState} from 'react'
import {brand} from '../app-images.mjs'
import {categories} from '../domain/rules.mjs'
import {receiptImage} from '../domain/images.mjs'
import {call} from './api.mjs'
import Settings,{UserApproval} from './Settings.jsx'
import {BusyOverlay,FlowDialog} from './FlowFeedback.jsx'
import {ReceiptHome} from './ReceiptViews.jsx'
import ReceiptCamera from './ReceiptCamera.jsx'
import {pickReceipts,pickerAccept} from './receipt-picker.mjs'
import {Icon,ReceiptRow,ReceiptImage,Details,Editor,FullDialog,won} from './ReceiptRows.jsx'

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const filters=['전체','성공','오류']
const empty={rows:[],version:0,category:''}
const matches=(row,f)=>f===0||(f===2?!!row.error:!row.error)
const waitLabel='영수증 내역을 불러오는 중'
const pendingMessage='저장 여부를 확인 중입니다. 중복 청구를 막기 위해 확인 전에는 다시 전송하지 않습니다.'

export default function ReceiptWorkspace({session,invalidate,logout,restoring}){
  const {user}=session
  const previous=history.state?.receipts
  const [page,setPage]=useState(restoring&&previous?.owner===user.owner&&previous.page==='list'?'list':'home')
  const [category,setCategory]=useState('')
  const [book,setBook]=useState(empty), latest=useRef(empty)
  const [filter,setFilter]=useState(0),[edit,setEdit]=useState(null)
  const [busy,setBusy]=useState(null),[modal,setModal]=useState(null)
  const [legacy,setLegacy]=useState(session.jobs.find(j=>j.mayHaveSaved&&j.status!=='done'))
  const inputs=useRef({}),lock=useRef(false),alive=useRef(true),refreshing=useRef(false)
  const rows=book.rows, success=rows.filter(r=>!r.error),errors=rows.length-success.length
  const counts=[rows.length,success.length,errors]
  const total=success.reduce((sum,r)=>sum+r.total,0)
  const frozen=!!busy||book.pending||!!legacy
  const activeFilter=counts[filter]?filter:0

  function go(target,back=false){
    setModal(null);setEdit(null);setFilter(0)
    if(back&&history.state?.receipts?.from===target){history.back();return}
    const route={owner:user.owner,page:target,from:page}
    if(target==='home'||target===page)history.replaceState({receipts:route},'')
    else history.pushState({receipts:route},'')
    setPage(target)
    window.scrollTo(0,0)
  }
  function notice(title,message,extra={}){setModal({type:'notice',title,message,...extra})}
  const request=useCallback(async(path,data={})=>{
    try{return await call(path,data,user.owner,user.draftId)}
    catch(e){
      if([401,403].includes(e.status)&&['AUTH','SESSION_STALE'].includes(e.code)&&alive.current)invalidate()
      throw e
    }
  },[user.owner,user.draftId])
  const load=useCallback(async id=>{
    const response=await fetch('/api/web/receipts/image',{method:'POST',cache:'no-store',credentials:'same-origin',
      headers:{'content-type':'application/json','x-web-owner':user.owner,'x-web-draft':user.draftId},
      body:JSON.stringify({id})})
    if(!response.ok){if(response.status===401&&alive.current)invalidate();throw Error('사진을 불러올 수 없습니다.')}
    return response.blob()
  },[user.owner,user.draftId])
  function apply(next){
    if(!alive.current||next.version<latest.current.version)return
    latest.current=next;setBook(next)
    setCategory(current=>current||next.category)
  }
  async function change(action,values={}){
    const next=await request('/receipts/'+action,{...values,version:latest.current.version})
    apply(next)
    return next
  }
  async function run(task,label='처리 중'){
    if(lock.current||!alive.current)return
    lock.current=true;setBusy(label)
    try{await task()}
    catch(e){
      if(!alive.current)return
      if(user.card){
        try{await change('list')}catch{}
      }
      if(e.code==='STALE_LIST')setEdit(null)
      const message=e.message||'다시 시도해 주세요.'
      const title=e.code==='LOG'?'구글 시트 기록 확인 필요':message.includes('법인카드')?'법인카드 정보 확인 필요':
        latest.current.pending?'등록 결과 확인 필요':'처리할 수 없습니다'
      notice(title,latest.current.pending&&e.code!=='LOG'?pendingMessage:message,{full:message.length>65||latest.current.pending||title.includes('법인카드')})
    }finally{lock.current=false;if(alive.current)setBusy(null)}
  }
  useEffect(()=>{
    alive.current=true
    if(!history.state?.receipts||history.state.receipts.owner!==user.owner)history.replaceState({receipts:{owner:user.owner,page:'home'}},'')
    function back(e){
      if(lock.current){
        history.pushState({receipts:{owner:user.owner,page}},'')
        return
      }
      setModal(null);setEdit(null);setFilter(0)
      const route=e.state?.receipts
      setPage(route?.owner===user.owner&&['settings','list'].includes(route.page)&&(route.page!=='list'||latest.current.rows.length)?route.page:'home')
    }
    window.addEventListener('popstate',back)
    return ()=>window.removeEventListener('popstate',back)
  },[page,user.owner])
  useEffect(()=>{
    alive.current=true
    if(user.card)run(async()=>{
      const next=await change('list')
      if(!next.rows.length)setPage('home')
      if(next.pending){setPage('list');await recheck()}
    },waitLabel)
    let activity=false,lastSignal=Date.now()
    const events=['pointerdown','keydown','input','touchstart','wheel']
    const markActivity=e=>{
      if(!e.isTrusted||document.hidden)return
      activity=true
      // A returning user may be near the idle deadline. Do not wait for the next poll.
      if(Date.now()-lastSignal>=30000)refresh()
    }
    for(const name of events)document.addEventListener(name,markActivity,{capture:true,passive:true})
    async function refresh(){
      if(document.hidden||lock.current||refreshing.current)return
      refreshing.current=true
      try{
        // Background list polling must never prolong a signed-in session.
        if(activity&&user.card){
          activity=false
          lastSignal=Date.now()
          await request('/receipts/activity')
          if(!alive.current||lock.current)return
        }
        const current=await request('/session')
        if(!alive.current)return
        if(current.user.owner!==user.owner||current.user.draftId!==user.draftId||
          JSON.stringify(current.user.card)!==JSON.stringify(user.card))return invalidate()
        if(user.card&&!lock.current){
          const result=await request('/receipts/list')
          if(!alive.current||lock.current)return
          if(result.version!==latest.current.version){
            setEdit(null);setModal(null)
            if(!result.rows.length)setPage(p=>p==='list'?'home':p)
          }
          apply(result)
        }
      }catch{/* The next foreground check retries. Authentication errors invalidate the session. */}
      finally{refreshing.current=false}
    }
    const interval=setInterval(refresh,30000)
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('pageshow',refresh)
    return ()=>{
      alive.current=false
      clearInterval(interval)
      for(const name of events)document.removeEventListener(name,markActivity,true)
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('pageshow',refresh)
    }
  },[])

  function openPicker(kind){
    if(kind==='camera'&&navigator.mediaDevices?.getUserMedia&&navigator.mediaDevices.getSupportedConstraints?.().facingMode){
      setModal({type:'camera'});return
    }
    native(kind)
  }
  function native(kind){
    setModal(null)
    pickReceipts(kind,inputs.current[kind],files=>{if(alive.current)add(files,kind)},
      message=>{if(alive.current)notice('영수증 추가',message)})
  }
  function add(files,kind){
    if(!files.length)return
    setModal(null)
    run(async()=>{
      const added=[],failures=[]
      let duplicates=0, next=latest.current
      for(let i=0;i<files.length;i++){
        if(!alive.current)return
        const file=files[i]
        setBusy('영수증 판독 중'+(files.length>1?' '+(i+1)+' / '+files.length:''))
        try{
          if(file.size>25*1024*1024)throw Error('25MB 이하의 사진을 선택해 주세요.')
          const image=await receiptImage(file)
          const query=new URLSearchParams({kind,category,version:String(latest.current.version)})
          next=await request('/receipts/add?'+query,image)
          apply(next)
          if(next.camera){
            const retry=next.camera==='retry'
            notice(retry?'영수증 판독 실패':next.reason.includes('카드')?'법인카드 정보 확인':'영수증 재촬영',
              retry?'판독하지 못했습니다. 다시 시도해 주세요.':next.reason,
              {button:retry?'재시도':'다시 촬영',action:()=>retry?add([file],kind):openPicker('camera')})
            return
          }
          duplicates+=next.duplicates||0
          added.push(...(next.added||[]))
        }catch(e){
          if(e.status===401||e.status===403||e.code==='STALE_LIST')throw e
          if((!e.status||e.code==='SESSION_NETWORK')&&kind==='camera'){
            notice('영수증 판독 실패','연결을 확인하고 다시 시도해 주세요.',{button:'재시도',action:()=>add([file],kind)})
            return
          }
          failures.push((i+1)+'번째 사진 · '+e.message)
        }
      }
      if(next.rows.length&&page!=='list')go('list')
      const fresh=next.rows.filter(r=>added.includes(r.id)),bad=fresh.filter(r=>r.error)
      if(fresh.length&&filter===2&&!bad.length){
        setFilter(2)
        notice('영수증 추가','정상 등록되었습니다.')
      }else if(fresh.length)setFilter(0)
      const suspect=bad.find(r=>r.suspects.length)
      if(failures.length||duplicates||bad.length){
        if(suspect&&bad.length===1&&!duplicates&&!failures.length){act('duplicate',suspect);return}
        const message=[duplicates?(kind==='camera'?'이미 등록한 영수증입니다.':'이미 추가된 영수증 '+duplicates+'건을 제외했습니다.'):'',
          bad.length===1&&fresh.length===1?bad[0].error:bad.length?'판독 오류 '+bad.length+'건이 있습니다.':'',...failures].filter(Boolean).join('\n')
        notice(duplicates&&!bad.length?'중복 영수증':'영수증 판독 결과',message,
          {full:failures.length>1,...(bad.length&&{button:'오류 보기',cancel:'확인',action:()=>{setFilter(2);setModal(null)}})})
      }
    },'영수증 판독 중')
  }

  function act(type,row){
    const id=row.id
    if(type==='edit'){setEdit(id);return}
    if(type==='image'){setModal({type,row});return}
    if(type==='delete'){setModal({type,row});return}
    if(type==='duplicate'){
      setModal({type:'duplicate',row});return
    }
    run(async()=>{
      const next=await change(type,{id})
      if(next.outage)return notice('판독 실패','잠시 후 다시 시도해 주세요.')
      if(next.duplicates)return notice('중복 영수증','이미 추가된 영수증입니다.',{home:!next.rows.length})
      if(next.conflicts?.length)return conflict(next)
      const retried=next.rows.find(r=>r.id===id||next.added?.includes(r.id))
      if(retried?.suspects.length)return act('duplicate',retried)
      if(retried?.error)return notice('확인 필요',retried.error)
      notice('영수증 확인','정상 등록되었습니다.')
    },type==='retry'?'영수증 판독 중':'기존 내역 확인 중')
  }
  function remove(row){
    run(async()=>{
      const next=await change('delete',{id:row.id})
      setModal(null)
      if(!next.rows.length){
        notice('영수증 내역','등록된 영수증 내역이 없습니다.\n홈 화면으로 이동합니다.',{home:true})
      }else if(!next.rows.some(r=>matches(r,filter)))setFilter(0)
    },'삭제 중')
  }
  function saveEdit(row,values){
    run(async()=>{
      const next=await change('edit',{id:row.id,values})
      setEdit(null)
      const updated=next.rows.find(r=>r.id===row.id)
      if(updated.suspects.length)act('duplicate',updated)
      if(!next.rows.some(r=>matches(r,filter)))setFilter(0)
    },'적용 중')
  }
  function conflict(next){
    setModal({type:'conflict',rows:next.rows.filter(r=>next.conflicts.includes(r.id)),preview:next.preview})
  }
  function preview(p){
    notice('인트라넷 등록','전체 '+(p.count+p.excluded)+'건 중 '+p.count+'건을 등록합니다.'+(p.excluded?'\n오류 '+p.excluded+'건은 제외됩니다.':''),
      {sum:p.total,button:'등록',action:()=>submit(p.token)})
  }
  function prepare(){
    run(async()=>{
      const next=await change('prepare')
      if(next.conflicts.length)conflict(next)
      else preview(next.preview)
    },'등록 정보 확인 중')
  }
  function completed(next){
    if(!next.completed)return
    setFilter(0)
    if(next.rows.length)setPage('list')
    notice('등록 완료','영수증 '+next.completed+'건이 등록되었습니다.'+
      (next.rows.length?'\n남은 '+next.rows.length+'건을 확인해 주세요.':''),{home:!next.rows.length})
  }
  async function recheck(){
    setBusy('등록 결과를 확인하고 있습니다.')
    for(let i=0;i<3;i++){
      if(i)await delay(1800)
      if(!alive.current)return
      const next=await change('check')
      if(!next.pending)return completed(next)
    }
    notice('등록 결과 확인 필요',pendingMessage,{full:true})
  }
  function submit(token){
    setModal(null)
    run(async()=>{
      const next=await change('submit',{token})
      if(next.pending)await recheck()
      else if(next.conflicts?.length)conflict(next)
      else completed(next)
    },'인트라넷에 등록하고 있습니다.')
  }
  function checkPrevious(){
    run(async()=>{
      if(!legacy)return recheck()
      const path='/jobs/'+legacy.id
      let result=await request(path+'/retry')
      for(let i=0;i<3&&result.status==='running';i++){await delay(1500);result=await request(path)}
      if(result.status==='done'){setLegacy(null);notice('등록 완료','기존 등록 결과를 확인했습니다.')}
      else notice('등록 결과 확인 필요',pendingMessage,{full:true})
    },'등록 결과 확인 중')
  }
  function close(){
    if(lock.current)return
    if(modal.home){go('home');return}
    setModal(null)
  }
  const noList=()=>notice('영수증 내역','등록된 영수증 내역이 없습니다.')
  const full=modal?.full||['image','conflict'].includes(modal?.type)
  const partial=busy==='삭제 중'||busy==='적용 중'
  const viewing=page==='list'
  const settings=['settings','admin'].includes(page)
  const checking=book.pending||legacy
  const returnPage=history.state?.receipts?.from==='list'&&rows.length?'list':'home'
  return <>
    <div className={'shell book-shell'+(viewing?' receipt-page with-action':'')} inert={!!busy} aria-busy={!!busy}>
      {!settings?<header>
        <span className="brand"><img src={brand} width="28" height="28" alt=""/>P월드 법인카드 청구</span>
        <button className="book-nav" disabled={!!edit} aria-label={viewing?'홈':'영수증 내역 '+rows.length+'건'}
          onClick={()=>viewing?go('home',true):rows.length?go('list'):noList()}>
          <Icon name={viewing?'home':'list'}/>{!viewing&&<span>{rows.length}</span>}
        </button>
        <button className="settings-button" disabled={!!edit} onClick={()=>go('settings')}><span className="icon app-icon icon-settings"/>설정</button>
      </header>:<header><button className="icon-button" aria-label="돌아가기" onClick={()=>go(page==='admin'?'settings':returnPage,true)}>
        <span className="icon app-icon icon-back"/></button><h1>{page==='admin'?'사용자 승인 관리':'설정'}</h1></header>}
      <main>
        {checking&&!settings&&<div className="book-pending"><p>{pendingMessage}</p><button className="secondary" onClick={checkPrevious}>등록 결과 확인</button></div>}
        {page==='settings'&&<Settings user={user} onManage={()=>go('admin')} run={run} busy={!!busy} onLogout={logout}/>}
        {page==='admin'&&user.admin&&<UserApproval request={request} run={run} busy={!!busy}/>}
        {page==='home'&&<>
          <ReceiptHome user={user} disabled={frozen} category={category} onCategory={setCategory} onAdd={()=>openPicker('photos')}/>
          {user.member&&!user.card&&<p>관리자에게 법인카드 배정을 요청해 주세요.</p>}
        </>}
        {viewing&&<>
          <div className="book-title">
            <button className="icon-button" aria-label="돌아가기" disabled={!!edit} onClick={()=>go('home',true)}><span className="icon app-icon icon-back"/></button>
            <h1>영수증 내역</h1>
          </div>
          <div className="book-filters">
            {filters.map((name,i)=><React.Fragment key={name}>
              {i>0&&<span aria-hidden="true">/</span>}
              <button aria-pressed={activeFilter===i} disabled={!!edit||!counts[i]} onClick={()=>setFilter(i)}>{name} {counts[i]}건</button>
            </React.Fragment>)}
            <button className="plus photo-plus" aria-label="영수증 사진 추가" disabled={frozen||!!edit}
              onClick={()=>category?openPicker('photos'):go('home',true)}>＋</button>
          </div>
          <ul className="book-list">{rows.filter(r=>matches(r,activeFilter)).reverse().map(row=>
            <li key={row.id}>
              {edit===row.id?<Editor row={row} busy={!!busy} onCancel={()=>setEdit(null)} onImage={()=>act('image',row)} onSave={v=>saveEdit(row,v)}/>:
                <ReceiptRow row={row} load={load} act={act} disabled={frozen||!!edit}/>}
            </li>)}</ul>
        </>}
        {['camera','photos','file'].map(kind=><input hidden key={kind} type="file" accept={pickerAccept(kind)}
          capture={kind==='camera'?'environment':undefined} multiple={kind!=='camera'} ref={node=>{inputs.current[kind]=node}}
          onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';add(files,kind)}}/>)}
      </main>
      {viewing&&<footer className="receipt-footer"><p className="receipt-summary"><span>총합계</span><strong>{won(total)}</strong></p>
        <button className="primary" disabled={frozen||!success.length||activeFilter===2||!!edit} onClick={prepare}>인트라넷 등록</button>
      </footer>}
    </div>
    {busy&&!partial&&<BusyOverlay label={busy}/>}
    {modal&&(!busy||partial)&&(
      modal.type==='camera'?<ReceiptCamera onCancel={close} onNative={()=>native('camera')} onCapture={blob=>add([blob],'camera')}/>:
      full?<FullDialog title={modal.title||(modal.type==='image'?'영수증 원본':'기존 등록 내역 확인 필요')}
        onClose={close} onConfirm={modal.preview?()=>preview(modal.preview):close}>
        {modal.type==='image'?<>
          <Details row={modal.row}/><ReceiptImage load={load} id={modal.row.image}/>
        </>:modal.type==='conflict'?<>
          <p>인트라넷에 동일한 청구 내역이 있습니다.</p>
          {modal.rows.map(r=><Details key={r.id} row={{...r,error:''}}/>)}
          <p>기존 내역과 동일한 영수증인지 확인해 주세요. 교체하려면 인트라넷에서 기존 내역을 삭제한 후 다시 등록해 주세요.</p>
          {modal.preview&&<p>확인을 누르면 나머지 영수증의 등록 정보를 확인할 수 있습니다.</p>}
        </>:<p>{modal.message}</p>}
      </FullDialog>:
      <FlowDialog label={modal.title||({delete:'영수증 삭제',duplicate:'중복 영수증 확인'})[modal.type]}
        onClose={close}>
        {modal.type==='delete'?<>
          <h2>영수증 삭제</h2><p>해당 영수증을 삭제하시겠습니까?<br/>삭제한 영수증은 복구할 수 없습니다.</p>
          <button className="primary" disabled={!!busy} onClick={()=>remove(modal.row)}>{busy?'삭제 중':'삭제'}</button>
          <button className="text-button" disabled={!!busy} onClick={close}>취소</button>
        </>:modal.type==='duplicate'?<>
          <h2>중복 영수증 확인</h2>
          <p>{modal.row.merchant} · {won(modal.row.total)}<br/>같은 날 동일한 결제 내역이 있습니다. 다른 결제 건이 맞습니까?</p>
          <button className="primary" onClick={()=>{close();act('distinct',modal.row)}}>추가</button>
          <button className="text-button" onClick={close}>취소</button>
        </>:<>
          <h2>{modal.title}</h2><p className="book-message">{modal.message}</p>
          {modal.sum>0&&<p><strong>등록 합계 {won(modal.sum)}</strong></p>}
          <button className="primary" onClick={modal.action||close}>{modal.button||'확인'}</button>
          {modal.action&&<button className="text-button" onClick={close}>{modal.cancel||'취소'}</button>}
        </>}
      </FlowDialog>
    )}
  </>
}
