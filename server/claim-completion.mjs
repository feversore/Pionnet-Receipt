// Keep the operation ID so a repeated request observes the same verified result.
export async function finishClaim(db,owner,job,testResult){
  const done={id:job.id,device:job.device,batchId:job.batchId,epoch:job.epoch,status:'done',receiptIds:job.rows.map(r=>r.id)}
  if(job.personalTest)Object.assign(done,{personalTest:true,month:job.month,savePreviousMonthTest:Boolean(job.savePreviousMonthTest)})
  if(testResult)Object.assign(done,{testResult,nextPlanId:crypto.randomUUID()})
  const json=db.postgres?'data::jsonb':'data'
  const guard=`EXISTS (SELECT 1 FROM web_receipt_state WHERE owner=? AND kind='job' AND id='current' AND revision=? AND ${json} ->> 'id'=?)`
  const params=[owner,job.rev,job.id]
  const steps=[]
  if(testResult){
    // A read-only check leaves the draft available for the employee's next action.
    const nextPlan=db.postgres?"jsonb_set(data::jsonb,'{id}',to_jsonb(?::text))::text":"json_set(data,'$.id',?)"
    steps.push(db.prepare(`INSERT INTO web_receipt_state(owner,kind,id,revision,data)
      SELECT owner,kind,?,1,${nextPlan} FROM web_receipt_state WHERE owner=? AND kind='plan' AND id=? AND ${guard}`)
      .bind(done.nextPlanId,done.nextPlanId,owner,job.id,...params))
    steps.push(db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND kind='plan' AND id=? AND ${guard}`).bind(owner,job.id,...params))
  }else{
    steps.push(db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND kind='plan' AND
      (id=? OR (${json} ->> 'device'=? AND ${json} ->> 'batchId'=?)) AND ${guard}`)
      .bind(owner,job.id,job.device,job.batchId??null,...params))
    steps.push(db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND kind=? AND ${guard}`)
      .bind(owner,`ocr-${job.epoch}-${job.device}-${job.batchId}`,...params))
  }
  steps.push(db.prepare(`DELETE FROM claim_lock WHERE month=? AND job=? AND ${guard}`).bind(job.month,job.id,...params))
  steps.push(db.prepare(`UPDATE web_receipt_state SET revision=revision+1,data=? WHERE owner=? AND kind='job' AND id='current' AND revision=? AND ${json} ->> 'id'=?`)
    .bind(JSON.stringify(done),...params))
  const result=await db.batch(steps)
  if(!result[result.length-1].meta.changes)throw Object.assign(Error('다른 요청에서 등록 상태를 갱신했습니다.'),{code:'BUSY',status:409})
  return done
}
