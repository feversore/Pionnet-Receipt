import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {categories,businessValid,cleanShop,validDate,period,isCardLabel} from '../domain/rules.mjs'

const paths={
  home:'M3 10L12 2l9 8v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z',
  list:'M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6m-6 4h6m-6 4h3',
  edit:'M14.5 5.5l4 4M4 20l4.5-1L21 6.5l-4-4L4.5 15Z',
  delete:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  close:'M5 5l14 14M19 5L5 19',
  retry:'M4 5v6h6M4 11a8 8 0 1 1 2 7',
  error:'M5.6 5.6l12.8 12.8M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'
}
export function Icon({name}){
  return <svg className="book-icon" aria-hidden="true" viewBox="0 0 24 24"><path d={paths[name]}/></svg>
}
export const won=n=>(n||0).toLocaleString('ko-KR')+'원'
const business=s=>s?.replace(/^(\d{3})(\d{2})(\d{5})$/,'$1-$2-$3')
export function FullDialog({title,onClose,onConfirm,children}){
  const ref=useRef(null)
  useLayoutEffect(()=>{
    const el=ref.current
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog className="book-full" ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();onClose()}}>
    <div className="book-top"><h2>{title}</h2><button aria-label="닫기" onClick={onClose}><Icon name="close"/></button></div>
    <div className="book-body">{children}</div>
    <div className="book-bottom"><button className="primary" onClick={onConfirm}>확인</button></div>
  </dialog>
}
export function ReceiptImage({id,load}){
  const [url,setUrl]=useState(''), ref=useRef(null)
  useEffect(()=>{
    let active=true,object
    const start=()=>load(id).then(blob=>{
      if(active){object=URL.createObjectURL(blob);setUrl(object)}
    }).catch(()=>{if(active)setUrl('failed')})
    const observer=typeof IntersectionObserver!=='undefined'?new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){observer.disconnect();start()}
    },{rootMargin:'180px'}):null
    if(observer)observer.observe(ref.current)
    else start()
    return ()=>{active=false;observer?.disconnect();if(object)URL.revokeObjectURL(object)}
  },[id,load])
  return <span className="book-photo" ref={ref}>{url==='failed'?'사진 없음':url?<img src={url} alt="영수증 원본"/>:<span className="book-mini"/>}</span>
}
export function Details({row}){
  return <div className="book-details">
    <span>{categories[row.category]} · {row.date||'날짜 확인 필요'} {row.edited&&<b>수정됨</b>}</span>
    <strong>{row.merchant||'상호명 확인 필요'}</strong>
    <span>{business(row.business)||'사업자번호 확인 필요'}</span>
    <strong>{row.total>0?won(row.total):'금액 확인 필요'}</strong>
    {row.error&&<p className="book-error">{row.error}</p>}
  </div>
}
export function ReceiptRow({row,load,act,disabled}){
  const icon=(name,label,action=name)=><button type="button" disabled={disabled} title={label}
    aria-label={label} onClick={()=>act(action,row)}><Icon name={name}/></button>
  return <>
    <button className={'book-thumb'+(row.error?' is-error':'')} aria-label="영수증 원본 보기" onClick={()=>act('image',row)}>
      <ReceiptImage id={row.image} load={load}/>
      {row.error&&<Icon name="error"/>}
    </button>
    <Details row={row}/>
    <div className="book-actions">
      {row.retry&&icon('retry','재판독','retry')}
      {row.blocked&&icon('retry','기존 내역 재확인','revalidate')}
      {row.suspects.length>0&&<button disabled={disabled} onClick={()=>act('duplicate',row)}>중복 확인</button>}
      {row.canEdit&&icon('edit','수정')}
      {icon('delete','삭제')}
    </div>
  </>
}

export function Editor({row,onCancel,onSave,onImage,busy}){
  const [values,setValues]=useState({category:row.category,merchant:row.merchant||'',business:row.business||'',date:row.date||'',total:row.total||''})
  const [error,setError]=useState(null)
  const set=(key,value)=>{setError(null);setValues(old=>({...old,[key]:value}))}
  const amount=e=>{
    const field=e.currentTarget, raw=field.value
    if(!/^[\d,]*$/.test(raw)){setError(['total','숫자로 입력해 주세요.']);return}
    const position=raw.slice(0,field.selectionStart).replaceAll(',','').length
    const digits=raw.replaceAll(',','')
    if(digits.length>10||Number(digits)>1000000000){setError(['total','10억원 이하로 입력해 주세요.']);return}
    const next=digits?Number(digits):''
    set('total',next)
    requestAnimationFrame(()=>{
      if(document.activeElement!==field)return
      let p=0,n=0
      while(p<field.value.length&&n<position){if(field.value[p]!==',')n++;p++}
      field.setSelectionRange(p,p)
    })
  }
  function submit(e){
    e.preventDefault()
    if(error?.[0]==='total')return
    if(!cleanShop(values.merchant)||isCardLabel(values.merchant))return setError(['merchant','상호명을 확인해 주세요.'])
    if(!businessValid(values.business))return setError(['business','사업자번호를 확인해 주세요.'])
    if(!validDate(values.date)||period(values.date)!=='eligible')return setError(['date','청구 가능한 결제일을 선택해 주세요.'])
    if(!values.total||values.total<1)return setError(['total','1원 이상 입력해 주세요.'])
    onSave(values)
  }
  const hint=key=>error?.[0]===key&&<span role="alert" className="book-error">{error[1]}</span>
  return <form className="book-editor" onSubmit={submit}>
    <label>계정항목<select value={values.category} onChange={e=>set('category',e.target.value)}>
      {Object.entries(categories).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>상호명<input maxLength={100} value={values.merchant} onChange={e=>set('merchant',e.target.value)}/>{hint('merchant')}</label>
    <label>사용일<input type="date" value={values.date} onChange={e=>set('date',e.target.value)}/>{hint('date')}</label>
    <label>사업자번호<input inputMode="numeric" value={business(values.business)}
      onChange={e=>set('business',e.target.value.replace(/\D/g,'').slice(0,10))}/>{hint('business')}</label>
    <label>합계(원)<input inputMode="numeric" value={values.total===''?'':values.total.toLocaleString('ko-KR')}
      onChange={amount}/>{hint('total')}</label>
    <div><button type="button" onClick={onImage}>원본 확인</button>
      <button type="button" disabled={busy} onClick={onCancel}>취소</button>
      <button className="primary" disabled={busy}>{busy?'적용 중':'적용'}</button></div>
  </form>
}
