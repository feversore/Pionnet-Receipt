const {settings,client,reason,sheetLayout}=require('../server/google-sheets.cjs')

async function check(){
  const config=settings()
  if(!config)throw Error('CONFIG')
  const api=client(config,true)
  const tabs=await api.tabs()
  console.log('Google Sheets 서비스 계정 조회 성공')
  const labels={empty:'첫 행 비어 있음',current:'양식 일치',legacy:'다음 기록 시 결제금액 열 추가',unknown:'기존 양식 확인 필요'}
  for(const {title,gridProperties} of tabs.filter(t=>/^(?:([1-9]|1[0-2])월|\d{4}-(0[1-9]|1[0-2]))$/.test(t.title))){
    const [first]=await api.values(title,gridProperties?.columnCount===7?'A1:G1':'A1:H1')
    console.log(title,labels[sheetLayout(first)])
  }
}
check().catch(error=>{console.error('Google Sheets 조회 실패 · '+reason(error));process.exitCode=1})
