import {execFile} from 'node:child_process'
import {appendFile} from 'node:fs/promises'
import {promisify} from 'node:util'
import {pathToFileURL} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'

const exec=promisify(execFile)
const candidates=['000','404','502','503']
const failureLimit=2

async function probeUrl(url){
  // Keep curl's exit status even when a response header arrived before a timeout.
  const args=['--silent','--show-error','--connect-timeout','5','--max-time','20',
    '--max-filesize','65536','--write-out','\n%{http_code}',url.href]
  let result, exit=0
  try {result=await exec('curl',args)}
  catch(error){
    if(typeof error.code!=='number')throw Error('curl을 실행하지 못했습니다.')
    exit=error.code
    result=error
  }
  const output=result.stdout || ''
  const end=output.lastIndexOf('\n')
  const code=end>=0?output.slice(end+1):''
  return {code,exit,ok:exit===0 && code==='200' && output.slice(0,end)==='ok'}
}

export function status(health,ready){
  if(health.ok && ready.ok)return 'healthy'
  if(health.ok)return ready.code==='503'?'database':'readiness'
  if(!ready.ok && candidates.includes(health.code))return 'candidate'
  return 'unknown'
}

async function probe(){
  const url=new URL(process.env.RECEIPT_URL)
  if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash || url.pathname!=='/')
    throw Error('CLOUDTYPE_APP_URL에 운영 앱의 HTTPS 기본 주소를 지정하세요.')
  const [health,ready]=await Promise.all(['/healthz','/readyz'].map(path=>probeUrl(new URL(path,url))))
  const state=status(health,ready)
  const message=new Date().toISOString()+' healthz='+health.code+' (curl '+health.exit+') readyz='+ready.code+' (curl '+ready.exit+') '+state
  console.log(message)
  await appendFile(process.env.GITHUB_STEP_SUMMARY,message+'\n\n')
  return {state,code:health.code}
}

const output=(key,value)=>appendFile(process.env.GITHUB_OUTPUT,key+'='+value+'\n')

// Called only during an outage. Job-level success alone includes skipped deployments.
export function historyEvent(steps){
  const result=name=>steps.find(step=>step.name===name)?.conclusion
  if(result('Healthy')==='success' || result('Verify recovery')==='success')return 'healthy'
  if(result('Recovery locked')==='failure')return 'locked'
  if(['success','failure','cancelled'].includes(result('Redeploy receipt app')))return 'attempt'
  return 'ignore'
}

async function api(path){
  const {stdout}=await exec('gh',['api',path],{maxBuffer:8*1024*1024})
  return JSON.parse(stdout)
}
export async function failedAttempts(manual,query=api){
  const base='repos/'+process.env.GITHUB_REPOSITORY+'/actions'
  let failures=0
  for(let page=1;page<=10;page++){
    const {workflow_runs:runs}=await query(base+'/workflows/cloudtype-monitor.yml/runs?branch=main&status=completed&per_page=100&page='+page)
    for(const run of runs){
      if(run.conclusion==='skipped' || String(run.id)===process.env.GITHUB_RUN_ID)continue
      for(let attempt=run.run_attempt;attempt>=1;attempt--){
        const {jobs}=await query(base+'/runs/'+run.id+'/attempts/'+attempt+'/jobs')
        const job=jobs.find(job=>job.name==='monitor')
        if(!job?.steps && run.conclusion!=='cancelled')throw Error('복구 작업 이력을 확인할 수 없습니다.')
        const event=historyEvent(job?.steps || [])
        if(event==='healthy')return failures
        if(event==='locked')return failureLimit
        if(event==='attempt' && ++failures>=failureLimit)return failures
      }
    }
    if(runs.length<100){
      if(manual)return failures
      throw Error('정상 점검 이력이 없습니다. 수동 검증을 먼저 진행하세요.')
    }
  }
  throw Error('마지막 정상 점검 시점까지 이력을 확인할 수 없습니다. 대시보드를 확인하세요.')
}

async function main(mode){
  if(mode==='probe'){
    let sample=await probe()
    if(sample.state!=='healthy'){
      await sleep(30000)
      const second=await probe()
      const changed=sample.state!==second.state || sample.code!==second.code
      sample=changed && second.state==='candidate'?{...second,state:'unknown'}:second
    }
    await output('state',sample.state)
    await output('code',sample.code)
    return
  }
  if(mode==='verify'){
    const deadline=Date.now()+8*60*1000
    do {
      if((await probe()).state==='healthy')return
      await sleep(20000)
    } while(Date.now()<deadline)
    throw Error('재배포 후 앱과 DB의 정상 응답을 확인하지 못했습니다.')
  }
  if(mode!=='decide')throw Error('알 수 없는 점검 모드입니다.')
  const {STATE,HTTP_CODE,MANUAL_RECOVERY,VERIFIED_CODES='',GITHUB_EVENT_NAME}=process.env
  if(STATE!=='candidate')throw Error('상태 점검 실패 ('+STATE+'). Cloudtype 앱과 PostgreSQL 상태를 확인하세요.')
  const manual=GITHUB_EVENT_NAME==='workflow_dispatch'
  const codes=VERIFIED_CODES.split(',').map(code=>code.trim())
  if(manual?MANUAL_RECOVERY!=='true':!codes.includes(HTTP_CODE))
    throw Error('중지 후보 '+HTTP_CODE+' 감지. 대시보드 확인이 필요합니다.')
  if(Number(process.env.GITHUB_RUN_ATTEMPT)>1)throw Error('복구는 새 Run workflow에서 실행해 주세요.')
  if(await failedAttempts(manual)>=failureLimit){
    await output('locked','true')
    return
  }
  await output('recover','true')
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  main(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1})
}
