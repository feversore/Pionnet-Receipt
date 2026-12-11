import assert from 'node:assert/strict'
import {get} from 'node:http'
import {createReceiptServer} from '../server/cloudtype.mjs'
import {receiptDatabase} from '../server/postgres.mjs'
import {status,historyEvent,failedAttempts} from '../scripts/cloudtype-monitor.mjs'

const ok={code:'200',ok:true}, unavailable={code:'503',ok:false}
assert.equal(status(ok,ok),'healthy')
assert.equal(status(ok,unavailable),'database')
assert.equal(status(ok,{code:'404',ok:false}),'readiness')
assert.equal(status({code:'000',ok:false},unavailable),'candidate')
assert.equal(status({code:'200',ok:false},unavailable),'unknown')
assert.equal(status(unavailable,ok),'unknown')
const step=(name,conclusion)=>({name,conclusion})
assert.equal(historyEvent([step('Redeploy receipt app','skipped')]),'ignore')
assert.equal(historyEvent([step('Redeploy receipt app','success'),step('Verify recovery','failure')]),'attempt')
assert.equal(historyEvent([step('Redeploy receipt app','success'),step('Verify recovery','success')]),'healthy')
assert.equal(historyEvent([step('Recovery locked','failure')]),'locked')
assert.equal(historyEvent([step('Healthy','success')]),'healthy')
function history(entries){
  return async path=>{
    if(path.includes('workflow'))return {workflow_runs:entries.map((_,id)=>({id,run_attempt:1}))}
    const id=Number(path.match(/runs\/(\d+)/)[1])
    return {jobs:[{name:'monitor',steps:entries[id]}]}
  }
}
const failed=[step('Redeploy receipt app','failure')], healthy=[step('Healthy','success')]
assert.equal(await failedAttempts(false,history([failed,[],failed,healthy])),2)
assert.equal(await failedAttempts(false,history([failed,healthy,failed])),1)
assert.equal(await failedAttempts(true,history([])),0)
await assert.rejects(failedAttempts(false,history([])))

let requests=0, available=true
const DB=receiptDatabase({query:async query=>{
  requests++
  assert.equal(query.text,'SELECT 1')
  assert.ok(query.query_timeout>0)
  if(!available)throw Error('fixture database details')
}})
const server=createReceiptServer({DB})
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
function read(path){
  return new Promise((resolve,reject)=>{
    get({hostname:'127.0.0.1',port:server.address().port,path},res=>{
      let body=''
      res.setEncoding('utf8').on('data',chunk=>{body+=chunk})
      res.on('end',()=>resolve([res.statusCode,body,res.headers['cache-control']]))
    }).on('error',reject)
  })
}
try {
  assert.deepEqual(await read('/healthz'),[200,'ok','no-store'])
  assert.equal(requests,0)
  assert.deepEqual(await read('/readyz'),[200,'ok','no-store'])
  available=false
  assert.deepEqual(await read('/readyz'),[503,'unavailable','no-store'])
  available=true
  assert.deepEqual(await read('/readyz'),[200,'ok','no-store'])
  assert.equal(requests,3)
} finally {await new Promise(resolve=>server.close(resolve))}
console.log('통과 · Cloudtype 앱 및 모의 DB 상태 점검, 복구 결과 판정')
