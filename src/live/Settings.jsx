import React, { useEffect, useState } from 'react'

export default function Settings({user,onManage,run,onReset,onLogout,busy}) {
  return <div className="account settings">
    <div className="setting-row"><span>인트라넷 연결</span><span className="connection"><i aria-hidden="true"/>ON</span></div>
    {user.member && <div className="setting-row"><span>팀원</span><span>{user.member.name} · {user.member.employeeId}</span></div>}
    <div className="setting-row"><span>법인카드</span><span>{user.card ? user.card.first+' •••• •••• '+user.card.last : '배정된 카드 없음'}</span></div>
    {user.admin && <button className="text-button" onClick={onManage}>사용자 승인 관리</button>}
    <div className="actions"><button className="secondary" disabled={busy} onClick={onReset}>사용내역 초기화</button>
      <button className="text-button" disabled={busy} onClick={()=>run(onLogout)}>로그아웃</button></div>
  </div>
}
export function UserApproval({request,run,busy}) {
  const [users,setUsers]=useState(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    request('/employees',{action:'list'}).then(data=>{if(active)setUsers(data.users)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[])
  async function update(data){
    await request('/employees',data)
    setUsers((await request('/employees',{action:'list'})).users)
    setError('')
  }
  return <div className="account user-approval">
    <form onSubmit={event=>{
      event.preventDefault()
      const form=event.currentTarget
      const fields=Object.fromEntries(new FormData(form))
      run(async()=>{await update({action:'approve',...fields});form.reset()})
    }}>
      <label>회사 아이디<input name="employee" autoComplete="off" maxLength={40} required/></label>
      <button className="primary" disabled={busy}>직원 등록</button>
    </form>
    <section><h2>승인된 사용자</h2>
      {error && <p role="alert">{error}</p>}
      {users===null ? !error && <p role="status">승인 목록 확인 중…</p> : users.length===0 ? <p>승인된 사용자가 없습니다.</p> :
        users.map(employee=><div className="setting-row" key={employee}><strong>{employee}</strong>
          <button className="text-button" disabled={busy} onClick={()=>{
            if(window.confirm(employee+'의 사용자 등록을 해제할까요?'))run(()=>update({action:'revoke',employee}))
          }}>승인 해제</button></div>)}
    </section>
  </div>
}
