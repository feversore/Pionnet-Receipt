export const categories = {
  lunch:'중식대', meet:'일반회의비', 팀장회의비:'팀장회의비',
  night:'야근식대', 시내교통비:'시내교통비', 문화지원비:'문화지원비',
  learning:'자기계발비', 차량유지비:'차량유지비', 의료지원비:'의료지원비',
  기념일복리비:'기념일복리비', 의료지원추가비:'의료지원추가비', 복리후생비:'복리후생비', 기타수당:'기타수당'
};
export const koreaDay = (now=new Date()) => new Date(now.getTime()+9*3600000).toISOString().slice(0,10);
export function validDate(s) {return typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;}
export function shiftMonth(m,n) {const d=new Date(m+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);}
export const learningTestDate='2026-11-01';
export function isCardLabel(value) {
  const label=cleanShop(value).replace(/\s+/g,'').toUpperCase();
  return /^(?:(?:KB국민|KB|국민|신한|삼성|현대|롯데|하나|우리|NH농협|농협|비씨|BC|IBK기업|기업)(?:법인|개인|신용|체크)?카드(?:법인|개인|신용|체크)?|(?:신용|체크|법인|개인)카드|VISA|MASTERCARD|AMEX)$/.test(label);
}
const registrationStartDay='16';
export function period(date,day=koreaDay()) {
  if(!validDate(date))return 'unreadable';
  if(date>day)return 'future';
  const month=date.slice(0,7);
  if(day<month+'-'+registrationStartDay)return 'waiting';
  return day>shiftMonth(month,1)+'-15'?'expired':'eligible';
}
export function cleanShop(value) {
  // Replace printed symbols before compatibility folding can turn e.g. ™ into letters.
  return String(value ?? '').replace(/[\p{P}\p{S}]+/gu, ' ').normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const money = v => Number.isSafeInteger(v)&&v>=0&&v<=1000000000;
export function readable(r) {
  return Boolean(validDate(r.date)&&/^\d{10}$/.test(r.business)&&cleanShop(r.merchant)&&/^\d{4}$/.test(r.first)&&money(r.total)&&r.total>0&&!r.manualReview &&
    (r.net==null||money(r.net))&&(r.vat==null||money(r.vat))&&(r.net==null||r.vat==null||r.net+r.vat===r.total));
}
export function normalize(r) {
  const out={};for(const k of ['id','hash','category','date','business','merchant','first','approval','approvedAt','paidAt'])out[k]=typeof r[k]==='string'?r[k].slice(0,200):'';
  out.business=out.business.replace(/\D/g,'');out.merchant=cleanShop(out.merchant);
  for(const k of ['total','net','vat'])out[k]=r[k]??null;
  out.cancelled=Boolean(r.cancelled);out.manualReview=Boolean(r.manualReview);
  if(!/^\d{4,20}$/.test(out.approval))out.approval='';
  for(const k of ['approvedAt','paidAt'])if(!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(out[k]))out[k]='';
  return out;
}
export function duplicate(a,b) {
  if(a.owner!==b.owner||a.last!==b.last||a.first!==b.first)return '';
  if(a.hash&&a.hash===b.hash)return 'same';
  if(a.date!==b.date||a.total!==b.total||!a.business||a.business!==b.business)return '';
  const hasApprovals=Boolean(a.approval && b.approval);
  if(hasApprovals && a.approval!==b.approval)return '';
  let sameSecond=false;
  for(const key of ['approvedAt','paidAt']){
    if(!a[key] || !b[key])continue;
    const precision=Math.min(a[key].length,b[key].length);
    if(a[key].slice(0,precision)!==b[key].slice(0,precision))return hasApprovals?'suspect':'';
    if(precision===8)sameSecond=true;
  }
  return hasApprovals || sameSecond?'same':'suspect';
}
export function classify(r,card,records,day=koreaDay()) {
  if(records.some(other=>other.hiddenFromHistory && other.hash===r.hash))return {status:'excluded',reason:'이미 전송된 테스트 영수증입니다.'};
  if(isCardLabel(r.merchant) || !r.merchant?.trim())return {status:'unreadable',reason:'가맹점 상호를 확인할 수 없습니다. 매장명이나 가맹점명이 보이는 사진을 올려 주세요.'};
  if(r.category==='learning'){
    if(r.manualReview || !validDate(r.date) || !r.merchant.trim() || !money(r.total) || r.total===0)
      return {status:'unreadable',reason:'개인 영수증의 날짜·상호·합계를 확인할 수 없습니다.'};
    if(r.cancelled || r.date>day)return {status:'excluded',reason:'취소·환불 전표 또는 미래 결제일입니다.'};
    if(records.some(other=>other.hash===r.hash))return {status:'excluded',reason:'이미 담거나 등록한 영수증입니다.'};
    return {status:'eligible',reason:''};
  }
  if(!/^\d{4}$/.test(r.first))return {status:'unreadable',reason:'영수증의 카드번호 앞 4자리를 확인할 수 없습니다. 카드번호 줄이 선명하게 보이도록 다시 촬영해 주세요.'};
  if(!readable(r))return {status:'unreadable',reason:'영수증을 읽지 못했습니다. 사진을 다시 선택해 주세요.'};
  if(r.cancelled)return {status:'excluded',reason:'취소·환불 전표입니다.'};
  if(r.first!==card.first)return {status:'excluded',reason:`영수증에서 읽은 앞 4자리(${r.first})와 등록한 앞 4자리(${card.first})가 다릅니다. 영수증의 카드번호 줄과 앱에 등록한 번호를 확인해 주세요.`};
  const candidate={...r,owner:card.owner,last:card.last};
  const same=records.find(x=>x.id!==r.id&&!x.match&&duplicate(candidate,x)==='same');
  if(same)return {status:'excluded',reason:'이미 담거나 등록한 영수증입니다.',match:same.id};
  const suspect=records.find(x=>x.id!==r.id&&!x.match&&duplicate(candidate,x)==='suspect');
  if(suspect)return {status:'excluded',reason:'다른 영수증과 중복이 의심됩니다.',match:suspect.id};
  const status=period(r.date,day);
  return {status:['future','expired'].includes(status)?'excluded':status,reason:status==='future'?'미래 결제일입니다.':status==='expired'?'청구 기간이 마감되었습니다.':status==='waiting'?`해당 사용월의 ${registrationStartDay}일부터 등록할 수 있습니다.`:''};
}
export function countsMatch(total,results) {return total===results.length&&new Set(results.map(x=>x.id)).size===total&&results.every(r=>['unreadable','eligible','waiting','excluded'].includes(r.status));}
export const sum = rows => rows.reduce((n,r)=>n+r.total,0);
export function rowDifferences(expected,actual,card,claimant) {
  if(!actual)return ['청구 행'];
  const fields={claimant:'청구인',date:'사용일',business:'사업자번호',category:'계정항목',total:'합계',usage:'사용구분',last:'카드번호 뒤 4자리'};
  const values={...expected,claimant,usage:`법인(${card.last})`,last:card.last};
  const differences=Object.keys(fields).filter(k=>actual[k]!==values[k]).map(k=>fields[k]);
  if(cleanShop(actual.merchant)!==cleanShop(expected.merchant))differences.push('상호');
  if(!money(actual.net))differences.push('공급가액');
  if(!money(actual.vat))differences.push('부가세');
  if(actual.net+actual.vat!==actual.total)differences.push('공급가액과 부가세의 합');
  return differences;
}
export function rowMatches(expected,actual,card,claimant) {
  return rowDifferences(expected,actual,card,claimant).length===0;
}
export function reconcile(before,after,expected,card,claimant) {
  const ids=new Set(before.rows.map(r=>r.key));
  if(ids.size!==before.rows.length||new Set(after.rows.map(r=>r.key)).size!==after.rows.length)return {state:'uncertain'};
  for(const old of before.rows){const live=after.rows.find(r=>r.key===old.key);if(!live||JSON.stringify(live)!==JSON.stringify(old))return {state:'uncertain'};}
  const added=after.rows.filter(r=>!ids.has(r.key));const remaining=[...expected],matched=[];
  for(const row of added){const candidates=remaining.filter(r=>rowMatches(r,row,card,claimant));if(!candidates.length||(candidates.length>1&&added.length!==expected.length))return {state:'uncertain'};const r=candidates[0];matched.push({id:r.id,key:row.key});remaining.splice(remaining.indexOf(r),1);}
  if(after.total-before.total!==sum(added))return {state:'uncertain'};
  return {state:remaining.length?'partial':'done',matched,missing:remaining};
}
