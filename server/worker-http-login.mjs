import httpLogin from './http-login-core.cjs'

// Worker fetch delivers decoded bytes. Handle redirects and the company's cookies
// on the server, inside the single request that submits the credentials.
export function createWorkerHttpLogin(fetchCompany=fetch) {
  const direct=httpLogin.createHttpLogin({
    async request(url,{method,headers,body,signal}) {
      const response=await fetchCompany(url,{method,headers,body,signal,redirect:'manual',cache:'no-store'})
      const fields=Object.fromEntries(response.headers)
      fields['set-cookie']=response.headers.getSetCookie?.() ?? response.headers.getAll?.('Set-Cookie') ?? []
      return {statusCode:response.status,headers:fields,body:response.body || new ReadableStream({start(controller){controller.close()}})}
    }
  })
  return {
    async perform(device,action,body,onVerifiedSession) {
      if(action==='start')return {phase:'credentials'}
      const state={}
      const first=await direct('start',{},state)
      return first.phase==='credentials' ? direct('respond',body,state,onVerifiedSession) : first
    }
  }
}
