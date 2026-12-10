import {parse} from 'parse5'
import {categories} from '../src/domain/rules.mjs'

const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value
const text=n=>n.nodeName==='#text'?n.value:(n.childNodes||[]).map(text).join('')
function nodes(root,match,out=[]){
  if(match(root))out.push(root)
  for(const child of root.childNodes||[])nodes(child,match,out)
  return out
}
function need(ok,msg){if(!ok)throw Error(msg)}
function single(items,msg){need(items.length===1,msg);return items[0]}
const named=(n,name)=>nodes(n,c=>attr(c,'name')===name)
const val=n=>attr(n,'value')??''
const findId=(root,id)=>single(nodes(root,n=>attr(n,'id')===id),'청구 목록 또는 합계 표를 확인하지 못했습니다.')
const cells=row=>(row.childNodes||[]).filter(n=>n.tagName==='td')
const controls=form=>nodes(form,n=>['input','select','textarea'].includes(n.tagName) && attr(n,'name')!==undefined && attr(n,'disabled')===undefined)
export function budgetMenuMethod(html){
  const matches=new Set()
  for(const n of nodes(parse(html),n=>n.tagName==='a' && text(n).trim()==='비용청구')){
    for(const value of [attr(n,'href'),attr(n,'onclick')]){
      if(!value)continue
      for(const raw of [value,...Array.from(value.matchAll(/['"]([^'"]+)['"]/g),m=>m[1])]){
        let url
        try{url=new URL(raw,'https://world.pionnet.co.kr:8096/')}catch{continue}
        if(url.origin==='https://world.pionnet.co.kr:8096' && url.pathname==='/budget/budgetMgmt.do' &&
           Array.from(url.searchParams.keys()).join(',')==='method' && readMethod(url.searchParams.get('method')))
          matches.add(url.searchParams.get('method'))
      }
    }
  }
  return matches.size===1?[...matches][0]:null
}
export const readMethod=value=>typeof value==='string' && /^(?:get|select|search|init|view|list|go|move|form|load|display|open|retrieve|show)[a-zA-Z0-9_]*$/i.test(value) &&
  !/(save|delete|insert|regist|update|remove)/i.test(value)
function amount(raw){
  const value=raw.replace(/\s*원\s*$/,'').trim()
  need(/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value) && Number.isSafeInteger(Number(value.replace(/,/g,''))),'청구 금액을 확인하지 못했습니다.')
  return Number(value.replace(/,/g,''))
}
export function selectBudget(html,month){
  const root=parse(html),form=single(named(root,'form_budget'),'회사 예산 선택 화면을 확인하지 못했습니다.')
  const label=month.replace('-','')+'/팀별월정기예산/전략기획팀'
  const select=single(named(form,'param_budget_code'),'회사 예산 선택란이 없습니다.')
  const option=single(nodes(select,n=>n.tagName==='option' && text(n).trim()===label),'이 직원의 해당 월 전략기획팀 예산을 하나로 특정할 수 없습니다.')
  const selection=budgetSelection(val(option),month)
  const overrides=Object.fromEntries(selection.fields)
  const fields=controls(form).filter(n=>attr(n,'name')!=='method').map(n=>{
    const name=attr(n,'name');return [name,overrides[name]??val(n)]
  })
  return {code:selection.code,fields}
}
export function budgetSelection(code,month){
  const label=month.replace('-','')+'/팀별월정기예산/전략기획팀',v=code.split('/')
  need(v.length===9 && [v[0],v[5],v[6]].join('/')===label && /^\d{8}$/.test(v[3]) && /^\d{8}$/.test(v[4]),'회사 예산 코드의 형식을 확인하지 못했습니다.')
  const date=s=>s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6)
  const overrides={param_budget_code:code,param_budget_name:v[5],param_drawup_mon:month,param_start_date:date(v[3]),param_end_date:date(v[4]),param_team_name:v[6],param_project_code:v[7],param_project_name:v[8]}
  return {code,fields:Object.entries(overrides)}
}
// These are literal arrays emitted by the company's Add Row function. Do not run page scripts.
function literalArray(source,name){
  let raw=new RegExp('\\b'+name+"\\s*=\\s*new Array\\((\\s*'[^\\r\\n]*?)\\)\\s*;").exec(source)?.[1]
  if(raw && name==='add_disp')raw=raw.replace(/,\s*select_emp_img\s*,\s*cal_popup\s*,/,", '', '',")
  need(raw && /^\s*'[^'\\]*'(?:\s*,\s*'[^'\\]*')*\s*$/.test(raw),'회사 신규행의 '+name+' 양식을 확인하지 못했습니다.')
  return [...raw.matchAll(/'([^']*)'/g)].map(m=>m[1])
}
function options(value,display){
  const vs=value.split('/'),ds=display.split('/')
  need(vs.length===ds.length,'계정항목 또는 사용구분 선택지가 변경됐습니다.')
  return ds.map((label,i)=>({label,value:vs[i],index:i}))
}
function rowValues(row){
  const data=Object.create(null)
  for(const control of controls(row)){
    const name=attr(control,'name')
    need(!Object.hasOwn(data,name),'청구 행에 중복된 항목이 있습니다.')
    data[name]=val(control)
  }
  data.check='N'
  data.acct_attr_id=data.org_acct_attr_id
  data.tmp_budget_use_method_code=data.budget_use_method_code+data.card_id+(data.card_no?';'+data.card_no:'')
  return data
}
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('')
export async function readBudgetDetail(html,budget){
  const root=parse(html),form=single(named(root,'frm'),'회사 청구 목록 양식을 확인하지 못했습니다.')
  need(val(single(named(form,'temp_budget_code'),'예산 코드가 없습니다.'))===budget.code,'조회된 청구 목록의 예산이 다릅니다.')
  const js=nodes(root,n=>n.tagName==='script').map(text).join('\n')
  const names=literalArray(js,'add_name'),values=literalArray(js,'add_value'),display=literalArray(js,'add_disp')
  need(names.length===values.length && names.length===display.length,'신규 청구 행의 양식이 변경됐습니다.')
  const defaults=Object.fromEntries(names.map((name,i)=>[name,values[i]]))
  need(['seq','status','temp_emp_no','budget_use_method_code','card_id','asset_yn','org_acct_attr_id','check','emp_name','acct_attr_id','firm_name','biz_no','budget_req_amt','additional_tax','budget_req_sum_amt','tax_yn','tmp_budget_use_method_code','card_no','bigo','asset_no'].every(k=>Object.hasOwn(defaults,k)),
    '신규 청구 행의 필수 항목이 빠져 있습니다.')
  need(/^\d+$/.test(defaults.temp_emp_no) && defaults.emp_name?.trim() && defaults.status==='insert' && defaults.seq==='0','로그인한 직원의 신규 청구 양식을 확인하지 못했습니다.')
  const accounts=options(defaults.acct_attr_id,display[names.indexOf('acct_attr_id')])
  const methods=options(defaults.tmp_budget_use_method_code,display[names.indexOf('tmp_budget_use_method_code')])
  const assets=/function\s+fn_selectAcct_code\([^)]*\)\s*\{\s*var\s+tokens_value\s*=\s*"([YN/]+)"\.split/.exec(js)?.[1].split('/')
  need(assets?.length===accounts.length,'계정별 자산번호 검사 설정이 바뀌었습니다.')
  const table=findId(form,'add_col'),rows=nodes(table,n=>n.tagName==='tr' && attr(n,'id')==='drawup')
  need(named(form,'seq').length===rows.length,'전체 청구 내역을 읽지 못했습니다.')
  const records=rows.map(rowValues),rowControls=new Set(rows.flatMap(controls))
  const base=controls(form).filter(n=>!rowControls.has(n)&&attr(n,'name')!=='method').map(n=>[attr(n,'name'),val(n)])
  const existing=[],summary=[]
  for(const [i,r] of records.entries()){
    need(r.status==='update' && /^\d+$/.test(r.seq) && /^\d+$/.test(r.temp_emp_no),'기존 청구 행의 식별 정보를 확인하지 못했습니다.')
    const entries=[]
    for(const c of controls(rows[i])){
      const name=attr(c,'name')
      if(name==='chk_check' || (attr(c,'type')==='checkbox' && attr(c,'checked')===undefined))continue
      entries.push([name,r[name]])
    }
    existing.push(...entries)
    const record={id:[r.temp_emp_no,r.org_acct_attr_id,r.seq].join('/'),digest:await hash(JSON.stringify(entries)),employee:r.temp_emp_no,
      date:r.budget_use_date,note:r.bigo,account:r.org_acct_attr_id,business:r.biz_no,merchant:r.firm_name,net:amount(r.budget_req_amt),vat:amount(r.additional_tax),
      total:amount(r.budget_req_sum_amt),tax:r.tax_yn,method:r.budget_use_method_code,card:r.card_id,last:r.card_no?.replace(/\D/g,'').slice(-4) || ''}
    // Hash stored ledger fields, independently of the order and values of the HTML controls.
    record.ledgerDigest=await hash(JSON.stringify([record.id,record.employee,r.emp_name,record.date,record.account,record.business,
      record.merchant,record.net,record.vat,record.total,record.tax,record.method,record.method==='30'?'':record.card,r.card_no,record.note,r.asset_no,r.asset_yn]
      .map(value=>typeof value==='string'?value.normalize('NFC').trim():value)))
    summary.push(record)
  }
  const totalRow=single(nodes(findId(form,'tbl_sum'),n=>n.tagName==='tr' && text(cells(n)[0]||{}).replace(/\s/g,'')==='청구합계'),'회사 화면의 청구 합계를 확인하지 못했습니다.')
  const total=amount(text(cells(totalRow)[3]||{}))
  need(new Set(summary.map(r=>r.id)).size===summary.length && summary.reduce((s,r)=>s+r.total,0)===total,'기존 청구 행의 건수 또는 합계가 맞지 않습니다.')
  const canSave=nodes(root,n=>attr(n,'disabled')===undefined && /^\s*fn_check_asset_no\(\)\s*;?\s*$/.test(attr(n,'onclick')||'')).length>0
  return {base,existing,summary,total,defaults,accounts,methods,assets,canSave}
}
export function prepareRows(detail,job){
  const fields=[],expected=[]
  for(const row of job.rows){
    const account=single(detail.accounts.filter(x=>x.label===categories[row.category]),'계정항목을 특정할 수 없습니다.')
    need(detail.assets[account.index]==='N','자산번호 확인이 필요한 계정은 자동 등록할 수 없습니다.')
    const personal=row.category==='learning'
    const choice=single(detail.methods.filter(x=>x.label===(personal?'개인카드':'법인('+job.card.last+')')),'사용할 카드를 하나로 특정할 수 없습니다.')
    const [method,number='']=choice.value.split(';'),code=method.slice(0,2),card=method.slice(2)
    need(/^\d{8}$/.test(method) && (personal?code==='30' && !number:code==='20' && !['000000','999999'].includes(card) && /^\d{13,19}$/.test(number) && number.startsWith(job.card.first) && number.endsWith(job.card.last)),'직원의 카드 정보와 회사 사용구분이 일치하지 않습니다.')
    if(!personal){
      const business=row.business||'',weights=[1,3,7,1,3,7,1,3,5]
      const check=weights.reduce((n,w,i)=>n+w*Number(business[i]),Math.floor(Number(business[8])*5/10))
      need(/^\d{10}$/.test(business) && (10-check%10)%10===Number(business[9]),'사업자번호를 확인해 주세요.')
    }
    const net=personal?row.total:row.net??(row.vat!=null?row.total-row.vat:Math.round(row.total/1.1)),vat=row.total-net
    need(Number.isSafeInteger(net) && net>=0 && vat>=0 && (personal || (row.vat==null||row.vat===vat)),'전표 금액과 부가세가 일치하지 않습니다.')
    const exempt=personal
    const r={...detail.defaults,check:'Y',chk_check:'Y',budget_use_date:row.date,acct_attr_id:account.value,biz_no:personal?'':row.business,
      firm_name:row.merchant,budget_req_amt:String(net),additional_tax:String(vat),budget_req_sum_amt:String(row.total),tax_yn:exempt?'Y':'N',
      tmp_budget_use_method_code:choice.value,card_no:number,budget_use_method_code:code,card_id:card,asset_yn:'N'}
    delete r[' ']
    if(job.savePreviousMonthTest){
      r.budget_use_date=row.testDate
      r.bigo='[등록 테스트] 원본 결제일 '+row.date
    }
    if(exempt)r.chk_tax_yn='Y'
    fields.push(...Object.entries(r))
    expected.push({employee:r.temp_emp_no,date:r.budget_use_date,...(job.savePreviousMonthTest && {note:r.bigo}),account:account.value,business:r.biz_no,merchant:row.merchant,net,vat,total:row.total,tax:r.tax_yn,method:code,card,last:number.slice(-4)})
  }
  return {fields:[...detail.base,...detail.existing,...fields],expected}
}
