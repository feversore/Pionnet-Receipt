export async function call(path, data={}, owner, draftId) {
  const photo = data instanceof Blob
  const response = await fetch('/api/web'+path, {
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'content-type':photo?data.type:'application/json',...(owner?{'x-web-owner':owner}:{}),...(draftId?{'x-web-draft':draftId}:{})},
    body:photo?data:JSON.stringify(data)
  })
  const result = await response.json().catch(()=>({message:'서버의 응답을 확인하지 못했습니다.'}))
  if(!response.ok) throw Object.assign(Error(result.message || '요청을 처리하지 못했습니다.'),{code:result.code,status:response.status})
  return result
}
