const {settings,client,reason,headers}=require('../server/google-sheets.cjs')

async function check(){
  const config=settings()
  if(!config)throw Error('CONFIG')
  const api=client(config,true)
  const tabs=await api.tabs()
  console.log('Google Sheets 서비스 계정 조회 성공')
  for(const {title} of tabs.filter(t=>/^([1-9]|1[0-2])월$/.test(t.title))){
    const [first]=await api.values(title,'A1:H1')
    console.log(title, !first?.length?'첫 행 비어 있음':headers.every((h,i)=>first[i]===h)?'양식 일치':'기존 양식 확인 필요')
  }
}
check().catch(error=>{console.error('Google Sheets 조회 실패 · '+reason(error));process.exitCode=1})
