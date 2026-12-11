import {finishClaim} from './claim-completion.mjs'
import {selectBudget,readBudgetDetail,prepareRows,budgetSelection,budgetMenuMethod,readMethod} from './budget-form.mjs'
import {one,put,unlockMonth} from './gateway.mjs'
import {period,learningTestDate,isCardLabel,koreaDay,duplicate} from '../src/domain/rules.mjs'

const snapshot=d=>d.summary.map(({id,ledgerDigest})=>[id,ledgerDigest])
const labels={employee:'청구인',date:'사용일',account:'계정항목',business:'사업자번호',merchant:'상호',net:'공급가액',vat:'부가세',
  total:'합계',tax:'면세',method:'사용구분',card:'카드 식별값',last:'카드번호',note:'비고'}
const comparable=v=>typeof v==='string'?v.normalize('NFC').trim():v
function fieldDifferences(row,wanted,personal){
  return Object.entries(wanted).filter(([key,value])=>{
    // The personal-card selection identifies the payment method; there is no corporate card to match.
    if(personal && wanted.method==='30' && row.method?.trim()==='30' && key==='card')return false
    return comparable(row[key])!==comparable(value)
  }).map(([key])=>labels[key]||key)
}
function verificationIssue(job,detail){
  const {before,expected}=job
  const originals=new Map(before.rows)
  const added=detail.summary.filter(r=>!originals.has(r.id))
  if(detail.summary.length!==originals.size+expected.length)return '전체 청구 건수가 다릅니다.'
  if(added.length!==expected.length)return '기존 행 또는 새 행의 식별값이 다릅니다.'
  if(detail.total!==before.total+expected.reduce((n,r)=>n+r.total,0))return '전체 청구합계 증가분이 다릅니다.'
  if(detail.summary.some(r=>originals.has(r.id) && originals.get(r.id)!==(before.ledgerDigest?r.ledgerDigest:r.digest)))
    return '기존 청구 행의 내용이 달라졌습니다.'
  const remaining=[...added]
  for(const wanted of expected){
    const differences=remaining.map(r=>fieldDifferences(r,wanted,job.savePreviousMonthTest))
    const i=differences.findIndex(fields=>!fields.length)
    if(i<0)return remaining.length===1?'새 행에서 일치하지 않는 항목은 '+differences[0].join(', ')+'입니다.':'새 청구 행과 영수증의 내용이 일치하지 않습니다.'
    remaining.splice(i,1)
  }
  return null
}

async function verifySaved(job,fetchDetail){
  // Some intranet views only render the full ledger after selecting the budget again.
  let detail
  try{detail=await fetchDetail(true)}catch(error){
    if(error.code==='SESSION_STALE' || error.code==='BUSY')throw error
  }
  if(detail && !verificationIssue(job,detail))return
  detail=await fetchDetail()
  const issue=verificationIssue(job,detail)
  if(!issue)return
  const baseline=job.before.rows.length, count=detail.summary.length
  throw Object.assign(Error(`저장 전 ${baseline}건, 현재 ${count}건입니다. ${issue}`),{verificationIssue:issue})
}
export async function advanceHttpClaim({db,s,job,request,entry,checkAccess}){
  let j=job
  const change=async patch=>(j=await put(db,s.owner,'job','current',{verificationIssue:null,...j,...patch}))
  try {
    if(j.transport!=='http'){
      if(j.mayHaveSaved)throw Error('이전 브라우저 작업의 저장 여부를 인트라넷에서 확인해야 합니다. 중복 저장을 막기 위해 전송을 중단했습니다.')
      throw Error('등록 방식이 변경됐습니다. 기존 미전송 작업을 취소하고 영수증을 다시 검토해 주세요.')
    }
    if(j.nextVerificationAt>Date.now())return j
    if(j.stage==='submitting' && Date.now()-j.sentAt<45000)return j
    const lock=await db.prepare('INSERT INTO claim_lock(month,job) VALUES(?,?) ON CONFLICT(month) DO UPDATE SET job=excluded.job WHERE claim_lock.job=excluded.job RETURNING job').bind(j.month,j.id).first()
    if(!lock)throw Error('같은 예산의 다른 등록 작업이 진행 중입니다.')
    const budget=await entry(j,request)
    if(j.budgetCode && budget.code!==j.budgetCode)throw Error('저장 당시 예산과 조회된 예산이 다릅니다.')
    const fetchDetail=async(recheck=false)=>readBudgetDetail(recheck?
      await request('selectBudgetReqMgmtAllData',[['temp_budget_code',budget.code],['leader_yn',j.leader]]):
      await request('selectBudgetReqMgmtData',budget.fields),budget)
    if(j.mayHaveSaved){
      await verifySaved(j,fetchDetail)
      return await finishClaim(db,s.owner,j)
    }
    const detail=await fetchDetail()
    if(j.rows.some(r=>!r.merchant?.trim() || isCardLabel(r.merchant)))throw Error('가맹점 상호를 확인할 수 없습니다. 사진을 다시 판독해 주세요.')
    if(budget.expectedEmployee && detail.defaults.temp_emp_no!==budget.expectedEmployee)
      throw Error('조회한 예산이 테스트에 지정된 직원의 인트라넷 세션과 일치하지 않습니다.')
    const {fields,expected}=prepareRows(detail,j)
    const leader=detail.base.find(([name])=>name==='leader_yn')?.[1]
    if(leader==null)throw Error('예산 권한 구분을 확인하지 못했습니다.')
    if(j.personalTest && !j.savePreviousMonthTest){
      if(!j.rows.every(row=>row.category==='learning' && row.date.slice(0,7)!==j.month))throw Error('월 불일치 테스트 조건을 확인해 주세요.')
      return await finishClaim(db,s.owner,j,{passed:true,month:j.month,readOnly:true,count:detail.summary.length})
    }
    if(j.savePreviousMonthTest){
      if(!detail.canSave || !j.personalTest || !j.rows.every(r=>r.category==='learning' && r.date<=koreaDay() && r.testDate===learningTestDate &&
          period(r.testDate)==='eligible' && r.testDate.slice(0,7)===j.month))
        throw Error('회사 예산의 저장 버튼, 테스트 사용일, 청구 가능 기간을 확인해 주세요.')
    }else if(j.rows.some(r=>period(r.date)!=='eligible' || r.date.slice(0,7)!==j.month || r.first!==j.card.first))throw Error('등록 기간 또는 카드가 변경되었습니다.')
    function sameLedgerDetails(old,row){
      return old.employee===row.employee && old.date===row.date && old.business===row.business &&
        (j.savePreviousMonthTest?old.method===row.method:old.card===row.card) && old.total===row.total
    }
    if(expected.some(r=>detail.summary.some(old=>sameLedgerDetails(old,r))))
      throw Error('현재 인트라넷에 같은 직원·카드·사용일·사업자번호·금액의 청구가 있습니다. 기존 행을 확인해 주세요.')
    if(expected.some((r,i)=>expected.slice(0,i).some((old,k)=>sameLedgerDetails(old,r) &&
      (j.savePreviousMonthTest || duplicate(j.rows[i],j.rows[k])))))
      throw Error('등록 예정 목록에 중복 청구 후보가 있습니다.')
    await checkAccess()
    // Commit the operation before the one mutating HTTP request. Recovery can only read.
    await change({stage:'submitting',sentAt:Date.now(),mayHaveSaved:true,budgetCode:budget.code,leader,
      before:{rows:snapshot(detail),total:detail.total,ledgerDigest:true},expected})
    await request('rigistDrawupReqDtlSave',fields)
    await change({stage:'recheck'})
    await verifySaved(j,fetchDetail)
    return await finishClaim(db,s.owner,j)
  }catch(e){
    if(e.code==='BUSY')return one(db,s.owner,'job','current')
    const stale=e.code==='SESSION_STALE'
    if(j.savePreviousMonthTest && j.mayHaveSaved && !stale && (j.verificationRetries||0)<2){
      const verificationRetries=(j.verificationRetries||0)+1
      return change({stage:'recheck',verificationRetries,nextVerificationAt:Date.now()+verificationRetries*1800})
    }
    const failure=await change({verificationIssue:e.verificationIssue||null,status:j.mayHaveSaved?'uncertain':stale?'reauth':'failed',error:{message:j.mayHaveSaved?'저장 결과 재조회가 필요합니다. '+e.message:e.message}})
    if(!j.mayHaveSaved)await unlockMonth(db,j)
    if(stale)throw e
    return failure
  }
}

export function budgetEntry(env,admin){
  return async(job,request)=>{
    let route=env.RECEIPT_BUDGET_ENTRY_METHOD, get=env.RECEIPT_BUDGET_ENTRY_VERB==='GET'
    if(!route){
      const pilotBudget=job.savePreviousMonthTest?env.RECEIPT_TEST_SAVE_BUDGET:env.RECEIPT_READONLY_TEST_BUDGET
      if(job.personalTest && admin && /^\d+$/.test(env.RECEIPT_READONLY_TEST_EMPLOYEE||'') &&
          pilotBudget?.startsWith(job.month.replace('-','')+'/'))
        return {...budgetSelection(pilotBudget,job.month),expectedEmployee:env.RECEIPT_READONLY_TEST_EMPLOYEE}
      for(const menu of ['left','top']){
        route=budgetMenuMethod(await request('',[],{menu}))
        if(route)break
      }
      get=true
    }
    if(!readMethod(route))throw Error('회사 메뉴에서 비용청구 예산 선택 화면의 조회 경로를 확인하지 못했습니다.')
    return selectBudget(await request(route,[],{get}),job.month)
  }
}
