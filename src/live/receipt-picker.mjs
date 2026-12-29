const extensions=['.jpg','.jpeg','.png','.heic','.heif','.webp','.avif','.gif','.bmp']

export function pickerAccept(kind){
  return kind==='file'?extensions.join(','):'image/*'
}

// Call synchronously from the menu tap to preserve the browser's user activation.
export async function pickReceipts(kind,input,onFiles,onError){
  if(kind==='camera'||typeof window.showOpenFilePicker!=='function'){
    input?.click()
    return
  }
  let handles
  try{
    handles=await window.showOpenFilePicker({
      id:'receipt-'+kind,startIn:kind==='photos'?'pictures':'downloads',multiple:true,
      types:[{description:'영수증 이미지',accept:{'image/*':extensions}}],
      excludeAcceptAllOption:true
    })
  }catch(error){
    if(error.name==='AbortError')return
    if(input&&navigator.userActivation?.isActive!==false)input.click()
    else onError('선택 화면을 열 수 없습니다. 다시 시도해 주세요.')
    return
  }
  try{
    const files=await Promise.all(handles.map(handle=>handle.getFile()))
    if(files.length)onFiles(files)
  }catch{onError('사진을 열 수 없습니다. 다시 선택해 주세요.')}
}
