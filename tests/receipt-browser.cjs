const fs=require('node:fs'),http=require('node:http'),path=require('node:path')
const {spawn}=require('node:child_process')
const {createDevServer}=require('../scripts/dev.cjs')
const serve=createDevServer().listeners('request')[0]
async function simulate(){
 const report=window.fetch.bind(window),wait=ms=>new Promise(r=>setTimeout(r,ms))
 const result={ocr:0,pickers:[]}
 const q=s=>document.querySelector(s)
 const until=async f=>{for(let i=0;i<100;i++){if(f())return f();await wait(40)}throw Error(f.toString())}
 const press=async s=>{const button=await until(()=>q(s+':not(:disabled)'));button.click();await wait(70)}
 const canvas=document.createElement('canvas')
 canvas.width=480;canvas.height=640
 const ctx=canvas.getContext('2d')
 ctx.fillStyle='#fff'
 ctx.fillRect(0,0,480,640)
 let rows=[],version=0
 const image=await new Promise(r=>canvas.toBlob(r,'image/jpeg'))
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'})
 const date=new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7)-(Number(today.slice(8))<16?2:1),1)).toISOString().slice(0,10)
 window.fetch=async (url,options)=>{
  const ok=o=>new Response(JSON.stringify(o))
  if(url.endsWith('/bootstrap'))return ok({ok:true,loginMethod:'http'})
  if(url.endsWith('/status'))return ok({phase:'ready'})
  if(url.endsWith('/session'))return ok({user:{owner:'demo',draftId:'new',epoch:0,member:{name:'demo'},card:{first:'1234',last:'0007'}},jobs:[],receiptBook:true})
  if(url.includes('/receipts/')){
   const action=url.split('/').pop().split('?')[0]
   if(action==='image')return new Response(image)
   const data=action==='add'?{}:JSON.parse(options.body)
   let extra={}
   if(action==='add'){
     result.ocr++
     const img=await createImageBitmap(options.body)
     result.jpeg=img.width===480&&img.height===640
     const row={id:'a',image:'1',merchant:'모의식당',category:'lunch',business:'1111111119',date,total:1100,error:'',canEdit:true,suspects:[]}
     const kind=new URL(url,location.href).searchParams.get('kind')
     if(kind!=='photos')throw Error('Unexpected source')
     if(result.ocr===1){
       rows=[row,{...row,id:'b',image:'2',error:'날짜 확인 필요'}];extra={added:['a','b']}
     }else{
       const id=kind+result.ocr
       rows.push({...row,id,image:id,merchant:id})
       extra={added:[id]}
     }
   }
   if(action==='edit')Object.assign(rows.find(r=>r.id===data.id),data.values)
   if(action==='delete')rows=rows.filter(r=>r.id!==data.id)
   if(action==='prepare')extra={preview:{count:1,excluded:1,total:rows[0].total,token:'test'},conflicts:[]}
   if(action==='submit'){rows=rows.filter(r=>r.error);extra={completed:1};result.submit=data.token}
   return ok({rows,category:'lunch',version:++version,pending:false,...extra})
  }
  throw Error('unexpected')
 }
 try{
   window.showOpenFilePicker=async options=>{
     result.pickers.push(options.startIn)
     if(!options.multiple)throw Error('multiple')
     return (result.ocr?[1,2]:[1]).map(i=>({getFile:async()=>new File([image],i+'.jpg',{type:'image/jpeg'})}))
   }
   const pick=async selector=>{
     await press(selector)
     if(q('dialog .menu-item'))throw Error('Unexpected attachment menu')
   }
   await press('.category-trigger')
   await press('.category-options button')
   await pick('.receipt-entry .primary')
   await until(()=>q('.book-thumb img'))
   await press('dialog .text-button')
   result.multiple=document.querySelectorAll('input[type=file][multiple]').length
   result.counts=q('.book-filters').innerText
   result.width=[document.documentElement.clientWidth,document.documentElement.scrollWidth]
   await press('.book-filters button:nth-of-type(3)')
   result.errorCount=document.querySelectorAll('.book-list li').length
   await press('.book-thumb')
   await press('.book-full [aria-label="닫기"]')
   await press('.book-filters button')
   await press('.book-thumb:not(.is-error) ~ .book-actions [aria-label="수정"]')
   result.dateWidths=[]
   for(const width of [320,390,360]){
     window.frameElement.width=String(width)
     await until(()=>innerWidth===width)
     const dateBox=q('.book-editor input[type=date]').getBoundingClientRect()
     const reference=q('.book-editor select').getBoundingClientRect()
     if(dateBox.left!==reference.left||dateBox.right!==reference.right||dateBox.right>width-16||
        dateBox.width<=0||document.documentElement.scrollWidth>width)throw Error('Date field overflow at '+width)
     result.dateWidths.push(dateBox.width)
   }
   const field=q('.book-editor label:nth-child(5) input')
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'12345')
   field.dispatchEvent(new Event('input',{bubbles:true}));await wait(90)
   result.formatted=field.value
   await press('.book-editor .primary')
   await press('.receipt-footer button')
   result.preview=q('dialog').innerText
   await press('dialog .primary')
   await press('dialog .primary')
   result.remaining=document.querySelectorAll('.book-list li').length
   await press('.book-actions [aria-label="삭제"]')
   await press('dialog .primary')
   await press('dialog .primary')
   await press('.book-nav')
   const empty=document.body.innerText.includes('등록된 영수증 내역이 없습니다')
   await press('dialog .primary')
   await pick('.receipt-entry .primary')
   await until(()=>document.querySelectorAll('.book-list li').length===2)
   await pick('.photo-plus')
   await until(()=>document.querySelectorAll('.book-list li').length===4)
   if(result.pickers.join(',')!=='pictures,pictures,pictures')throw Error('Picker target')
   result.fallback=[]
   for(const input of document.querySelectorAll('input[type=file][multiple]')){
     input.onclick=e=>{e.preventDefault();result.fallback.push(input.accept)}
   }
   window.showOpenFilePicker=async()=>{throw new DOMException('Cancelled','AbortError')}
   await pick('.photo-plus')
   if(document.querySelectorAll('.book-list li').length!==4)throw Error('Cancelled list picker')
   await press('.book-nav')
   await pick('.receipt-entry .primary')
   if(result.fallback.length||!q('.receipt-entry'))throw Error('Cancelled home picker')
   window.showOpenFilePicker=undefined
   await pick('.receipt-entry .primary')
   await press('.book-nav')
   await pick('.photo-plus')
   if(result.fallback.join(',')!=='image/*,image/*')throw Error('Fallback target')
   result.batch=rows.map(r=>r.id).join(',')
   const visible=()=>Array.from(document.querySelectorAll('.book-list .book-details strong:first-of-type'),el=>el.textContent).join(',')
   result.order=visible()
   await press('.book-filters button:nth-of-type(2)')
   if(result.order!=='photos5,photos4,photos3,photos2'||visible()!==result.order)throw Error('Receipt order')
   result.ok=empty&&result.width[0]===360&&result.width[1]===360&&result.batch==='photos2,photos3,photos4,photos5'&&result.jpeg&&result.errorCount===1&&result.remaining===1&&result.formatted==='12,345'&&result.submit==='test'
 }catch(e){result.error=e.message;result.screen=document.body.innerText.slice(-180)}
 await report('/result',{method:'POST',body:JSON.stringify(result)})
}
let finish
const completed=new Promise(r=>finish=r)
const test=http.createServer((req,res)=>{
 if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<iframe width="360" height="780" src="/app" allow="camera"></iframe>')
 if(req.url==='/app')return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end('<!doctype html><html lang=ko><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><link rel=stylesheet href=/src/assets/css/style.css><link rel=stylesheet href=/src/assets/css/web.css><link rel=stylesheet href=/src/assets/css/app.css><div id=root></div><script src=/mock.js></script><script type=module src=/src/main.js></script></html>')
 if(req.url==='/mock.js')return res.writeHead(200,{'Content-Type':'text/javascript;charset=utf-8'}).end('('+simulate.toString()+')()')
 if(req.url==='/result'){let s='';req.on('data',b=>s+=b);req.on('end',()=>{res.end();finish(JSON.parse(s))});return}
 if(req.method==='GET'&&req.url.startsWith('/src/'))return serve(req,res)
 res.writeHead(404).end()
})
test.listen(0,'127.0.0.1',async()=>{
 fs.mkdirSync('work',{recursive:true})
 const dir=fs.mkdtempSync(path.resolve('work','.loading-chrome-'))
 const child=spawn(process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'google-chrome'),['--headless=new','--disable-extensions','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-sync','--user-data-dir='+dir,'--window-size=390,844','http://127.0.0.1:'+test.address().port+'/'],{windowsHide:true,stdio:'ignore'})
 const timer=setTimeout(()=>finish({timeout:true}),16000)
 child.once('error',e=>finish({error:e.code}))
 child.once('exit',code=>finish({exit:code}))
 const result=await completed;console.log(result);clearTimeout(timer)
 if(!result.ok)process.exitCode=1
 if(child.exitCode===null)child.kill()
 test.close()
 setTimeout(()=>{if(path.dirname(dir)===path.resolve('work')&&path.basename(dir).startsWith('.loading-chrome-'))fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})},1500)
})
