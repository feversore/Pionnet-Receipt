import React, { useState } from 'react'
import { isAccountField } from '../domain/login.mjs'

export default function BrowserApproval({action, submit, busy, account}) {
  const [option, setOption] = useState(null)
  if(action.options.length && !option) return <div className="account"><h1>로그인 방식 선택</h1>
    {action.options.map(o=><button key={o.id} className="secondary" onClick={()=>setOption(o)}>{o.label}</button>)}
    <button disabled={busy} onClick={()=>submit({cancel:true})}>취소</button></div>
  return <form className="account" onSubmit={event=>{
    event.preventDefault()
    const form=event.currentTarget
    const values=Object.fromEntries(new FormData(form))
    form.reset()
    submit({values,...(option?{option:option.id}:{})})
  }}>
    <h1 className="home-title">인트라넷 로그인</h1>
    {action.fields.filter(f=>!option || option.field_ids.includes(f.id)).map(f=><label key={f.id}>{f.label}
      <input name={f.id} defaultValue={account && isAccountField(f)?account:undefined} readOnly={Boolean(account && isAccountField(f))} type={f.type==='email'?'email':(f.type==='password'||!f.type)?'password':'text'}
        autoComplete={f.type==='password'?'current-password':'off'} required={f.required} />
    </label>)}
    <button className="primary" disabled={busy}>로그인</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>submit({cancel:true})}>취소</button>
  </form>
}
