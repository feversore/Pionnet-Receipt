import {isCardLabel} from './rules.mjs';
// Keep the original for retry. The AI service accepts one JPEG or PNG of up to 4 MiB.
const maxBytes=4*1024*1024;

export async function receiptImage(blob){
  if(['image/jpeg','image/png'].includes(blob.type)&&blob.size<=maxBytes)return blob;
  const url=URL.createObjectURL(blob);
  try{
    const image=new Image();
    image.src=url;
    try{await image.decode();}catch{throw Error('이 사진 형식을 열 수 없습니다. JPEG 또는 PNG 사진을 선택해 주세요.');}
    const canvas=document.createElement('canvas');
    let scale=Math.min(1,4096/Math.max(image.naturalWidth,image.naturalHeight));
    for(let attempt=0;attempt<6;attempt++){
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)break;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));
      if(jpeg&&jpeg.size<=maxBytes)return jpeg;
      scale*=.78;
    }
    throw Error('인식용 사진을 준비하지 못했습니다. 원본은 보관됩니다.');
  }finally{URL.revokeObjectURL(url);}
}

export async function readPhoto(photo,provider,analyze){
  if(['openai'].includes(photo.recognitionProvider)&&(provider===photo.recognitionProvider||provider==='unavailable')&&photo.result)return photo.result;
  if(!['openai'].includes(provider))throw Error('AI 영수증 인식 서비스가 연결되지 않았습니다. 사진은 보관됩니다.');
  return analyze(photo.blob);
}

// Cached rows retain their IDs when an already-claimed sibling is removed.
export async function rowsForPhoto(photo,provider,analyze){
  if(photo.receipts?.length && (provider===photo.recognitionProvider||provider==='unavailable')){
    if(provider==='openai' && (photo.refreshRecognition || photo.receipts.some(r=>isCardLabel(r.merchant)))){
      const fresh=await analyze(photo.blob);
      return photo.receipts.map(row=>{
        const updated=fresh.find(r=>r.source===row.source && r.index===row.index);
        if(!updated || updated.date!==row.date || updated.total!==row.total)throw Error('판독한 전표의 순서가 달라졌습니다. 영수증을 한 장씩 다시 선택해 주세요.');
        return {...row,...updated};
      });
    }
    return photo.receipts;
  }
  const result=await readPhoto(photo,provider,analyze);
  const entries=Array.isArray(result)?(result.length?result:[{manualReview:true}]):[result];
  return Promise.all(entries.map(async (entry,index)=>{
    if(entries.length===1)return {...entry,id:photo.id,hash:photo.hash,category:photo.category};
    const identity=JSON.stringify([photo.hash,entry.date,entry.business,entry.total,entry.first,entry.approval,entry.approvedAt,entry.paidAt]);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity));
    const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    return {...entry,id:photo.id+'-'+(index+1),hash,category:photo.category};
  }));
}
