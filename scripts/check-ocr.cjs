// Explicit live OCR smoke test. Only send the selected synthetic/test image.
const fs=require('node:fs/promises')
const path=require('node:path')
const { Blob }=require('node:buffer')
async function main() {
  const file=process.argv[2]
  if(!process.env.OPENAI_API_KEY || !file) throw Error('서버 환경의 OPENAI_API_KEY와 전송할 테스트 JPEG/PNG 경로가 필요합니다.')
  const ext=path.extname(file).toLowerCase()
  const type={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg'}[ext]
  if(!type)throw Error('JPEG 또는 PNG를 선택해 주세요.')
  globalThis.Response ||= require('undici').Response
  const {recognizeOpenAI}=await import('../server/recognition.mjs')
  const result=await recognizeOpenAI(new Blob([await fs.readFile(file)],{type}),process.env.OPENAI_API_KEY,process.env.OPENAI_OCR_MODEL,require('undici').fetch)
  const body=await result.json()
  if(!result.ok)throw Error(body.message)
  console.log(JSON.stringify({receipts:body.receipts.length,rows:body.receipts.map(r=>({date:r.date,total:r.total,manualReview:r.manualReview}))},null,2))
}
main().catch(err=>{console.error(err.message);process.exitCode=1})
