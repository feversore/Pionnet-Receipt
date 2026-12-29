import {categories,cleanShop,normalize,duplicate,isCardLabel,businessValid,period,koreaDay,shiftMonth,validDate} from '../src/domain/rules.mjs'
import {processClaim} from './receipt-submit.mjs'

const uuid=()=>crypto.randomUUID()
const digits=v=>/^\d{4}$/.test(v||'')
export const fail=(message,code='RECEIPT',status=409)=>{throw Object.assign(Error(message),{code,status})}
const category=k=>typeof k==='string' && Object.hasOwn(categories,k)
const fields=['category','merchant','business','date','total']
const stale=()=>fail('영수증 내역이 변경되었습니다. 다시 확인해 주세요.','STALE_LIST')
const busy=()=>fail('이전 등록 결과를 먼저 확인해 주세요.','PENDING')
const hardError=r=>r.retry || r.empty || r.cancelled || r.cancelUnknown || !digits(r.first)
const cardMismatch=(r,card)=>!card||r.first!==card.first||Boolean(r.printedLast&&r.printedLast!==card.last)
function fieldError(r,card,today){
  if(r.retry)return '판독 서버에 연결하지 못했습니다. 다시 시도해 주세요.'
  if(r.empty)return '영수증을 읽지 못했습니다. 다시 촬영해 주세요.'
  if(r.cancelled||r.cancelUnknown)return '취소·환불 여부를 확인해 주세요.'
  if(!digits(r.first))return '영수증에서 카드번호 앞 4자리를 확인할 수 없습니다.'
  if(cardMismatch(r,card))return '배정된 법인카드와 다릅니다. 사용하신 카드를 확인해 주세요.'
  if(!category(r.category))return '계정항목을 선택해 주세요.'
  if(!cleanShop(r.merchant)||isCardLabel(r.merchant))return '상호명을 확인해 주세요.'
  if(!businessValid(r.business))return '사업자번호를 확인해 주세요.'
  if(!validDate(r.date))return '결제일을 확인해 주세요.'
  const when=period(r.date,today)
  if(when==='future')return '결제일이 미래 날짜입니다.'
  if(when==='expired')return Number(r.date.slice(5,7))+'월 사용분은 청구 기간이 지났습니다.'
  if(when==='waiting')return Number(r.date.slice(5,7))+'월 16일부터 등록할 수 있습니다.'
  if(!Number.isSafeInteger(r.total)||r.total<1||r.total>1000000000)return '결제금액을 확인해 주세요.'
  if(r.manualReview&&!r.edited)return '원본을 확인하고 판독 정보를 수정해 주세요.'
  return ''
}

function comparison(r,previous){
  // Compare only this employee's current corporate drafts, across expense categories.
  for(const other of previous){
    const match=duplicate({...r,hash:''},other)
    if(match==='same')return {same:true}
  }
  return {suspects:previous.filter(x=>duplicate({...r,hash:''},x)==='suspect'&&!r.distinct?.includes(x.id))}
}
export function evaluate(book,card,day=koreaDay()){
  const valid=[]
  return book.rows.map(r=>{
    let error=fieldError(r,card,day), suspects=[]
    if(!error){
      const match=comparison(r,valid)
      suspects=match.suspects||[]
      if(match.same)error='이미 추가된 영수증입니다.'
      else if(suspects.length)error='동일한 날짜, 가맹점, 금액의 영수증이 있습니다.'
      else valid.push(r)
    }
    const cause=error||r.blocked||''
    return {id:r.id,image:r.image,category:r.category,date:r.date,business:r.business,merchant:r.merchant,total:r.total,
      edited:!!r.edited,error:cause,canEdit:!hardError(r)&&!cardMismatch(r,card)&&(!r.blocked||!!r.partial),
      suspects:suspects.map(x=>x.id),retry:!!r.retry,blocked:!!r.blocked}
  })
}

export function expires(row){
  // Expired / unreadable OCR dates must not erase a newly acquired photo before correction.
  const basis=validDate(row.date)&&row.date<=row.added&&period(row.date,row.added)!=='expired'?row.date:row.added
  return shiftMonth(basis.slice(0,7),1)+'-16'
}
async function purge({book,save},today=koreaDay()){
  const rows=book.rows.filter(r=>book.pending?.ids.includes(r.id)||expires(r)>today)
  if(rows.length!==book.rows.length){
    book.rows=rows
    delete book.confirm
    await save()
  }
}
export async function sweep(vault){
  for(const owner of await vault.owners())await vault.use(owner,tx=>purge(tx))
}
function corrections(data){
  if(!data||Object.keys(data).some(k=>!fields.includes(k))||!category(data.category)||
     typeof data.merchant!=='string'||data.merchant.trim().length>100||
     typeof data.business!=='string'||!/^\d{10}$/.test(data.business)||
     typeof data.date!=='string'||!Number.isSafeInteger(data.total))fail('수정한 값을 확인해 주세요.')
  return {...data,merchant:cleanShop(data.merchant)}
}

async function analyze(ctx,bytes,mime){
  try{
    const response=await ctx.recognize(new Blob([bytes],{type:mime}))
    const data=await response.json()
    if(!response.ok){
      if(data.code==='IMAGE')fail(data.message,'IMAGE')
      return {outage:data.message||'판독에 실패했습니다.'}
    }
    return {items:data.receipts?.length?data.receipts:[{empty:true}]}
  }catch(e){
    if(e.code==='IMAGE')throw e
    return {outage:'판독 서버에 연결할 수 없습니다.'}
  }
}

async function addPhoto(tx,ctx,data,retry){
  const {book}=tx,{card}=ctx
  let bytes,mime,hash,kind,account
  if(retry){
    bytes=tx.image(retry.image)
    ;({mime,hash,kind}=retry)
    account=retry.category
  }else{
    const url=new URL(ctx.req.url)
    kind=url.searchParams.get('kind')
    account=url.searchParams.get('category')
    if(!['camera','photos','file'].includes(kind)||!category(account))fail('사진과 계정항목을 확인해 주세요.')
    mime=ctx.req.headers.get('content-type')
    bytes=new Uint8Array(await ctx.req.arrayBuffer())
    const signature=mime==='image/jpeg'?[255,216,255]:[137,80,78,71,13,10,26,10]
    if(!['image/jpeg','image/png'].includes(mime)||bytes.length>4194304||!signature.every((v,i)=>bytes[i]===v))
      fail('사진 크기와 형식을 확인해 주세요.','IMAGE')
    hash=await ctx.hash(bytes)
    if(book.rows.some(r=>r.hash===hash))return {duplicates:1}
  }
  const {items,outage}=await analyze(ctx,bytes,mime)
  await ctx.authorize()
  if(outage&&kind==='camera')return {camera:'retry',reason:outage}
  if(outage&&retry)return {outage}
  const today=koreaDay(),added=[],previous=book.rows.filter(r=>r!==retry)
  const known=previous.filter(r=>!fieldError(r,card,today))
  let duplicates=0
  for(const item of items||[{retry:true}]){
    const raw=normalize(item)
    const r={...raw,id:uuid(),hash,mime,kind,added:retry?.added||today,category:account,
      original:raw,retry:!!item.retry,empty:!!item.empty,cancelUnknown:item.cancelled==null}
    if(!fieldError(r,card,today)){
      const {same}=comparison(r,known)
      if(same){duplicates++;continue}
      known.push(r)
    }
    added.push(r)
  }
  if(!added.length){
    if(retry){book.rows=previous;await tx.save()}
    return {duplicates}
  }
  if(kind==='camera'&&added.every(r=>fieldError(r,card,today))){
    return {camera:'retake',reason:fieldError(added[0],card,today),duplicates}
  }
  const image=retry?.image||tx.add(bytes)
  for(const row of added)row.image=image
  book.rows=previous.concat(added)
  book.category=account
  delete book.confirm
  await tx.save()
  return {duplicates,added:added.map(r=>r.id),outage}
}

export async function handleBook(ctx){
  const {owner,card,vault,action}=ctx
  if(!card)fail('관리자에게 법인카드 배정을 요청해 주세요.')
  const data=action==='add'?{version:Number(new URL(ctx.req.url).searchParams.get('version'))}:await ctx.payload()
  return vault.use(owner,async tx=>{
    const {book,save}=tx
    const currentSession=await ctx.authorize()
    if(['activity','add','retry','edit','delete','distinct','prepare','submit','revalidate'].includes(action)){
      await ctx.refreshCompany(currentSession)
      if(action==='activity')return ctx.ok({ok:true})
    }
    await purge(tx)
    const view=(extra={})=>ctx.ok({
      version:book.version,category:book.category,rows:evaluate(book,card),pending:!!book.pending,...extra
    })
    if(action==='list')return view()
    if(action==='image'){
      const record=book.rows.find(r=>r.image===data.id)
      if(!record)fail('사진을 찾을 수 없습니다.')
      return new Response(tx.image(record.image),{headers:{'content-type':record.mime,'cache-control':'no-store','x-content-type-options':'nosniff'}})
    }
    if(data.version!==book.version)stale()
    if(book.pending&&action!=='check')busy()
    if(['prepare','submit','check'].includes(action)){
      const extra=await processClaim(tx,ctx,data,evaluate(book,card))
      return view(extra)
    }
    if(action==='add')return view(await addPhoto(tx,ctx,data))
    const row=book.rows.find(r=>r.id===data.id)
    if(!row)stale()
    const current=evaluate(book,card).find(r=>r.id===row.id)
    if(action==='retry'&&row.retry)return view(await addPhoto(tx,ctx,data,row))
    if(action==='delete'){
      book.rows=book.rows.filter(r=>r.id!==row.id)
    }else if(action==='edit'&&current.canEdit){
      const updated={...row,...corrections(data.values),edited:true,distinct:[]}
      const error=fieldError(updated,card,koreaDay())
      if(error)fail(error)
      if(comparison(updated,book.rows.filter(x=>x!==row&&!fieldError(x,card,koreaDay()))).same)fail('이미 추가된 영수증입니다.')
      for(const other of book.rows)other.distinct=other.distinct?.filter(id=>id!==row.id)
      Object.assign(row,updated)
      delete row.blocked
      delete row.partial
    }else if(action==='distinct'&&current.suspects.length){
      row.distinct=[...new Set([...(row.distinct||[]),...current.suspects])]
    }else if(action==='revalidate'&&row.blocked){
      return view(await processClaim(tx,ctx,data,evaluate(book,card)))
    }else fail('이 영수증은 수정할 수 없습니다.')
    delete book.confirm
    await save()
    return view()
  })
}
