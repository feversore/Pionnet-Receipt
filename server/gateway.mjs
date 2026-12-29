import {intranetOrigin,newAgent,loginTask,agentCall,respond,inspectAgent,sendTask,safeAction} from './agent.mjs';
import {normalize, readable, classify, categories, period, isCardLabel, reconcile, rowMatches, koreaDay, sum} from '../src/domain/rules.mjs';
import {recognizeOpenAI} from './recognition.mjs';
import {advanceClaim} from './claims.mjs';
import {handleBook} from './receipt-book.mjs'
import {advanceHttpClaim,budgetEntry} from './http-claims.mjs';
import {resetConfirmedTest} from './test-history.mjs';
import {openSession,sealSession,budgetClient,localRecovery} from './company-session.mjs';
import {browserLink,closeBrowser} from './browser-link.mjs';
import {teamMemberFor, sameCard} from './team-members.mjs';
import {registration, isAdministrator, manageEmployees, initializeHostedRegistration} from './employees.mjs';
export const ok=(body,status=200,headers={})=>Response.json(body,{status,headers:{'cache-control':'no-store',...headers}});
const problem=(message,code='WEB',status=409)=>Object.assign(Error(message),{code,status});
const hex=b=>Array.from(new Uint8Array(b),c=>c.toString(16).padStart(2,'0')).join('');
const hash=async value=>hex(await crypto.subtle.digest('SHA-256',typeof value==='string'?new TextEncoder().encode(value):value));
export const one=(db,owner,kind,id)=>db.prepare('SELECT revision,data FROM web_receipt_state WHERE owner=? AND kind=? AND id=?').bind(owner,kind,id).first().then(r=>r&&({...JSON.parse(r.data),rev:r.revision}));
export async function put(db,owner,kind,id,record,rev=record.rev){
  const {rev:unused,...data}=record;
  const stmt=rev==null?db.prepare('INSERT INTO web_receipt_state(owner,kind,id,revision,data) VALUES(?,?,?,1,?) ON CONFLICT DO NOTHING').bind(owner,kind,id,JSON.stringify(data)):
    db.prepare('UPDATE web_receipt_state SET data=?,revision=revision+1 WHERE owner=? AND kind=? AND id=? AND revision=?').bind(JSON.stringify(data),owner,kind,id,rev);
  if(!(await stmt.run()).meta.changes)throw problem('다른 요청이 진행 중입니다. 화면을 다시 확인해 주세요.','BUSY');
  return {...data,rev:(rev||0)+1};
}
export async function pilotSlot(db,kind,limit){
  const change=await db.prepare("INSERT INTO web_receipt_state(owner,kind,id,revision,data) VALUES('pilot','quota',?,1,'{}') ON CONFLICT(owner,kind,id) DO UPDATE SET revision=web_receipt_state.revision+1 WHERE web_receipt_state.revision<?").bind(kind+'-'+koreaDay(),limit).run();
  if(!change.meta.changes)throw problem('웹 시험 사용 한도에 도달했습니다.','CREDIT',429);
}
const sessionCookie='__Host-pion-web';
const pin='browser';
async function discardDraft(db,s,device){
  if(!s?.owner || !s.draftId)return;
  const json=db.postgres?'data::jsonb':'data';
  await db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND (kind='plan' OR kind LIKE 'ocr-%') AND ${json} ->> 'draftId'=?`)
    .bind(s.owner,s.draftId).run();
  const job=await one(db,s.owner,'job','current');
  if(job?.device!==device || job.draftId!==s.draftId || job.mayHaveSaved || ['done','cancelled'].includes(job.status))return;
  // If the sender already committed the save intent, this revision no longer matches.
  const removed=await db.prepare("DELETE FROM web_receipt_state WHERE owner=? AND kind='job' AND id='current' AND revision=?")
    .bind(s.owner,job.rev).run();
  if(removed.meta.changes)await unlockMonth(db,job);
}
async function webRoute(req,env){
  const url=new URL(req.url), path=url.pathname.slice('/api/web'.length);
  if(req.method!=='POST'||req.headers.get('origin')!==url.origin)return ok({message:'요청 주소를 확인해 주세요.'},403);
  if(!env.DB)return ok({message:'서버 데이터베이스 설정이 필요합니다.'},503);
  const db=env.DB, key=env.OPENAI_API_KEY;
  const direct=env.httpLogin || env.localLogin;
  let secret=req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-pion-web=([0-9a-f]{64})(?:;|$)/)?.[1];
  if(path==='/bootstrap'){
    if(env.httpLogin && env.RECEIPT_INITIAL_ADMIN_ID)await initializeHostedRegistration(db,env.RECEIPT_INITIAL_ADMIN_ID);
    if(env.RECEIPT_CONFIRMED_TEST_RESET)await resetConfirmedTest(db,env.RECEIPT_CONFIRMED_TEST_RESET);
    secret ||= hex(crypto.getRandomValues(new Uint8Array(32)));
    return ok({ok:true,...(direct && {loginMethod:'http'})},200,{'set-cookie':sessionCookie+'='+secret+'; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict'});
  }
  if(!secret)throw problem('브라우저 쿠키를 확인해 주세요.','AUTH',401);
  const device=await hash(secret);
  let s=await one(db,device,'session',pin);
  const draft=req.headers.get('x-web-draft');
  if(draft && draft!==s?.draftId)throw problem('로그인 세션이 변경되었습니다.','AUTH',401);
  const payload=async()=>{if(!req.headers.get('content-type')?.startsWith('application/json'))throw problem('요청 형식을 확인해 주세요.');const raw=await req.text();if(raw.length>160000)throw problem('요청이 너무 큽니다.');return JSON.parse(raw);};
  const update=async patch=>(s=await put(db,device,'session',pin,{...s,...patch}));
  const employees=env.employeeDB || db;
  if(path==='/logout'){
    // Invalidate the session locally even if upstream cleanup is unavailable.
    const remote = s?.session, pendingBrowser=s?.browserLink?.id;
    env.localLogin?.close(device);
    const previous=s;
    if(s) await update({phase:'signed-out',owner:null,employee:null,loginAccount:null,session:null,companySession:null,browserLink:null,claimant:null,checked:0,authSubmitted:false,draftId:null});
    await discardDraft(db,previous,device);
    await Promise.all([closeBrowser(key,remote),closeBrowser(key,pendingBrowser)]);
    return ok({ok:true});
  }
  let input, account;
  if(s?.phase==='ready' && (Date.now()-s.checked>600000 || (env.httpClaims && !s.companySession) || !s.draftId)){
    await update({phase:'stale',companySession:null});
    await discardDraft(db,s,device);
  }
  if(env.httpClaims && ['working','opening','job-auth'].includes(s?.phase) && s.session){
    const previousBrowser=s.session;
    await update({phase:'stale',session:null,browserLink:null,claimant:null,authSubmitted:false,checked:0});
    await closeBrowser(key,previousBrowser);
  }
  if(path==='/connect'){
    input=await payload();
    if(!input || typeof input!=='object' || Array.isArray(input))throw problem('로그인 입력을 확인해 주세요.','INVALID_INPUT',400);
    account=typeof input.account==='string' ? input.account.trim() : '';
    if(!/^[-A-Za-z0-9_]{1,40}$/.test(account))throw problem('회사 아이디를 확인해 주세요.','INVALID_CREDENTIAL_INPUT',400);
    if((s?.owner && account!==s.employee) || (['working','opening','credentials','job-auth'].includes(s?.phase) && account!==s.loginAccount))
      throw problem('로그아웃 후 다른 회사 아이디로 연결해 주세요.','ACCOUNT_CHANGED');
  }
  if(path==='/respond' && !s)throw problem('인트라넷에 로그인해 주세요.','AUTH',401);
  if(direct && (path==='/connect' || (path==='/respond' && !(s?.phase==='job-auth' && s.session)))){
    const start=path==='/connect';
    if(!start)input=await payload();
    if(s?.phase==='ready' && Date.now()-s.checked<=600000 && (!env.httpClaims || s.companySession))return ok({phase:'ready'});
    if(s?.phase==='opening' && Date.now()-s.started<=90000)throw problem('로그인 요청을 처리하고 있습니다.','BUSY');
    if(!start && s?.phase!=='credentials')throw problem('로그인을 다시 시작해 주세요.','SESSION_EXPIRED');
    if(!start && Date.now()-s.started>300000)throw problem('회사 로그인 시간이 지났습니다.','SESSION_EXPIRED');
    if(!start && (!s.loginAccount || input?.account!==s.loginAccount))throw problem('처음 입력한 회사 아이디를 확인해 주세요.','ACCOUNT_CHANGED');
    if(!start && (typeof input.password!=='string' || !input.password || input.password.length>1024))throw problem('비밀번호를 확인해 주세요.','INVALID_CREDENTIAL_INPUT',400);
    const keepBrowser=!env.httpClaims && s?.session && s.claimant && s.authSubmitted && s.employee===(start?account:s.loginAccount);
    const obsolete=env.httpClaims && [s?.session,s?.browserLink?.id].filter(Boolean);
    await update({phase:'opening',loginAccount:start?account:s.loginAccount,started:Date.now(),checked:0,companySession:null,...(!keepBrowser && {session:null,browserLink:null,claimant:null,previous:null,authSubmitted:false})});
    if(obsolete?.length)await Promise.all(obsolete.map(id=>closeBrowser(key,id)));
    let result,verified;
    try {
      const body=start?{}:{requestId:'http-login',values:{login_id:s.loginAccount,password:input.password}};
      result=await direct.perform(device,start?'start':'respond',body,env.httpClaims?state=>{verified=state}:undefined);
    } catch(e){
      await update({phase:'failed',message:e.message,failureCode:e.code});
      throw e;
    }
    if(!start && result.phase==='authenticated' && result.submission?.outcome==='main_redirect'){
      const employee=s.loginAccount, owner=await hash('pionnet:'+employee);
      if(s.owner && s.owner!==owner){
        await update({phase:'failed',failureCode:'ACCOUNT_CHANGED',message:'처음 로그인한 회사 계정으로 다시 연결해 주세요.'});
        return ok({phase:'failed',code:s.failureCode,message:s.message});
      }
      if(env.httpClaims && !verified)throw problem('회사 로그인 세션을 유지하지 못했습니다. 다시 로그인해 주세요.','SESSION_STALE',401);
      if(verified){
        if(env.vault && env.localLogin?.verify)verified={...verified,followExpiry:true}
        else verified={...verified,expiresAt:Math.min(verified.expiresAt,Date.now()+600000)}
      }
      await discardDraft(db,s,device);
      const checked=Date.now()
      await update({phase:'ready',employee,owner,draftId:crypto.randomUUID(),checked,failureCode:null,
        ...(verified && {companyChecked:checked,companySession:await sealSession(secret,employee,verified)})});
      return ok({phase:'ready',loginSucceeded:true});
    }
    if(result.phase==='authenticated')result={...result,message:'회사 화면에서 로그인 상태를 확인했습니다. 웹앱에 연결할 직원 계정은 확인하지 못했습니다.'};
    await update({phase:result.phase,message:result.message || null,failureCode:result.code || null});
    return ok(result);
  }
  if(path==='/connect'){
    if(!key) return ok({code:'API_CONFIG',message:'이 환경에는 서버용 OpenAI API 키가 설정되어 있지 않습니다.'},503);
    if(s&&['opening','working','action'].includes(s.phase))return ok({phase:s.phase});
    if(s?.phase==='ready' && Date.now()-s.checked<=600000)return ok({phase:'ready'});
    if(s?.phase==='ready') await update({phase:'stale'});
    if(s?.phase==='stale'&&s.session){
      await update({phase:'working',loginAccount:account,failureCode:null,started:Date.now(),...(env.logLoginFailure && {loginApprovals:null})});
      try{await pilotSlot(db,'browser-turns',60);await sendTask(key,s.session,loginTask());}
      catch(e){await update({phase:'failed',message:e.message});throw e;}
      return ok({phase:'working'});
    }
    await update({phase:'opening',loginAccount:account,failureCode:null,started:Date.now(),session:null,previous:null,authSubmitted:false,checked:0,...(env.logLoginFailure && {loginApprovals:null})});
    try{
      await pilotSlot(db,'browser-sessions',12);
      if(!s.owner)await pilotSlot(db,'new-device-'+koreaDay(),6);
      const remote=await newAgent(key,loginTask(),env.OPENAI_BROWSER_MODEL);
      if(!remote.id)throw Error('원격 브라우저 세션을 받지 못했습니다.');
      await update({phase:'working',session:remote.id});
    }catch(e){await update({phase:'failed',message:e.message});throw e;}
    return ok({phase:'working'});
  }
  if(!s){if(path==='/status')return ok({phase:'idle'});throw problem('인트라넷에 로그인해 주세요.','AUTH',401);}
  if(path==='/respond'){
    if(!s.session||!['working','job-auth'].includes(s.phase))throw problem('로그인 상태를 다시 확인해 주세요.');
    const {authenticated,approval}=await respond(key,s.session,await payload(),s.loginAccount || s.employee);
    const patch={};
    if(authenticated)patch.authSubmitted=true;
    if(env.logLoginFailure && s.phase==='working'){
      patch.loginApprovals={...s.loginApprovals,[approval.type]:approval};
    }
    if(Object.keys(patch).length)await update(patch);
    return ok({phase:'working'});
  }
  if(path==='/status'){
    if(env.localLogin && s.phase==='credentials' && !env.localLogin.waiting(device))await update({phase:'idle'});
    if(s.phase==='opening'&&Date.now()-s.started>90000)await update({phase:'failed',message:'세션 생성 응답을 확인하지 못했습니다.'});
    if(s.phase==='job-auth'){
      const info=await agentCall(key,'/'+encodeURIComponent(s.session));
      if(info.required_actions?.length)return ok({phase:'action',action:safeAction(info.required_actions[0])});
      const job=await one(db,s.owner,'job','current');
      if(job?.device===device&&job.status==='reauth')await put(db,s.owner,'job','current',{...job,status:job.mayHaveSaved?'uncertain':'failed',error:{message:'재인증 후 등록 상태를 다시 확인해 주세요.'}});
      await update({phase:'stale'});
    }
    if(s.phase==='working'){
      const trace=env.logLoginFailure ? {session_id:s.session,turn_id:null,computer_use_calls:[]} : undefined;
      try{
        const result=await inspectAgent(key,s.session,s.previous,trace);
        if(result.phase==='action')return ok(result);
        if(result.phase==='finished'){
          const r=result.report;
          if(!s.authSubmitted||r.origin!==intranetOrigin||r.screen!=='비용청구'||!/^[-A-Za-z0-9_]{1,40}$/.test(r.employee)||typeof r.claimant!=='string'||!r.claimant.trim()||r.claimant.length>60)throw Error('직원 정보와 비용청구 화면을 확인하지 못했습니다.');
          const owner=await hash('pionnet:'+r.employee);
          if(r.employee!==(s.loginAccount || s.employee))throw problem('입력한 아이디와 인증된 회사 계정이 다릅니다.','ACCOUNT_CHANGED');
          if(s.owner&&s.owner!==owner)throw Error('처음 로그인한 직원 계정으로 다시 연결해 주세요.');
          await discardDraft(db,s,device);
          await update({phase:'ready',owner,draftId:crypto.randomUUID(),employee:r.employee,claimant:r.claimant,previous:result.turn,usage:result.usage,checked:Date.now()});
          return ok({phase:'ready',loginSucceeded:true,checked:s.checked,usage:s.usage?{input_tokens:s.usage.input_tokens,output_tokens:s.usage.output_tokens}:undefined});
        }
      }catch(e){
        if(e.code==='BUSY')throw e;
        if(trace){
          const approvals=Object.values(s.loginApprovals || {}).filter(a=>!trace.turn_id || !a.turn_id || a.turn_id===trace.turn_id);
          env.logLoginFailure({...trace,utc:new Date().toISOString(),approval_requests:approvals});
        }
        if(e.upstreamStatus>=500||e.name==='TimeoutError')throw e;
        await update({phase:'failed',failureCode:e.code,message:e.message,usage:e.usage||null});
        if(s.session)await agentCall(key,'/'+encodeURIComponent(s.session),'DELETE').catch(()=>{});
      }
    }
    return ok({phase:s.phase,code:s.phase==='failed'?s.failureCode:undefined,message:['failed','authenticated','main_reached'].includes(s.phase)?s.message:undefined,checked:s.checked,usage:s.usage?{input_tokens:s.usage.input_tokens,output_tokens:s.usage.output_tokens}:undefined});
  }
  if(s.phase==='stale' || (s.phase==='ready' && (Date.now()-s.checked>600000 || (env.httpClaims && !s.companySession))))throw problem('같은 회사 아이디로 로그인을 다시 확인해 주세요.','SESSION_STALE',401);
  if(s.phase!=='ready')throw problem('인트라넷에 로그인해 주세요.','AUTH',401);
  if(req.headers.get('x-web-owner')&&req.headers.get('x-web-owner')!==s.owner)throw problem('직원 세션이 변경되었습니다.','AUTH',401);
  const permission={admin:isAdministrator(await registration(employees,s.employee),req,env)};
  if(path==='/employees')return manageEmployees(employees,permission.admin,await payload());
  return await employeeRoute({path,req,env,db,key,s,device,update,payload,permission,secret});
}
export async function webGateway(req,env){
  try{return await webRoute(req,env);}
  catch(e){return ok({code:e.code||'WEB',message:e.upstreamStatus||e.code?e.message:e.name==='TimeoutError'?'원격 연결 시간이 초과됐습니다.':e instanceof SyntaxError?'응답 형식을 확인할 수 없습니다.':e.message?.startsWith('D1_')?'웹 데이터베이스를 확인해 주세요.':e.message||'연결 상태를 확인해 주세요.'},e.status||503);}
}

const allRecords=async(db,owner,kind)=>(await db.prepare('SELECT data FROM web_receipt_state WHERE owner=? AND kind=?').bind(owner,kind).all()).results.map(r=>JSON.parse(r.data));
const uuid=value=>typeof value==='string'&&/^[0-9a-f-]{36}$/.test(value);
async function employeeRoute({path,req,env,db,key,s,device,update,payload,permission,secret}){
  const owner=s.owner;
  const profile=await one(db,owner,'profile','card')||{epoch:0};
  const member=teamMemberFor(env.RECEIPT_TEAM_MEMBERS_JSON,s.employee);
  const card=member?.card ? {owner,...member.card} : null;
  const user={owner,draftId:s.draftId,card,member:member && {name:member.name},epoch:profile.epoch,connected:true,remoteBrowserReady:Boolean(s.session && s.claimant),admin:permission.admin};
  const recovery=env.localLogin && env.httpClaims && env.employeeDB ? localRecovery(env.employeeDB,secret,owner,device) : null;
  let job=await one(db,owner,'job','current');
  if(recovery && !job && (path==='/session' || path.startsWith('/jobs'))){
    const pending=await recovery.read();
    if(pending?.otherDevice){
      if(path!=='/session')throw problem('이전 기기에서 청구 저장 결과를 먼저 확인해 주세요.');
    }else if(pending)job=await put(db,owner,'job','current',pending);
  }
  if(recovery && job?.status==='done' && (path==='/session' || path==='/jobs'))await recovery.forget(job.id);
  const unfinished=job&&!['done','cancelled'].includes(job.status);
  if(path==='/session'){
    const [resetOwner,resetId]=(env.RECEIPT_CONFIRMED_TEST_RESET||'').split('/');
    const clearedTests=owner===resetOwner?await allRecords(db,owner,'test-reset'):[];
    return ok({user,receiptBook:!!env.vault,jobs:job&&!job.historyReset&&job.device===device?[publicJob(job)]:[],
      ...(clearedTests.length && {clearedTests,clearedTest:clearedTests.find(t=>t.id===resetId)})});
  }
  if(env.vault && path.startsWith('/receipts/')){
    const action=path.slice('/receipts/'.length)
    if(req.headers.get('x-web-draft')!==s.draftId||req.headers.get('x-web-owner')!==owner)
      throw problem('로그인을 다시 확인해 주세요.','SESSION_STALE',401)
    if(!['list','image','activity'].includes(action)&&(unfinished||await recovery?.read()))
      throw problem('이전 등록 작업의 저장 결과를 먼저 확인해 주세요.')
    const authorize=async()=>{
      const current=await one(db,device,'session',pin)
      if(!current||current.phase!=='ready'||current.owner!==owner||current.draftId!==s.draftId||
        !current.companySession||Date.now()-current.checked>600000)
        throw problem('로그인을 다시 확인해 주세요.','SESSION_STALE',401)
      return current
    }
    // Called under the receipt book lock so a rotated cookie cannot race a claim.
    const refreshCompany=async current=>{
      const state=await openSession(secret,s.employee,current.companySession)
      if(!env.localLogin?.verify)return
      const companyChecked=current.companyChecked??current.checked
      if(Date.now()-companyChecked<120000){
        // Recent verified session. Count the action for idle expiry, without moving the next check.
        if(Date.now()>current.checked)await put(db,device,'session',pin,{...current,checked:Date.now(),companyChecked})
        return
      }
      let authenticated
      try{authenticated=await env.localLogin.verify(state)}
      catch{throw problem('회사 연결을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.','SESSION_NETWORK',503)}
      if(!authenticated)throw problem('인트라넷에 다시 로그인해 주세요.','SESSION_STALE',401)
      const latest=await authorize()
      const now=Date.now()
      await put(db,device,'session',pin,{...latest,checked:now,companyChecked:now,companySession:await sealSession(secret,s.employee,state)})
    }
    try{
      if(!member?.card)throw problem('관리자에게 법인카드 배정을 요청해 주세요.')
      const bookOwner=await hash('receipt-book:'+member.employeeId+':'+owner)
      return await handleBook({req,action,owner:bookOwner,employeeId:member.employeeId,card,name:member.name,session:s.draftId,authorize,
        vault:env.vault,sheetLog:env.sheetLog,payload,ok,hash,refreshCompany,
        recognize:async image=>{
          if(!key)throw problem('영수증 판독 설정을 확인해 주세요.')
          await pilotSlot(db,'ocr-images',100)
          return recognizeOpenAI(image,key,env.OPENAI_OCR_MODEL,env.ocrFetch)
        },
        connect:async month=>{
          const current=await authorize()
          const state=await openSession(secret,s.employee,current.companySession)
          const request=budgetClient(state,async value=>{
            const latest=await authorize()
            await put(db,device,'session',pin,{...latest,companySession:await sealSession(secret,s.employee,value)})
          },env.companyFetch)
          return {request,budget:await budgetEntry(env)({month},request)}
        }})
    }catch(e){
      if(e.code==='SESSION_STALE'){
        const current=await one(db,device,'session',pin)
        if(current?.draftId===s.draftId)await put(db,device,'session',pin,{...current,phase:'stale',companySession:null})
      }
      if(e.errno!=null||e.code==='ERR_OSSL_BAD_DECRYPT')throw problem('영수증 저장소를 확인해 주세요.','STORAGE',503)
      throw e
    }
  }
  if(env.vault&&['/jobs','/plans','/recognitions'].includes(path))throw problem('페이지를 새로고침해 주세요.')
  if(path==='/history'){
    const records=await allRecords(db,owner,'registered');
    const rows=records.filter(r=>!r.hiddenFromHistory).map(({hash,category,date,testDate,merchant,business,total})=>({id:hash,category,date,...(testDate && {testDate}),merchant,business,total}));
    rows.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
    return ok({rows});
  }
  if(path==='/connection'){
    if(env.httpClaims)return ok({phase:'ready'});
    if(!s.session && (env.httpLogin || env.localLogin)){await update({phase:'stale',checked:0});return ok({phase:'stale'});}
    if(unfinished)throw problem('등록 결과를 먼저 확인해 주세요.');
    await update({phase:'working',started:Date.now(),...(env.logLoginFailure && {loginApprovals:null})});
    try{await pilotSlot(db,'browser-turns',60);await sendTask(key,s.session,loginTask());}
    catch(e){await update({phase:'failed',message:e.message});throw e;}
    return ok({phase:'working'});
  }
  if(Date.now()-s.checked>600000&&!unfinished)throw problem('인트라넷 연결을 다시 확인해 주세요.','AUTH',401);
  // Submitted jobs can still be reconciled after a card assignment changes.
  if(!member && !path.startsWith('/jobs/'))throw problem('팀원 설정을 관리자에게 확인해 주세요.','TEAM_MEMBER');
  if(env.httpClaims && path.startsWith('/browser/'))throw problem('비용청구 등록은 HTTP로 처리합니다. 화면을 새로고침해 주세요.','HTTP_CLAIMS',410);
  if(['/browser/connect','/browser/status','/browser/respond','/browser/cancel'].includes(path))
    return ok(await browserLink({path,s,key,model:env.OPENAI_BROWSER_MODEL,update,payload,reserve:()=>pilotSlot(db,'browser-sessions',12)}));
  if(path==='/recognitions'){
    const headers=new Headers(req.headers);
    headers.set('x-receipt-format','list');headers.set('x-web-usage','tokens');
    if(!['image/jpeg','image/png'].includes(headers.get('content-type'))||Number(headers.get('content-length'))>4194304)throw problem('4MB 이하의 JPEG 또는 PNG를 선택해 주세요.');
    const reader=req.body?.getReader();if(!reader)throw problem('사진을 선택해 주세요.');
    const chunks=[];let size=0;
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4194304){await reader.cancel();throw problem('4MB 이하의 사진을 선택해 주세요.');}chunks.push(value);}
    const image=new Blob(chunks,{type:headers.get('content-type')});
    const id=await hash(await image.arrayBuffer());
    const batch=new URL(req.url).searchParams.get('batch');
    if(batch!==null && !uuid(batch))throw problem('사진 묶음을 다시 확인해 주세요.');
    const ocrKind=`ocr-${user.epoch}-${device}-${batch || s.draftId}`;
    const cached=await one(db,owner,ocrKind,id);
    if(cached?.draftId===s.draftId && cached.status==='done' && !cached.rows.some(r=>isCardLabel(r.merchant)||r.merchant==null))return ok({receipts:cached.rows,source:id,usage:cached.usage,cached:true});
    if(cached?.draftId===s.draftId && cached.status==='running'&&Date.now()-cached.started<90000)throw problem('같은 사진을 판독 중입니다. 잠시 후 다시 시도해 주세요.');
    const entry=await put(db,owner,ocrKind,id,{draftId:s.draftId,status:'running',started:Date.now()},cached?.rev);
    try{
      await pilotSlot(db,'ocr-images',100);
      const result=await recognizeOpenAI(image,key,env.OPENAI_OCR_MODEL);
      const data=await result.json();
      if(!result.ok){
        console.error('[receipt OCR]',data.code,result.status);
        throw problem(data.message,data.code,result.status);
      }
      const rows=data.receipts.map((r,i)=>({...r,source:id,index:i}));
      await put(db,owner,ocrKind,id,{draftId:s.draftId,status:'done',rows,usage:data.usage},entry.rev);
      return ok({receipts:rows,source:id,usage:data.usage,cached:false});
    }catch(e){await put(db,owner,ocrKind,id,{draftId:s.draftId,status:'failed'},entry.rev);throw e;}
  }
  if(path==='/plans'){
    const body=await payload();
    if(!uuid(body.batchId)||body.epoch!==user.epoch||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>300)throw problem('사진 목록을 다시 확인해 주세요.');
    if(!card)throw problem('배정된 법인카드가 없습니다.','NO_CORPORATE_CARD');
    const results=[],seen=new Set(),cache=new Map();
    for(const input of body.rows){
      if(typeof input.id!=='string'||!/^[a-f0-9-]{36,42}$/.test(input.id)||seen.has(input.id)||!Object.hasOwn(categories,input.category)||!/^([a-f0-9]{64})$/.test(input.source)||!Number.isInteger(input.index))throw problem('판독 결과가 변경되었습니다. 다시 업로드해 주세요.');
      seen.add(input.id);
      if(!cache.has(input.source))cache.set(input.source,await one(db,owner,`ocr-${user.epoch}-${device}-${body.batchId}`,input.source) || await one(db,owner,`ocr-${user.epoch}-${device}-${s.draftId}`,input.source));
      const cached=cache.get(input.source);
      const rows = cached?.draftId===s.draftId ? cached.rows : null;
      const row = Array.isArray(rows) && !rows.length && input.index===0 ? {manualReview:true} : rows?.[input.index];
      if(!row)throw problem('직원의 판독 원본을 찾을 수 없습니다.');
      const receipt={...normalize(row),id:input.id,category:input.category,hash:input.source+'-'+input.index,owner,last:card?.last ?? ''};
      const check=classify(receipt,user.card,results);
      results.push({...receipt,...check});
    }
    const plan={id:crypto.randomUUID(),batchId:body.batchId,device,draftId:s.draftId,epoch:user.epoch,card:user.card,results};
    await put(db,owner,'plan',plan.id,plan);
    return ok({id:plan.id,results});
  }
  function requireClaimSession(){
    if(env.httpClaims){
      if(!s.companySession)throw problem('같은 회사 아이디로 다시 로그인해 주세요.','SESSION_STALE',401);
      return;
    }
    if(!(s.session && s.claimant))throw problem('비용청구 등록을 위해 같은 직원으로 원격 브라우저를 연결해 주세요.','HTTP_CLAIMS_UNAVAILABLE');
  }
  if(path==='/jobs'){
    requireClaimSession();
    const {planId}=await payload();
    if(job?.id===planId&&job.device===device)return ok(publicJob(job));
    if(unfinished)throw problem('이전 등록 작업의 결과를 먼저 확인해 주세요.');
    const p=await one(db,owner,'plan',String(planId));
    if(!p||p.device!==device||p.draftId!==s.draftId||p.epoch!==user.epoch||!sameCard(p.card,card))throw problem('설정이 변경되었습니다. 사진을 다시 업로드해 주세요.');
    const rows=p.results.filter(r=>r.status==='eligible');
    if(!rows.length)throw problem('등록 대상이 없습니다.');
    if(rows.some(r=>!r.merchant?.trim() || isCardLabel(r.merchant)))throw problem('가맹점 상호를 확인할 수 없습니다. 사진을 다시 판독해 주세요.');
    const month=rows[0].date.slice(0,7);
    if(!card||rows.some(r=>period(r.date)!=='eligible'||r.first!==card.first||r.printedLast&&r.printedLast!==card.last)||new Set(rows.map(r=>r.date.slice(0,7))).size!==1)
      throw problem('카드 또는 등록 기간을 확인해 주세요.')
    const next=await put(db,owner,'job','current',{id:p.id,device,draftId:s.draftId,batchId:p.batchId,epoch:p.epoch,month,
      ...(env.sheetLog && {logName:member.name}),card:p.card,rows,status:'running',stage:'begin',...(env.httpClaims?{transport:'http'}:{previous:s.previous})},job?.rev);
    return ok(publicJob(next));
  }
  const match=path.match(/^\/jobs\/([0-9a-f-]{36})(?:\/(notice|retry|cancel-unsent))?$/);
  if(!match)throw problem('요청한 경로를 찾지 못했습니다.','NOT_FOUND',404);
  if(job?.id!==match[1]||job.historyReset||job.device!==device)throw problem('이 기기의 등록 작업을 찾지 못했습니다.','JOB',404);
  const change=(changes)=>put(db,owner,'job','current',{...job,...changes});
  if(match[2]==='notice'){
    if(job.status!=='done'||job.notified)return ok({show:false});
    await change({notified:true});return ok({show:true});
  }
  if(match[2]==='cancel-unsent'){
    if(job.status==='done')return ok({cancelled:false});
    if(job.mayHaveSaved||job.status==='running')throw problem('진행 중인 청구의 결과를 먼저 확인해 주세요.');
    await change({status:'cancelled'});await unlockMonth(db,job);return ok({cancelled:true});
  }
  if(match[2]==='retry'){
    if(job.status==='done'||job.status==='running')return ok(publicJob(job));
    if(job.status==='cancelled')throw problem('이미 종료된 작업입니다.');
    requireClaimSession();
    // An uncertain save can only be followed by an independent read.
    return ok(publicJob(await change({status:'running',error:null,stage:job.mayHaveSaved?'recheck':'begin',previous:s.previous})));
  }
  if(job.status!=='running')return ok(publicJob(job));
  if(!job.mayHaveSaved && (!member || (!job.personalTest && (!card || !sameCard(job.card,card))))){
    const failed=await change({status:'failed',error:{message:'팀원 또는 법인카드 설정이 변경되었습니다. 영수증을 다시 검토해 주세요.'}});
    await unlockMonth(db,job);
    return ok(publicJob(failed));
  }
  requireClaimSession();
  if(env.httpClaims){
    const checkAccess=async()=>{
      const session=await one(db,device,'session',pin);
      if(session?.phase!=='ready' || session.owner!==owner || session.draftId!==job.draftId || Date.now()-session.checked>600000 ||
        (job.savePreviousMonthTest && !isAdministrator(await registration(env.employeeDB || db,s.employee),req,env)))
        throw problem('직원 인증을 다시 확인해 주세요.','SESSION_STALE',401);
      const currentProfile=await one(db,owner,'profile','card');
      if((currentProfile?.epoch ?? 0)!==job.epoch || !member || (!job.personalTest && (!card || !sameCard(card,job.card))))
        throw problem('법인카드 설정이 변경되었습니다. 영수증을 다시 검토해 주세요.');
    };
    try{
      const state=await openSession(secret,s.employee,s.companySession);
      const request=budgetClient(state,async current=>update({companySession:await sealSession(secret,s.employee,current)}),env.companyFetch);
      const onVerified=env.sheetLog && job.logName ? verified=>env.sheetLog.enqueue(verified,verified.logName,categories) : null;
      const result=await advanceHttpClaim({db,s,job,request,entry:budgetEntry(env,permission.admin),checkAccess,recovery,onVerified});
      if(result.status==='done')await recovery?.forget(result.id);
      return ok(publicJob(result));
    }
    catch(e){if(e.code==='SESSION_STALE'){await update({phase:'stale',companySession:null});await discardDraft(db,s,device);}throw e;}
  }
  return ok(publicJob(await advanceClaim({db,key,s,job,update,httpSession:Boolean(env.httpLogin || env.localLogin)})));
}
function publicJob(j){return {id:j.id,batchId:j.batchId,epoch:j.epoch,status:j.status,mayHaveSaved:Boolean(j.mayHaveSaved),error:j.error||null,
  ...(j.personalTest && {budgetMonth:j.month,testResult:j.testResult,nextPlanId:j.nextPlanId,savePreviousMonthTest:Boolean(j.savePreviousMonthTest)}),receiptIds:j.receiptIds ?? j.rows.map(r=>r.id)};}
export const unlockMonth=(db,j)=>db.prepare('DELETE FROM claim_lock WHERE month=? AND job=?').bind(j.month,j.id).run();
