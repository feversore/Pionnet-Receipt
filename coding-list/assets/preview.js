const key=document.body.dataset.screen;
const go=id=>location.assign(id+'.html');
// Coding-list pages use fixed sample photos and rows. Their page ID identifies the sample set.
const stagePages = { photos: ['photos', 'demo', 'empty'], review: ['review', 'read-review'] };
const errorStage = { 'scan-error': 'photos', 'no-eligible': 'photos', 'save-error': 'review', reauth: 'review' };
const categories = {
  lunch:'중식대', meet:'일반회의비', 팀장회의비:'팀장회의비',
  night:'야근식대', 시내교통비:'시내교통비', 문화지원비:'문화지원비',
  learning:'자기계발비', 차량유지비:'차량유지비', 의료지원비:'의료지원비',
  기념일복리비:'기념일복리비', 의료지원추가비:'의료지원추가비', 복리후생비:'복리후생비', 기타수당:'기타수당'
};
const storagePrefix = 'receipt-markup:';
function readPreview(name) {
  try { return JSON.parse(sessionStorage.getItem(storagePrefix + name)); } catch { return null; }
}
function writePreview(name, value) {
  try { sessionStorage.setItem(storagePrefix + name, JSON.stringify(value)); } catch { /* Default sample still works. */ }
}
function returnToWork(stage) {
  const saved = readPreview(stage);
  const page = stagePages[stage].includes(saved?.page) ? saved.page : stage;
  writePreview('category', saved?.category || 'lunch');
  location.replace(page + '.html?restored=1');
}
const query = new URLSearchParams(location.search);
const trigger=document.querySelector('#account-category');
if(trigger){
  const options=document.querySelector('#account-options');
  const picker=trigger.parentElement;
  function expand(open){options.hidden=!open;trigger.setAttribute('aria-expanded',String(open))}
  function select(id){
    trigger.querySelector('strong').textContent=categories[id];
    document.querySelector('[data-act="add"]').disabled=false;
    trigger.setAttribute('aria-label','계정항목 선택, '+categories[id]);
    for(const option of options.children)option.setAttribute('aria-pressed',String(option.dataset.category===id));
  }
  for(const [id,label] of Object.entries(categories)){
    const item=document.createElement('button');
    item.type='button';item.dataset.category=id;item.textContent=label;
    item.onclick=()=>{select(id);writePreview('category',id);expand(false);trigger.focus()};
    options.append(item);
  }
  const current=readPreview('category') || (key==='home-menu'?'lunch':null);
  if(Object.hasOwn(categories,current))select(current);
  trigger.onclick=()=>expand(options.hidden);
  document.addEventListener('pointerdown',e=>{if(!picker.contains(e.target))expand(false)});
  picker.onkeydown=e=>{if(e.key==='Escape'){expand(false);trigger.focus()}};
  picker.onfocusout=e=>{if(e.relatedTarget && !picker.contains(e.relatedTarget))expand(false)};
}
for(const gallery of document.querySelectorAll('.gallery')){
  const photos=gallery.querySelectorAll('.thumbnail').length;
  for(let i=photos;i<3;i++){
    const slot=document.createElement('div');slot.className='thumbnail empty-slot';slot.setAttribute('aria-hidden','true');gallery.append(slot);
  }
}
if(key==='review' && readPreview('category')==='learning'){
  const summary=document.createElement('p');
  summary.textContent='테스트 예산 202611/팀별월정기예산/전략기획팀 · 개인카드 · 면세 · 실제 등록 시 예산 청구 합계가 증가합니다.';
  document.querySelector('main').prepend(summary);
  const lookup=document.createElement('button');
  lookup.className='secondary';lookup.dataset.act='lookup-test';lookup.textContent='HTTP 예산 조회 테스트';
  summary.after(lookup);
  document.querySelectorAll('.receipt-meta time').forEach(node=>node.after(' · 테스트 사용일 2026-11-01'));
  document.querySelector('[data-act="submit"]').textContent='11월 1일로 테스트 행 등록';
}
if(key==='done'){
  const category=readPreview('category') || 'lunch';
  writePreview('registered:'+category,true);
  if(category==='learning')document.querySelector('#popup-title').textContent='테스트 등록 성공';
}
const activeStage = Object.keys(stagePages).find(stage => stagePages[stage].includes(key));
if (activeStage) {
  const category = readPreview('category') || 'lunch';
  const label = categories[category] || categories.lunch;
  document.querySelectorAll('.receipt-meta').forEach(node => {
    if (node.firstChild?.nodeType === 3) node.firstChild.textContent = label + ' ';
  });
  document.querySelectorAll('.gallery img[alt], .photo-plus[aria-label]').forEach(node => {
    const attr = node.hasAttribute('alt') ? 'alt' : 'aria-label';
    node.setAttribute(attr, node.getAttribute(attr).replace('중식대', label));
  });
  if (query.has('restored')) document.querySelector('.shell h1')?.focus();
  if(activeStage)writePreview(activeStage, { page: key, category });
}
const targets={'login-back':'connect','manage-users':'admin',history:'history','budget-back':'budget','keep-device':'admin-list','revoke-device':'admin',home:'home',photos:'photos',review:'review',settings:'settings',reset:'reset',upload:'upload-done',submit:'saving',remove:'empty',reauth:'connect','error-back':key==='scan-error'||key==='no-eligible'?'photos':'review','cancel-popup':'settings',confirm:key==='done'||key==='reset'?'home':'review',add:key==='home'?'home-menu':'photo-menu',category:'photos',pick:'photos'};
const captions={'인트라넷 연결':'connecting','다시 연결':'connect','연결 상태 확인':'connecting','다시 로그인':'connect','예산 조회 테스트':'budget-error','예시 판독 결과 확인':'sample-result','회사 로그인 화면 열기 ↗':'connect','취소':'connect'};
const loadingStates = {
  connecting: { label: '인트라넷 연결 중', next: 'connect.html?success=1' },
  scanning: { label: '영수증 판독 중', next: 'upload-done.html' },
  saving: { label: '인트라넷 등록 중', next: 'done.html' },
  authenticating: { label: '로그인 확인 중', next: 'connect.html?success=1' }
};
function showLoading(state) {
  const shell = document.querySelector('.shell');
  if (shell.inert) return;
  if (state === loadingStates.saving && shell.querySelector('.receipts')) {
    shell.classList.add('saving-receipts');
    shell.inert = true;
    const button = shell.querySelector('[data-act="submit"]');
    button.disabled = true;
    button.textContent = state.label;
    const status = document.createElement('p');
    status.className = 'saving-announcement';
    status.setAttribute('role', 'status');
    document.body.append(status);
    status.textContent = state.label;
    window.setTimeout(() => location.replace(state.next), 1600);
    return;
  }
  const layer = document.createElement('div');
  layer.className = 'busy-layer';
  layer.setAttribute('role', 'status');
  layer.setAttribute('aria-label', state.label);
  layer.innerHTML = '<span class="busy-spinner" aria-hidden="true"></span>';
  document.querySelector('.shell').inert = true;
  document.body.append(layer);
  window.setTimeout(() => location.replace(state.next), 1600);
}
const employees = readPreview('employees') || (key==='admin' ? [] : ['employee01']);
const selected = readPreview('selected-employee') || employees[0];
const previewState = new URLSearchParams(location.search).get('loading');
if (Object.hasOwn(loadingStates, previewState)) showLoading(loadingStates[previewState]);
document.addEventListener('submit',e=>e.preventDefault());
document.addEventListener('click',e=>{const b=e.target.closest('button,a');if(!b){if(e.target.classList.contains('overlay')&&!e.target.classList.contains('popup-overlay'))go(key==='home-menu'?'home':'photos');return}if(b.closest('.guide-back, #preview-login, #account-login, #approve, .login-recovery:not(#revoke-confirm)'))return;e.preventDefault();if (b.dataset.category && Object.hasOwn(categories, b.dataset.category)) writePreview('category', b.dataset.category);
if (b.dataset.act==='admin-settings') return location.assign('settings.html?role=admin');
if(key==='review' && b.dataset.act==='lookup-test')return document.querySelector('#test-result').showModal();
if(key==='review' && b.dataset.act==='submit' && readPreview('category')==='learning')return go('done');
if (b.dataset.employee) {writePreview('selected-employee',b.dataset.employee);return go('admin-revoke')}
if (b.dataset.act==='revoke-device') {
  const remaining=employees.filter(id=>id!==selected);
  writePreview('employees',remaining);
  return go(remaining.length?'admin-list':'admin');
}
if (key==='history' && b.dataset.act==='add') return document.querySelector('#history-picker').showModal();
if (b.dataset.act === 'error-back' && errorStage[key]) return returnToWork(errorStage[key]);
if (key === 'reauth' && b.dataset.act === 'reauth') return location.assign('connect.html?resume=review');

const next=targets[b.dataset.act]||captions[b.textContent.trim()];
const busy = b.dataset.act === 'upload' ? 'scanning' : next;
if(Object.hasOwn(loadingStates,busy)) showLoading(loadingStates[busy]); else if(next) go(next)});

if(key==='settings' && query.get('role')==='admin') document.querySelector('[data-act="manage-users"]').hidden=false;
const successDialog=document.querySelector('#login-success');
if(successDialog){
  if(query.has('success'))successDialog.showModal();
  successDialog.querySelector('button').onclick=event=>{event.stopPropagation();successDialog.close()};
  successDialog.onclose=()=>query.get('resume')==='review'?returnToWork('review'):go('home');
}
document.querySelector('#account-login')?.addEventListener('submit',event=>{
  event.preventDefault();
  event.currentTarget.reset();
  successDialog.showModal();
});
document.querySelector('#approve')?.addEventListener('submit',event=>{
  event.preventDefault();
  const employee=event.currentTarget.elements.employee.value.trim();
  if(!/^[-A-Za-z0-9_]{1,40}$/.test(employee)){
    document.querySelector('#notice').textContent='회사 아이디를 확인해 주세요.';
    return;
  }
  writePreview('employees',[...new Set([...employees,employee])].sort());
  go('admin-list');
});
if(document.querySelector('#approve')){
  const section=document.querySelector('.user-approval section');
  section.replaceChildren(section.querySelector('h2'));
  if(!employees.length){const p=document.createElement('p');p.textContent='승인된 사용자가 없습니다.';section.append(p)}
  for(const employee of employees){
    const row=document.createElement('div'), name=document.createElement('strong'), button=document.createElement('button');
    row.className='setting-row';name.textContent=employee;
    button.className='text-button';button.textContent='승인 해제';button.dataset.employee=employee;
    row.append(name,button);section.append(row);
  }
}
document.querySelectorAll('input:not(#account-login input, #approve input)').forEach(n=>{n.readOnly=true;n.autocomplete='off'});
if(key==='photo-menu'){const p=document.querySelector('.attachment'),b=document.querySelector('.photo-plus');function position(){const r=b.getBoundingClientRect();p.style.left=Math.max(8,Math.min(innerWidth-p.offsetWidth-8,r.right-p.offsetWidth))+'px';p.style.top=Math.max(8,r.top-p.offsetHeight-8)+'px';p.classList.add('anchored')}position();addEventListener('resize',position)}
if (key === 'admin-revoke') {
  const dialog = document.querySelector('#revoke-confirm');
  document.querySelector('#revoke-title').textContent=selected+'의 사용자 등록을 해제할까요?';
  dialog.addEventListener('cancel', () => go('admin-list'));
  dialog.showModal();
}
