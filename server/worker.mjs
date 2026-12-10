import assets from 'receipt-build-assets'
import { mySiteIdPage } from './my-site-id.mjs'
import { webGateway } from './gateway.mjs'
import { createWorkerHttpLogin } from './worker-http-login.mjs'

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url)
    if (pathname==='/my-site-id' || pathname==='/my-site-id/') return mySiteIdPage(request)
    if (pathname.startsWith('/api/web/')) return webGateway(request, {...env,
      RECEIPT_TEAM_MEMBERS_JSON:env.RECEIPT_TEAM_MEMBERS_JSON ?? __RECEIPT_TEAM_MEMBERS__,
      httpClaims:true,httpLogin:createWorkerHttpLogin()})
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405})
    const filename = pathname==='/' || pathname==='/web/' ? '/web/index.html' : pathname
    const asset = assets[filename]
    if (!asset || !Object.hasOwn(assets,filename)) return new Response(null,{status:404})
    const bytes= request.method==='HEAD' ? null : Uint8Array.from(atob(asset.body),ch=>ch.charCodeAt(0))
    return new Response(bytes,{headers:{'content-type':asset.type,'x-content-type-options':'nosniff',
      'cache-control':asset.type.startsWith('text/html')?'no-cache':'public, max-age=600'}})
  }
}
