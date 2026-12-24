import {duplicate, normalize, validDate} from './rules.mjs';

function sameSlip(row,other){
  if(row.source && row.source===other.source && row.index===other.index)return true;
  if(row.manualReview || other.manualReview || !/^\d{4}$/.test(row.first) || !/^\d{10}$/.test(row.business) ||
    !validDate(row.date) || !(row.total>0))return false;
  if(row.cancelled!==other.cancelled || (row.category==='learning')!==(other.category==='learning'))return false;
  return duplicate(row,other)==='same';
}
const slips=photo=>(photo.receipts || []).map(row=>({...normalize(row),hash:'',source:row.source,index:row.index}));
const name='pionnet-receipts-photos-v1';
const fresh=(owner,epoch=0)=>({owner,epoch,batchId:crypto.randomUUID(),revision:0,photos:[],plan:null,job:null,lastCategory:'lunch'});
export class Local {
  constructor(dbName=name,{keepUnreadable=false}={}){this.name=dbName;this.keepUnreadable=keepUnreadable;this.channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel(dbName):null;}
  async db(){if(this.database)return this.database;this.database=await new Promise((resolve,reject)=>{const r=indexedDB.open(this.name,1);r.onupgradeneeded=()=>r.result.createObjectStore('batches',{keyPath:'owner'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});return this.database;}
  checkSession(batch){
    if(this.draftId && batch?.draftId!==this.draftId)
      throw Object.assign(Error('로그인 세션이 변경되었습니다.'),{code:'SESSION_STALE'});
  }
  async read(owner){
    const db=await this.db();
    const batch=await new Promise((resolve,reject)=>{
      const r=db.transaction('batches').objectStore('batches').get(owner);
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    });
    this.checkSession(batch);
    return batch||fresh(owner);
  }
  async change(owner,fn,entering=false){
    const db=await this.db();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('batches','readwrite'),store=tx.objectStore('batches'),request=store.get(owner);
      let result,error;
      request.onsuccess=()=>{
        try{
          if(!entering)this.checkSession(request.result);
          result=fn(request.result||fresh(owner),store);
          if(this.draftId)result.draftId=this.draftId;
          store.put(result);
        }catch(e){error=e;tx.abort();}
      };
      tx.oncomplete=()=>{this.channel?.postMessage({owner});resolve(result);};
      tx.onabort=()=>reject(error||tx.error);tx.onerror=()=>reject(tx.error);
    });
  }
  begin({owner,epoch,draftId}){
    if(!draftId)throw Error('로그인 정보를 다시 확인해 주세요.');
    this.draftId=draftId;
    return this.change(owner,(batch,store)=>{
      if(batch.draftId===draftId && batch.epoch===epoch)return batch;
      // All tabs at this origin share one login cookie. Drop legacy drafts too.
      store.clear();
      return fresh(owner,epoch);
    },true);
  }
  async discard(user){
    const db=await this.db();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('batches','readwrite'),store=tx.objectStore('batches');
      if(!user)store.clear();
      else {
        const r=store.get(user.owner);
        r.onsuccess=()=>{if(r.result?.draftId===user.draftId)store.delete(user.owner);};
      }
      tx.oncomplete=()=>{this.channel?.postMessage({ended:true,draftId:user?.draftId});resolve();};
      tx.onabort=()=>reject(tx.error);
    });
  }
  sync(owner,epoch){
    return this.change(owner,s=>{
      if(s.epoch!==epoch)return fresh(owner,epoch);
      if(!s.job&&s.plan&&s.photos.some(p=>p.result&&p.recognitionProvider!=='openai')){
        s.plan=null;
        s.revision++;
      }
      return s;
    });
  }
  async add(owner,epoch,photos,category,newSelection=false,snapshot,backfilled=new Map(),replaceConfirmed=false){
    let duplicateCount=0;
    const batch=await this.change(owner,s=>{
      if(s.epoch!==epoch||s.job || (snapshot && (s.batchId!==snapshot.batchId || s.revision!==snapshot.revision)))throw Error('사진 목록의 현재 상태를 다시 확인해 주세요.');
      for(const draft of s.photos){
        if(backfilled.has(draft.id))Object.assign(draft,{receipts:backfilled.get(draft.id),recognitionProvider:'openai'});
      }
      const current=s.photos.filter(p=>p.category===category);
      if(current.length!==s.photos.length && (!replaceConfirmed || !snapshot))
        throw Error('다른 계정항목의 영수증이 있습니다. 목록 변경을 먼저 확인해 주세요.');
      const hashes=new Set(current.map(p=>p.hash));
      const known=current.flatMap(slips);
      let added=false;
      for(const p of photos){
        const rows=slips(p);
        if(hashes.has(p.hash) || (rows.length && rows.every(row=>known.some(other=>sameSlip(row,other))))){
          duplicateCount++;hashes.add(p.hash);continue;
        }
        current.push({...p,category});hashes.add(p.hash);known.push(...rows);added=true;
      }
      if(!added)return s;
      s.photos=current;
      if(newSelection)for(const draft of s.photos)draft.parked=false;
      s.lastCategory=category;s.revision++;s.plan=null;return s;
    });
    return {batch,duplicateCount};
  }
  resume(owner,category){
    return this.change(owner,s=>{
      if(s.job)throw Error('현재 등록 결과를 먼저 확인해 주세요.');
      for(const p of s.photos)p.parked=p.category!==category;
      s.revision++;s.plan=null;s.lastCategory=category;return s;
    });
  }
  remove(owner,id){
    return this.change(owner,s=>{
      if(s.job)throw Error('진행 중인 등록 결과를 먼저 확인해 주세요.');
      if(!s.photos.some(p=>p.id===id))return s;
      s.photos=s.photos.filter(p=>p.id!==id);
      if(s.plan){
        // A single receipt uses the photo ID. Siblings from one photo use ID-1, ID-2, ...
        const results=s.plan.results.filter(row=>row.id!==id && !row.id.startsWith(id+'-'));
        if(results.length!==s.plan.results.length)
          s.plan=results.length?{...s.plan,results,needsRefresh:true}:null;
      }
      s.revision++;return s;
    });
  }
  replacePlan(owner,snapshot,plan){
    return this.change(owner,s=>{
      if(s.batchId!==snapshot.batchId || s.epoch!==snapshot.epoch || s.revision!==snapshot.revision || s.job || s.plan?.id!==snapshot.plan?.id)
        throw Error('목록이 변경되었습니다. 등록할 영수증을 다시 확인해 주세요.');
      s.plan=plan;s.revision++;return s;
    });
  }
  analysis(owner,snapshot,byPhoto,plan,provider){
    return this.change(owner,s=>{
      if(s.epoch!==snapshot.epoch||s.revision!==snapshot.revision||s.batchId!==snapshot.batchId)throw Error('사진 목록이 변경되었습니다. 다시 업로드해 주세요.');
      const results=new Map(plan.results.map(r=>[r.id,r]));
      s.photos=s.photos.flatMap(photo=>{
        if(photo.parked)return [photo];
        const receipts=byPhoto.get(photo.id).filter(r=>results.get(r.id).status!=='unreadable');
        return receipts.length?[{...photo,result:null,receipts,recognitionProvider:provider,refreshRecognition:false}]:this.keepUnreadable?[{...photo,result:null,receipts:null,recognitionProvider:null}]:[];
      });
      s.plan=plan;
      s.revision++;
      return s;
    });
  }
  job(owner,job){return this.change(owner,s=>{if(!job||(job.epoch===s.epoch&&job.batchId===s.batchId))s.job=job;return s;});}
  complete(owner,job){
    return this.change(owner,s=>{
      if(job.batchId!==s.batchId || job.epoch!==s.epoch || (s.job && s.job.id!==job.id))return s;
      s.job=null;
      if(job.testResult){
        if(s.plan?.id===job.id && job.nextPlanId)s.plan={...s.plan,id:job.nextPlanId};
        return s;
      }
      s.photos=[];
      s.plan=null;s.batchId=crypto.randomUUID();s.revision++;
      return s;
    });
  }
  reset(owner,epoch){return this.change(owner,()=>fresh(owner,epoch));}
}
export async function photo(file){if(file.size>25*1024*1024)throw Error('25MB 이하의 영수증 이미지를 선택해 주세요.');const bytes=await file.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');return {id:crypto.randomUUID(),hash,blob:file,created:new Date().toISOString()};}
