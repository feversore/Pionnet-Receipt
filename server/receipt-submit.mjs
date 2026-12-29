import {prepareRows,readBudgetDetail} from './budget-form.mjs'
import {koreaDay,period,categories} from '../src/domain/rules.mjs'

const locked=new Set()
const total=rows=>rows.reduce((n,r)=>n+r.total,0)
const canonical=v=>typeof v==='string'?v.normalize('NFC').trim():v
function same(old,row){
  return ['employee','card','business','date','total'].every(k=>old[k]===row[k])
}
const snapshot=detail=>detail.summary.map(r=>[r.id,r.ledgerDigest])
const duplicateMessage='인트라넷에 동일한 청구 내역이 있습니다.'
function stop(message,code='CHECK'){
  throw Object.assign(Error(message),{code,status:409})
}

// Never infer a partial result from a count alone. Every added row must match
// exactly one expected row and all original rows and the sum must be intact.
export function identify(pending,detail){
  const originals=new Map(pending.before)
  const existing=detail.summary.filter(r=>originals.has(r.id))
  const added=detail.summary.filter(r=>!originals.has(r.id))
  if(existing.length!==originals.size||existing.some(r=>originals.get(r.id)!==r.ledgerDigest)||
    !added.length||detail.total!==pending.total+total(added))return null
  const matched=[]
  for(const row of added){
    const candidates=[]
    pending.expected.forEach((target,i)=>{
      if(!matched.includes(i)&&Object.entries(target).every(([k,v])=>canonical(row[k])===canonical(v)))candidates.push(i)
    })
    if(candidates.length!==1){
      // Two genuine purchases can share the same ledger fields. Only accept
      // indistinguishable rows when the entire group is present.
      if(!candidates.length||added.length!==pending.expected.length)return null
    }
    matched.push(candidates[0])
  }
  return matched.sort((a,b)=>a-b)
}

async function verify(tx,ctx,request,budget){
  const {book}=tx,p=book.pending
  if(!p)return {}
  if(p.code!==budget.code)stop('등록 당시의 예산과 다릅니다.')
  const read=async all=>readBudgetDetail(all?
    await request('selectBudgetReqMgmtAllData',[['temp_budget_code',p.code],['leader_yn',p.leader]]):
    await request('selectBudgetReqMgmtData',budget.fields),budget)
  let matched
  try{matched=identify(p,await read(true))}catch(e){if(e.code==='SESSION_STALE')throw e}
  if(!matched||matched.length!==p.ids.length){
    const second=identify(p,await read(false))
    if(!second)return {uncertain:true}
    if(second.length!==p.ids.length){
      const signature=second.join(',')
      if(!matched||matched.join(',')!==signature||p.partial!==signature){
        p.partial=signature
        p.partialAt=Date.now()
        await tx.save()
        return {uncertain:true}
      }
      if(Date.now()-p.partialAt<2500)return {uncertain:true}
    }
    matched=second
  }
  const ids=matched.map(i=>p.ids[i])
  const rows=matched.map(i=>({...book.rows.find(r=>r.id===p.ids[i]),logIndex:i}))
  const expected=matched.map(i=>p.expected[i])
  try{
    if(!ctx.sheetLog)throw Error()
    await ctx.sheetLog.enqueue({id:p.id,month:p.month,rows,expected,mayHaveSaved:true,sentAt:p.sentAt},p.name,categories)
  }catch{stop('시트 기록 대기열을 확인해 주세요. 인트라넷에는 다시 전송하지 않습니다.','LOG')}
  book.rows=book.rows.filter(r=>!ids.includes(r.id))
  for(const r of book.rows)if(p.ids.includes(r.id)){
    r.partial=true
    r.blocked='저장이 확인되지 않았습니다. 수정하거나 기존 내역을 다시 확인해 주세요.'
  }
  delete book.pending
  await tx.save()
  return {completed:ids.length,partial:p.ids.length-ids.length}
}

async function checkLog(log){
  try{await log.check()}catch{stop('구글 시트 기록을 준비할 수 없습니다. 관리자에게 문의해 주세요.','LOG')}
}

export async function processClaim(tx,ctx,data,statuses){
  const {book}=tx,{action,card}=ctx
  const candidates=book.rows.filter((r,i)=>!statuses[i].error)
  if(action==='check'&&!book.pending)return {}
  if(action==='revalidate'){
    const row=book.rows.find(r=>r.id===data.id)
    candidates.splice(0,candidates.length,row)
  }
  const month=book.pending?.month||candidates[0]?.date.slice(0,7)
  if(!month||(!book.pending&&candidates.some(r=>r.date.slice(0,7)!==month)))stop('같은 사용월의 영수증을 확인해 주세요.')
  const confirm=book.confirm
  if(action==='submit'&&(!confirm||confirm.token!==data.token||confirm.expires<Date.now()||
     confirm.day!==koreaDay()||confirm.session!==ctx.session||
     confirm.ids.join()!==candidates.map(r=>r.id).join()))stop('등록 정보가 변경되었습니다. 다시 확인해 주세요.')
  if(locked.has(month))stop('같은 예산을 처리 중입니다. 잠시 후 다시 시도해 주세요.')
  locked.add(month)
  try{
    const {request,budget}=await ctx.connect(month)
    if(book.pending)return await verify(tx,ctx,request,budget)
    const detail=await readBudgetDetail(await request('selectBudgetReqMgmtData',budget.fields),budget)
    if(detail.defaults.temp_emp_no!==ctx.employeeId)stop('팀원 정보와 인트라넷 청구인이 다릅니다. 관리자에게 문의해 주세요.')
    if(!detail.canSave)stop('해당 예산에 등록 권한이 없습니다.')
    const leader=detail.base.find(([key])=>key==='leader_yn')?.[1]
    if(leader==null)stop('예산 권한을 확인할 수 없습니다.')
    const eligible=[],conflicts=[]
    for(const row of candidates){
      const {expected:[target]}=prepareRows(detail,{card,rows:[row]})
      delete row.partial
      if(detail.summary.some(old=>same(old,target))){
        row.blocked=duplicateMessage
        conflicts.push(row.id)
      }else{
        delete row.blocked
        eligible.push(row)
      }
    }
    const ids=eligible.map(r=>r.id)
    delete book.confirm
    if(action==='revalidate'||!ids.length||action==='submit'&&conflicts.length){
      await tx.save()
      return {conflicts,revalidated:action==='revalidate'&&!conflicts.length}
    }
    const {fields,expected}=prepareRows(detail,{card,rows:eligible})
    await checkLog(ctx.sheetLog)
    await ctx.authorize()
    if(eligible.some(r=>period(r.date)!=='eligible'))stop('청구 기간이 변경되었습니다. 다시 확인해 주세요.')
    if(action==='prepare'){
      const token=crypto.randomUUID()
      book.confirm={token,ids,expected,code:budget.code,day:koreaDay(),session:ctx.session,expires:Date.now()+120000}
      await tx.save()
      return {preview:{token,count:ids.length,total:total(eligible),excluded:book.rows.length-ids.length},conflicts}
    }
    if(action!=='submit'||budget.code!==confirm.code||JSON.stringify(confirm.expected)!==JSON.stringify(expected))
      stop('예산 또는 등록 정보가 변경되었습니다. 다시 확인해 주세요.')
    // The only write to the intranet. Persist recovery evidence FIRST, even for an abrupt shutdown.
    book.pending={id:confirm.token,ids,month,code:budget.code,leader,expected,before:snapshot(detail),
      total:detail.total,sentAt:Date.now(),name:ctx.name}
    await tx.save()
    try{
      await request('rigistDrawupReqDtlSave',fields)
      return await verify(tx,ctx,request,budget)
    }catch(e){
      if(e.code==='SESSION_STALE'||e.code==='LOG')throw e
      return {uncertain:true}
    }
  }finally{locked.delete(month)}
}
