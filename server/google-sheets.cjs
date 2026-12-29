const fs=require('node:fs')
const path=require('node:path')
const {JWT}=require('google-auth-library')

const folder=path.join(__dirname,'..','Pionnet-Config')
const configFile=path.join(folder,'google-sheets.json')
const headers=['등록일시','이름','계정항목','결제일','가맹점명','결제금액','카드 뒤 4자리','기록 ID']
const legacyHeaders=headers.filter((_,i)=>i!==5)

function sheetLayout(first){
  if(!first?.length)return 'empty'
  if(headers.every((h,i)=>first[i]===h))return 'current'
  if(legacyHeaders.every((h,i)=>first[i]===h))return 'legacy'
  return 'unknown'
}
function settings(){
  if(!fs.existsSync(configFile))return null
  const {spreadsheetId,baseYear}=JSON.parse(fs.readFileSync(configFile,'utf8'))
  if(!/^[\w-]{20,100}$/.test(spreadsheetId || '') || !Number.isInteger(baseYear))throw Error('CONFIG')
  return {spreadsheetId,baseYear}
}

function client({spreadsheetId},readOnly=false){
  const key=JSON.parse(fs.readFileSync(path.join(folder,'google-service-account.json'),'utf8'))
  if(key.type!=='service_account' || !key.client_email || !key.private_key)throw Error('KEY')
  const auth=new JWT({email:key.client_email,key:key.private_key,
    scopes:['https://www.googleapis.com/auth/spreadsheets'+(readOnly?'.readonly':'')]})
  const base='https://sheets.googleapis.com/v4/spreadsheets/'+spreadsheetId
  async function request(suffix,body){
    if(readOnly && body)throw Error('READ_ONLY')
    const res=await auth.request({url:base+suffix,method:body?'POST':'GET',data:body,timeout:20000,retry:false})
    return res.data
  }
  return {
    async tabs(){
      const data=await request('?fields=sheets(properties(sheetId,title,sheetType,gridProperties(columnCount)))')
      return data.sheets.map(sheet=>sheet.properties)
    },
    async values(title,range){
      const a1=encodeURIComponent("'"+title.replace(/'/g,"''")+"'!"+range)
      const data=await request('/values/'+a1+'?valueRenderOption=FORMULA')
      return data.values || []
    },
    update:requests=>request(':batchUpdate',{requests})
  }
}

// Never log Google client errors directly. They may contain credentials or receipt data.
function reason(error){
  const status=error.response?.status
  if(status===403)return '권한 또는 Sheets API 사용 설정 확인 (403)'
  if(status===404)return '문서 ID 및 서비스 계정 공유 확인 (404)'
  if(status===401 || error.response?.data?.error==='invalid_grant')return '서비스 계정 인증 확인'
  if(status)return 'Google API HTTP '+Number(status)
  if(['ENOTFOUND','EAI_AGAIN','ECONNRESET','ETIMEDOUT','ECONNREFUSED'].includes(error.code))return error.code
  if(error.message==='LAYOUT')return '시트의 기존 A~H열 양식 확인'
  return 'Pionnet-Config 설정과 네트워크 확인'
}

function tabTitle(month,baseYear){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('MONTH')
  return Number(month.slice(0,4))===baseYear ? Number(month.slice(5))+'월' : month
}

function cells(values,header=false){
  return {values:values.map(value=>{
    const numeric=typeof value==='number'
    const format=header ? {
      backgroundColor:{red:0.09,green:0.22,blue:0.35},
      textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}
    } : numeric ? {numberFormat:{type:'NUMBER',pattern:'#,##0'}} : {}
    // Keep leading zeroes and treat even a merchant starting with "=" as literal text.
    return {userEnteredValue:numeric?{numberValue:value}:{stringValue:value},userEnteredFormat:format}
  })}
}

async function appendVerified(api,config,entry){
  const title=tabTitle(entry.month,config.baseYear)
  const tabs=await api.tabs()
  const tab=tabs.find(t=>t.title===title)
  const requests=[]
  let sheetId=tab?.sheetId
  let empty=true
  let legacy=false
  const known=new Set()
  if(tab){
    if(tab.sheetType!=='GRID' || tab.gridProperties.columnCount<legacyHeaders.length)throw Error('LAYOUT')
    const last=tab.gridProperties.columnCount===7?'G':'H'
    const [first]=await api.values(title,'A1:'+last+'1')
    const layout=sheetLayout(first)
    if(layout==='unknown')throw Error('LAYOUT')
    empty=layout==='empty'
    legacy=layout==='legacy'
    if(empty){
      if((await api.values(title,'A2:'+last)).length)throw Error('LAYOUT')
    }else{
      for(const [id] of await api.values(title,legacy?'G2:G':'H2:H'))if(id)known.add(id)
    }
  }else{
    sheetId=1
    while(tabs.some(t=>t.sheetId===sheetId))sheetId++
    requests.push({addSheet:{properties:{sheetId,title}}})
  }
  // Older queued rows have no amount. Never invent a payment amount for them.
  const missing=entry.rows.map(row=>row.length===7?[...row.slice(0,5),'',...row.slice(5)]:row)
    .filter(row=>!known.has(row[7]))
  if(!missing.length)return
  if(legacy || tab?.gridProperties.columnCount===7){
    // Shift the existing card and ID columns together, preserving all historical rows.
    requests.push({insertDimension:{range:{sheetId,dimension:'COLUMNS',startIndex:5,endIndex:6},inheritFromBefore:true}})
  }
  if(legacy){
    requests.push({updateCells:{start:{sheetId,rowIndex:0,columnIndex:5},
      rows:[cells([headers[5]],true)],fields:'userEnteredValue,userEnteredFormat'}})
  }
  if(empty){
    // Keep the heading in row 1 even if another column contains a note below it.
    requests.push({updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},
      rows:[cells(headers,true)],fields:'userEnteredValue,userEnteredFormat'}})
    requests.push({updateSheetProperties:{properties:{sheetId,gridProperties:{frozenRowCount:1}},fields:'gridProperties.frozenRowCount'}})
  }
  if(empty||legacy){
    requests.push({updateDimensionProperties:{range:{sheetId,dimension:'COLUMNS',startIndex:7,endIndex:8},
      properties:{hiddenByUser:true},fields:'hiddenByUser'}})
    for(const [i,pixelSize] of [180,105,135,120,220,120,130].entries()){
      if(legacy&&i!==5)continue
      requests.push({updateDimensionProperties:{range:{sheetId,dimension:'COLUMNS',startIndex:i,endIndex:i+1},
        properties:{pixelSize},fields:'pixelSize'}})
    }
  }
  const rows=missing.map(row=>cells(row))
  requests.push({appendCells:{sheetId,rows,fields:'userEnteredValue,userEnteredFormat'}})
  // One atomic batch. On a lost response the next attempt reads the hidden ID first.
  await api.update(requests)
}

module.exports={headers,sheetLayout,settings,client,reason,appendVerified,folder}
