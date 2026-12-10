// The deployment setting identifies the single test that the owner confirmed was
// already in the intranet. Requests cannot supply or change the cleanup target.
export async function resetConfirmedTest(db,target){
  if(!target)return
  const [owner,id,action]=target.split('/')
  if(!/^[a-f0-9]{64}$/.test(owner) || !/^[a-f0-9-]{36}$/.test(id))return
  if(action && action!=='upstream-deleted')return
  const current=await db.prepare("SELECT revision,data FROM web_receipt_state WHERE owner=? AND kind='job' AND id='current' AND json_extract(data,'$.id')=?").bind(owner,id).first()
  if(!current)return
  const job=JSON.parse(current.data)
  if(!job.savePreviousMonthTest || !job.personalTest || !job.mayHaveSaved || !['uncertain','done'].includes(job.status) ||
     !job.rows?.length || !job.rows.every(r=>r.category==='learning' && r.hash && r.id))return
  const guard="EXISTS (SELECT 1 FROM web_receipt_state WHERE owner=? AND kind='job' AND id='current' AND revision=? AND json_extract(data,'$.id')=?)"
  const bindGuard=[owner,current.revision,id]
  const cleanup={id,batchId:job.batchId,epoch:job.epoch,receiptIds:job.rows.map(r=>r.id)}
  const cancelled={id,device:job.device,batchId:job.batchId,epoch:job.epoch,status:'cancelled',historyReset:true,rows:[]}
  const hashes=JSON.stringify(job.rows.map(r=>r.hash))
  await db.batch([
    action==='upstream-deleted'
      ? db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND kind='registered' AND json_extract(data,'$.category')='learning'
          AND id IN (SELECT value FROM json_each(?)) AND ${guard}`).bind(owner,hashes,...bindGuard)
      : db.prepare(`INSERT INTO web_receipt_state(owner,kind,id,revision,data)
      SELECT ?,'registered',value,1,json_object('hash',value,'category','learning','hiddenFromHistory',1) FROM json_each(?) WHERE ${guard}
      ON CONFLICT(owner,kind,id) DO UPDATE SET revision=revision+1,data=json_set(data,'$.hiddenFromHistory',1)
      WHERE json_extract(data,'$.category')='learning'`).bind(owner,hashes,...bindGuard),
    ...(action==='upstream-deleted'?[db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND kind=? AND json_extract(data,'$.status')='done'
      AND json_array_length(data,'$.rows')>0 AND NOT EXISTS (SELECT 1 FROM json_each(data,'$.rows') AS slip
        WHERE web_receipt_state.id || '-' || slip.key NOT IN (SELECT value FROM json_each(?))) AND ${guard}`)
      .bind(owner,'ocr-'+job.epoch,hashes,...bindGuard)]:[]),
    db.prepare(`INSERT OR IGNORE INTO web_receipt_state(owner,kind,id,revision,data) SELECT ?,'test-reset',?,1,? WHERE ${guard}`)
      .bind(owner,id,JSON.stringify(cleanup),...bindGuard),
    db.prepare(`DELETE FROM web_receipt_state WHERE owner=? AND kind='plan' AND id=? AND ${guard}`).bind(owner,id,...bindGuard),
    db.prepare(`DELETE FROM claim_lock WHERE month=? AND job=? AND ${guard}`).bind(job.month,id,...bindGuard),
    db.prepare("UPDATE web_receipt_state SET revision=revision+1,data=? WHERE owner=? AND kind='job' AND id='current' AND revision=? AND json_extract(data,'$.id')=?")
      .bind(JSON.stringify(cancelled),...bindGuard)
  ])
}
