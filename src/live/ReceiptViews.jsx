import React, { useEffect, useRef, useState } from 'react'
import { categories } from '../domain/rules.mjs'
import { CategoryIcon } from '../category-icon.jsx'

export function ReceiptHome({user, disabled, category, onCategory, onAdd, onResume}) {
  const [expanded,setExpanded]=useState(false)
  const picker=useRef(null), trigger=useRef(null)
  const available = Object.entries(categories).filter(([key]) => user.member && (user.card || key==='learning'))
  const selected=available.find(([key])=>key===category)
  useEffect(()=>{
    if(!expanded)return
    function outside(event){if(!picker.current?.contains(event.target))setExpanded(false)}
    document.addEventListener('pointerdown',outside)
    return ()=>document.removeEventListener('pointerdown',outside)
  },[expanded])
  return <><h1 className="home-title">영수증 등록</h1>
    {!user.member && <p className="notice">관리자에게 팀원 정보 등록을 요청해 주세요.</p>}
    <div className="receipt-entry">
      <div className="category-picker" ref={picker} onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))setExpanded(false)}}
        onKeyDown={e=>{if(e.key==='Escape' && expanded){setExpanded(false);trigger.current.focus()}}}>
        <button id="account-category" ref={trigger} className="category-trigger" aria-expanded={expanded} aria-controls="account-options"
          aria-label={selected ? '계정항목 선택, '+selected[1] : '계정항목 선택'}
          disabled={disabled || !available.length} onClick={()=>setExpanded(!expanded)}>
          {selected?.[1] || '계정항목 선택'}<span className="category-chevron" aria-hidden="true"/></button>
        <div id="account-options" className="category-options" hidden={!expanded}>
          {available.map(([key,label])=><button type="button" key={key} aria-pressed={category===key}
            onClick={()=>{onCategory(key);setExpanded(false);trigger.current.focus()}}>{label}</button>)}
        </div>
      </div>
      <button className="primary" disabled={disabled || !selected} onClick={onAdd}>영수증 추가</button>
      {selected && onResume && <div className="entry-links">
        <button className="text-button" disabled={disabled} onClick={onResume}>영수증 사진 보기</button>
      </div>}
    </div></>
}

export function PhotoMenuItems({onPick}) {
  return [['camera','카메라'],['photos','사진'],['file','파일']].map(([key,label])=>
    <button type="button" key={key} className="menu-item" onClick={()=>onPick(key)}>
      <span className="menu-icon" aria-hidden="true"><span className={'icon app-icon icon-'+key}/></span>
      {label}
    </button>)
}

export function PhotoAdd({disabled,onClick}) {
  return <div className="photo-toolbar"><button type="button" className="plus photo-plus" aria-label="영수증 사진 추가" disabled={disabled} onClick={onClick}>＋</button></div>
}

export function ReceiptList({rows, label, processing=false, emptyMessage, action}) {
  const total=rows.reduce((sum,row)=>sum+row.total,0)
  return <><p>{label} {rows.length}건</p>
    {rows.length===0 && emptyMessage && <p className="subtle">{emptyMessage}</p>}
    <ul className={'receipts '+(processing?'saving-receipts':'')}>{rows.map(r=><li key={r.id}>
    <CategoryIcon name={r.category}/><div className="receipt-detail"><p className="receipt-meta">{categories[r.category]} {r.testDate && '원본 결제일 '}<time>{r.date}</time></p>
    {r.testDate && <p className="receipt-meta">테스트 사용일 <time>{r.testDate}</time></p>}
    <strong>{r.merchant}</strong><p className="business">{r.business}</p></div><strong className="amount">{r.total.toLocaleString('ko-KR')}원</strong>
  </li>)}</ul>
    <footer className="receipt-footer"><p className="receipt-summary"><span>총합계</span><strong>{total.toLocaleString('ko-KR')}원</strong></p>{action}</footer></>
}

export function Modal({children,close,label}) {
  const ref=useRef(null)
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return ()=>dialog.close()},[])
  return <dialog ref={ref} aria-label={label} className="live-dialog" onCancel={e=>{e.preventDefault();close()}}
    onClick={e=>{if(e.target===ref.current)close()}}><div>{children}</div></dialog>
}
export function Thumbnail({entry,onRemove,disabled}) {
  const [url,setUrl]=useState('')
  useEffect(()=>{const value=URL.createObjectURL(entry.blob);setUrl(value);return ()=>URL.revokeObjectURL(value)},[entry.blob])
  return <div className="thumbnail"><img src={url || undefined} alt={categories[entry.category]+' 영수증 사진'}/>
    <button className="remove" aria-label="사진 삭제" disabled={disabled} onClick={onRemove}><span>×</span></button></div>
}

