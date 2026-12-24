// Only the hosted Sites ingress supplies the authenticated visitor's identity.
export function mySiteIdPage(request) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, {status: 405, headers: {...headers, Allow: 'GET, HEAD'}})
  }

  const subject = request.headers.get('oai-authenticated-user-id')
  const status = subject ? 200 : 401
  if (request.method === 'HEAD') return new Response(null, {status, headers})

  const nonce = crypto.randomUUID()
  headers['Content-Security-Policy'] = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`
  const content = subject ? `
    <label for="site-id">내 사이트 식별값</label>
    <input id="site-id" readonly spellcheck="false" value="${subject.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}">
    <button type="button" id="copy">복사</button>
    <p role="status" id="status"></p>
    <script nonce="${nonce}">
      const field = document.getElementById('site-id')
      const statusText = document.getElementById('status')
      document.getElementById('copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(field.value)
          statusText.textContent = '복사했습니다.'
        } catch {
          field.focus()
          field.select()
          statusText.textContent = '선택된 식별값을 복사해 주세요.'
        }
      })
    </script>` : `
    <h1>내 사이트 식별값</h1>
    <p>식별값을 확인하려면 ChatGPT로 로그인해 주세요.</p>
    <a target="_top" href="/signin-with-chatgpt?return_to=%2Fmy-site-id">ChatGPT로 로그인</a>`

  return new Response(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>내 사이트 식별값 · 파이언넷 UI/UX 팀 법인카드 청구</title>
<style nonce="${nonce}">
  body { margin: 0; color: #181818; font: 1rem/1.6 system-ui, sans-serif; }
  main { max-width: 28rem; margin: 3rem auto; padding: 0 1rem; }
  label, h1 { display: block; margin: 0 0 1rem; font-size: 1.4rem; font-weight: 700; }
  input { box-sizing: border-box; width: 100%; padding: .75rem; font: inherit; }
  button, a { display: inline-block; margin-top: .75rem; padding: .65rem 1.25rem; background: #181818; color: white; border: 0; border-radius: .5rem; font: inherit; cursor: pointer; }
</style></head><body><main>${content}</main></body></html>`, {status, headers})
}
