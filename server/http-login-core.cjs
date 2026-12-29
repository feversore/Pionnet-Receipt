const origin = "https://world.pionnet.co.kr:8096"
const mainPath = "/main/Main.do"
const loginPath = "/index.jsp"
const submitPath = "/common.do"
const topMenuPath = "/system/menu.do?method=searchUpperMenu"
const sessionName = "PION_JSESSIONID"
const maxPageBytes = 1024 * 1024
const credentials = {
  phase: "credentials",
  stage: "login_page",
  action: {
    id: "http-login",
    type: "browser_authentication",
    origin,
    options: [],
    fields: [
      { id: "login_id", label: "회사 아이디", type: "text", required: true },
      { id: "password", label: "비밀번호", type: "password", required: true },
    ],
  },
}

class LoginError extends Error {
  constructor(code, message, status) {
    super(message)
    this.code = code
    if (Number.isInteger(status) && status >= 100 && status <= 599) this.httpStatus = status
  }
}
class ConnectionError extends LoginError {}

const transportCodes = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE",
  "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_ABORTED", "ABORT_ERR",
  "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT", "EPROTO",
])

function connectionError(error, status) {
  const source = [error, error?.cause].find(item => transportCodes.has(item?.code))
  const code = source?.code || (error?.name === "TimeoutError" ? "REQUEST_TIMEOUT" : "CONNECTION_FAILED")
  return new ConnectionError(code, "회사 서버와의 HTTP 통신을 완료하지 못했습니다.", status)
}

function details(stage, error) {
  return { stage: error.stage || stage, code: error.code, ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}) }
}

function attributes(tag) {
  const values = Object.create(null)
  const pattern = /\s+([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  for (const match of tag.replace(/^<[\w:-]+/, "").matchAll(pattern)) {
    values[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ""
  }
  return values
}

function activeMarkup(html) {
  return html.replace(/<!--[\s\S]*?-->|<(textarea|title|xmp|style|noscript|noframes|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/(<iframe\b[^>]*>)[\s\S]*?<\/iframe\s*>/gi, "$1</iframe>")
}

// Ignore statically hidden and disabled controls, including descendants of
// hidden panels, inert dialogs and disabled fieldsets. No CSS/JS is executed.
function visibleControlsMarkup(html) {
  const tags = /<(\/?)([a-z][\w:-]*)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi
  const voidTags = /^(?:area|base|br|col|embed|frame|hr|img|input|link|meta|param|source|track|wbr)$/i
  const parts = []
  let start = 0, hiddenTag = "", depth = 0
  for (const match of html.matchAll(tags)) {
    const [tag, closing, rawName] = match
    const name = rawName.toLowerCase()
    if (hiddenTag) {
      if (name === hiddenTag) {
        depth += closing ? -1 : 1
        if (!depth) {
          hiddenTag = ""
          start = match.index + tag.length
        }
      }
      continue
    }
    if (closing) continue
    const attrs = attributes(tag)
    const hidden = "hidden" in attrs || "inert" in attrs || "disabled" in attrs ||
      [attrs["aria-disabled"], attrs["aria-hidden"]].some(value => value?.toLowerCase() === "true") ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i.test(attrs.style)
    const foreignForm = name === "form" && attrs.action && !sameOriginTarget(attrs.action)
    if (!hidden && !foreignForm) continue
    parts.push(html.slice(start, match.index))
    start = match.index + tag.length
    if (!voidTags.test(name)) {
      hiddenTag = name
      depth = 1
    }
  }
  if (!hiddenTag) parts.push(html.slice(start))
  return parts.join("")
}

function knownLoginForm(html) {
  html = activeMarkup(html)
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
  const hasKnownSubmit = scripts.some(([, code]) =>
    /\bfunction\s+fn_login\s*\(/i.test(code) &&
    /\bf\.action\s*=\s*(["'])\/common\.do\1/.test(code) &&
    /\bf\.method\.value\s*=\s*(["'])authenticate\1/.test(code) &&
    /\bf\.submit\s*\(\s*\)/.test(code)
  )
  if (!hasKnownSubmit) return false

  const markup = html.replace(/<(script|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
  for (const [, tag, content] of markup.matchAll(/(<form\b[^>]*>)([\s\S]*?)<\/form\s*>/gi)) {
    const form = attributes(tag)
    if (form.name !== "login" && form.id !== "login") continue
    if (form.method && form.method.toLowerCase() !== "post") continue
    const fields = [...content.matchAll(/<input\b[^>]*>/gi)].map(([input]) => attributes(input))
    const has = (name, type, value) => fields.some(field =>
      field.name === name && (field.type || "text").toLowerCase() === type &&
      (value === undefined || field.value === value)
    )
    const hasUnknownHiddenInput = fields.some(field =>
      field.name && field.type?.toLowerCase() === "hidden" && !["method", "current_sys"].includes(field.name)
    )
    if (!hasUnknownHiddenInput && has("login_id", "text") && has("password", "password") &&
        has("method", "hidden") && has("current_sys", "hidden", "10")) return true
  }
  return false
}

// Only literal, unconditional navigation or an alert in an active script can
// describe a POST outcome. Do not execute script or return company text/URLs.
const credentialRejections = new Set([
  "아이디 또는 비밀번호가 일치하지 않습니다",
  "아이디 또는 비밀번호가 올바르지 않습니다",
  "아이디 또는 비밀번호를 잘못 입력했습니다",
  "비밀번호가 일치하지 않습니다",
])

function navigationOutcome(url, base) {
  let target
  try { target = new URL(url, origin + base) } catch { return "unclassified" }
  if (target.origin === origin && !target.username && !target.password) {
    if (target.pathname === loginPath) return "login_return"
    if (target.pathname === mainPath) return "main_redirect"
  }
  return "other_redirect"
}

// This legacy main page selects a different window for each opener case. All
// three observed branches go directly to the login page. Match that whole
// script, preserving quoted strings as single tokens; never evaluate JavaScript.
function popupTokens(source) {
  const tokens = source.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|!==?|[a-zA-Z_$][\w$]*|[^\s]/g) || []
  return tokens.map(token => {
    if (token === "'/index.jsp'") return '"/index.jsp"'
    if (token === "undefined") return "null"
    if (token === "!==") return "!="
    return token
  }).join(" ")
}
const mainLoginPopup = popupTokens([
  "if (opener != null) {",
  "if (opener.opener != null) {",
  'opener.opener.top.location.href = "/index.jsp"; opener.close(); self.close();',
  '} else { opener.top.location.href = "/index.jsp"; self.close(); }',
  '} else { top.location.href = "/index.jsp"; }',
].join("\n"))

// Match the visible error report headings; an exception name in a script or a comment is insufficient.
function hasAuthenticationErrorReport(html) {
  if (!html.includes("kr.co.pionworld.biz.AuthenticationException")) return false
  const markup = activeMarkup(html).replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
  const text = visibleControlsMarkup(markup).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#0*160;|&#x0*a0;/gi, " ")
  return /에러\s*메시지\s*[:：]?\s*kr\.co\.pionworld\.biz\.AuthenticationException\s+에러\s*스택\s*추적\s*정보(?:\s|[:：]|$)/u.test(text)
}

function pageOutcome(page, base) {
  if (page.location) return navigationOutcome(page.location, base)
  if (page.status !== 200) return "unclassified"
  if (base === submitPath && !page.html.trim()) return "empty_body"
  if (base === submitPath && hasAuthenticationErrorReport(page.html)) return "authentication_exception"
  const html = activeMarkup(page.html).replace(/<form\b[^>]*>[\s\S]*?<\/form\s*>/gi, "")
  let notice
  const alert = /^\s*(?:window\.)?alert\s*\(\s*(["'])([^"'\r\n]*)\1\s*\)\s*;?\s*/
  const navigate = /^(?:(?:window|top|self|parent)\.)*location(?:\.href\s*=|\s*=|\.(?:replace|assign)\s*\()\s*(["'])([^"']+)\1\s*\)?\s*;?\s*$/i
  for (const [, tag, source] of html.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script\s*>/gi)) {
    const script = attributes(tag)
    if (script.src || (script.type && !/^(?:module|(?:text|application)\/(?:javascript|ecmascript))$/i.test(script.type))) continue
    let code = source.trim().replace(/^(?:"use strict"|'use strict')(?:[ \t]*;|[ \t]*\r?\n)\s*/, "")
    const message = alert.exec(code)
    if (message) {
      if (credentialRejections.has(message[2].trim().replace(/[.!]$/, ""))) return "credential_rejected"
      code = code.slice(message[0].length).trimStart()
    }
    if (code.startsWith("if") && popupTokens(code) === mainLoginPopup) return "login_return"
    const navigation = navigate.exec(code)
    if (navigation) return navigationOutcome(navigation[2], base)
    if (base === submitPath) {
      if (/^(?:window\.)?history\.(?:back\(\s*\)|go\(\s*-1\s*\))\s*;?\s*$/.test(code)) notice = "history_back"
      else if (message && !code && !notice) notice = "script_notice"
    }
  }
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
  for (const [tag] of markup.matchAll(/<meta\b[^>]*>/gi)) {
    const meta = attributes(tag)
    if (meta["http-equiv"]?.trim().toLowerCase() !== "refresh") continue
    const target = /^\s*\d+(?:\.\d+)?\s*;\s*(?:url\s*=\s*)?(.+?)\s*$/i.exec(meta.content || "")?.[1]
    if (target) return navigationOutcome(target.replace(/^(['"])([\s\S]*)\1$/, "$2"), base)
  }
  if (knownLoginForm(page.html)) return "login_return"
  return notice || "unclassified"
}

function sameOriginTarget(href, base = origin + mainPath) {
  try {
    const url = new URL(href.replace(/&amp;/gi, "&"), base)
    return url.origin === origin && !url.username && !url.password ? url : null
  } catch { return null }
}

const logoutCall = /^(?:javascript:\s*)?(?:return\s+)?(?:fn_?logout|logout|signout)\s*\(\s*\)\s*;?$/i

function logoutLink(control, labels, base) {
  const href = control.href?.trim()
  if (!href || href.startsWith("#")) return logoutCall.test(control.onclick)
  if (/^javascript:/i.test(href)) {
    const script = href.slice("javascript:".length).trim()
    if (logoutCall.test(script)) return true
    return /^(?:void\s*\(\s*0\s*\)|;?)\s*;?$/i.test(script) && logoutCall.test(control.onclick)
  }
  const target = sameOriginTarget(href, base)
  if (!target) return false
  if (labeledLogout(labels) || /^\/(?:auth\/|common\/|login\/)?(?:logout|signout)(?:\.do|\.jsp)?\/?$/i.test(target.pathname)) return true
  return target.pathname === submitPath && target.searchParams.getAll("method").length === 1 &&
    /^(?:logout|signout)$/i.test(target.searchParams.get("method"))
}

const logoutLabel = /^(?:로그\s*아웃|log\s*out|sign\s*out)$/i
const labeledLogout = values => values.some(value => value && logoutLabel.test(value.trim()))

function visiblePageMarkup(html) {
  return visibleControlsMarkup(activeMarkup(html).replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ""))
}

function mainFrameLayout(html) {
  const sources = []
  const framesets = new Set()
  let base
  // Read all opening tags so that HTML inside a quoted attribute cannot create a frame.
  for (const [tag, name] of visiblePageMarkup(html).matchAll(/<([a-z][\w:-]*)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const kind = name.toLowerCase()
    if (kind === "base" && base === undefined) {
      const { href } = attributes(tag)
      if (href !== undefined) {
        base = sameOriginTarget(href)
        if (!base) return { topMenu: false, knownMain: false }
      }
    } else if (kind === "frameset") {
      framesets.add(attributes(tag).id)
    } else if (kind === "frame" || kind === "iframe") {
      const frame = attributes(tag)
      if (frame.src && !("srcdoc" in frame)) sources.push({ kind, id: frame.id, src: frame.src })
    }
  }
  const namedFrames = new Map()
  let topMenu = false
  for (const frame of sources) {
    const target = sameOriginTarget(frame.src, base)
    if (!target) continue
    const path = target.pathname + target.search
    if (path === topMenuPath) topMenu = true
    if (frame.kind === "frame") namedFrames.set(frame.id, path)
  }
  const knownMain = framesets.has("frameset_main") && framesets.has("frameset_body") &&
    namedFrames.get("frame_main_top") === topMenuPath &&
    namedFrames.get("frame_main_leftmenu") === "/main/LeftMenu.jsp" &&
    namedFrames.get("frame_body") === "/main/Welcome.jsp?viewYn=null"
  return { topMenu, knownMain }
}

function inspectMain(page, path = mainPath) {
  const outcome = pageOutcome(page, path)
  if (outcome === "login_return" || outcome === "credential_rejected") return "login"
  if (page.status !== 200 || page.location || outcome === "other_redirect" || outcome === "main_redirect") return "unverified"
  const html = visiblePageMarkup(page.html)
  if (/<input\b[^>]*\btype\s*=\s*['"]?password\b/i.test(html)) return path === mainPath ? "unverified" : "login"
  if (path !== mainPath && hasAuthenticationErrorReport(page.html)) return "login"
  if (/<frameset\b/i.test(html)) return "frame"
  const base = origin + path

  for (const [, tag, attrs, content] of html.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)) {
    const control = attributes("<" + tag + attrs + ">")
    const imageLabels = Array.from(content.matchAll(/<img\b[^>]+>/gi), ([img]) => attributes(img).alt)
    const labels = [content.replace(/<[^>]+>/g, " "), control.title, control["aria-label"], ...imageLabels]
    if (tag.toLowerCase() === "a") {
      if (logoutLink(control, labels, base)) return "authenticated"
    } else if ((!control.formaction || sameOriginTarget(control.formaction, base)) &&
        (labeledLogout(labels) || logoutCall.test(control.onclick))) {
      return "authenticated"
    }
  }
  for (const [tag, name] of html.matchAll(/<(input|img)\b[^>]*>/gi)) {
    const input = attributes(tag)
    if (name.toLowerCase() === "img") {
      if (logoutCall.test(input.onclick)) return "authenticated"
      continue
    }
    if (input.formaction && !sameOriginTarget(input.formaction, base)) continue
    if (/^(?:button|submit|image)$/i.test(input.type) &&
        (logoutCall.test(input.onclick) || labeledLogout([input.value, input.alt, input.title, input["aria-label"]]))) {
      return "authenticated"
    }
  }
  return /<(?:frame|iframe)\b/i.test(html) ? "frame" : "unverified"
}

// Only keep the fixed host's root-scoped session cookie, including its rotations and expiry.
function updateSession(run, headers, path) {
  const defaultPath = path.slice(0, path.lastIndexOf("/")) || "/"
  const lines = headers["set-cookie"] || []
  for (const line of Array.isArray(lines) ? lines : [lines]) {
    const [pair, ...attrs] = line.split(";").map(part => part.trim())
    const equals = pair.indexOf("=")
    if (equals < 0 || pair.slice(0, equals) !== sessionName) continue
    const value = pair.slice(equals + 1)
    const options = Object.create(null)
    for (const attr of attrs) {
      const separator = attr.indexOf("=")
      if (separator > 0) options[attr.slice(0, separator).toLowerCase()] = attr.slice(separator + 1)
    }
    const cookiePath = options.path?.startsWith("/") ? options.path : defaultPath
    if (cookiePath !== "/" || (options.domain && options.domain.replace(/^\./, "").toLowerCase() !== "world.pionnet.co.kr")) continue
    if (!/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/.test(value)) continue
    const expires = Date.parse(options.expires)
    run.expiresAt = Number.isFinite(expires) ? expires : Infinity
    if (/^-?\d+$/.test(options["max-age"] || "")) {
      run.expiresAt = Date.now() + Number(options["max-age"]) * 1000
    }
    run.session = value
  }
}

let koreanBytes
function koreanFormValue(text) {
  // Node exposes a WHATWG EUC-KR decoder. Build its inverse lazily for legacy POST forms.
  if (!koreanBytes && /[^\x00-\x7f]/.test(text)) {
    koreanBytes = new Map()
    const decoder = new TextDecoder("euc-kr")
    const pair = new Uint8Array(2)
    for (let lead = 0x81; lead <= 0xfe; lead++) {
      pair[0] = lead
      for (let trail = 0x41; trail <= 0xfe; trail++) {
        pair[1] = trail
        const character = decoder.decode(pair)
        if (character.length === 1 && character !== "\ufffd" && !koreanBytes.has(character)) {
          koreanBytes.set(character, Array.from(pair, byte => byte.toString(16).padStart(2,"0")).join("").toUpperCase())
        }
      }
    }
  }
  let encoded = ""
  for (const character of text) {
    if (character.codePointAt(0) < 128) {
      encoded += new URLSearchParams([["", character]]).toString().slice(1)
      continue
    }
    const hex = koreanBytes.get(character)
    if (!hex) throw new LoginError("UNENCODABLE_CREDENTIALS", "계정 정보에 회사 로그인 양식의 문자 인코딩으로 전송할 수 없는 문자가 있습니다. 원격 브라우저를 이용해 주세요.")
    encoded += "%" + hex.slice(0, 2) + "%" + hex.slice(2)
  }
  return encoded
}

function formBody(loginId, password, charset) {
  const fields = { method: "authenticate", current_sys: "10", login_id: loginId, password }
  if (charset === "utf-8" || !/[^\x00-\x7f]/.test(loginId + password)) return new URLSearchParams(fields).toString()
  return Object.entries(fields).map(([name, value]) => name + "=" + koreanFormValue(value)).join("&")
}

// Keep only a known media type in diagnostics. Header parameters may be private.
const mediaTypes = new Set(["text/html", "application/xhtml+xml", "text/plain", "application/json", "application/javascript", "text/javascript"])
function responseType(headers) {
  const type = String(headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase()
  if (!type) return "missing"
  return mediaTypes.has(type) ? type : "other"
}

const project = require('../package.json')
function createHttpLogin({request, decodeHttpBody, userAgent=project.name+'/'+project.version}) {
  async function load(run, path, payload, submission) {
    const headers = { accept: "text/html", "user-agent": userAgent }
    if (run.session && Date.now() < run.expiresAt) headers.cookie = sessionName + "=" + run.session
    if (payload) Object.assign(headers, {
      "content-type": "application/x-www-form-urlencoded",
      origin,
      referer: origin + loginPath,
    })
    if (submission && path === submitPath) submission.postCookieAttached = Boolean(headers.cookie)
    if (submission && path === mainPath) submission.mainCookieAttached = Boolean(headers.cookie)
    let response
    try {
      response = await request(origin + path, {
        method: payload ? "POST" : "GET",
        headers, body: payload, maxRedirections: 0,
        signal: AbortSignal.timeout(15000), headersTimeout: 12000, bodyTimeout: 12000,
      })
    } catch (error) {
      throw connectionError(error)
    }
    const { statusCode: status, body } = response
    const observePost = submission && path === submitPath
    if (observePost) {
      submission.httpStatus = status
      submission.responseType = responseType(response.headers)
    }
    try {
      if (status < 200 || status >= 400) {
        throw new LoginError("UPSTREAM_HTTP_STATUS", "회사 서버가 요청에 HTTP " + status + "로 응답했습니다.", status)
      }
      const priorSession = run.session
      updateSession(run, response.headers, path)
      if (observePost) {
        if (!run.session || run.expiresAt <= Date.now()) submission.sessionCookie = "expired"
        else submission.sessionCookie = run.session === priorSession ? "retained" : "replaced"
      }
      let location
      if (status >= 300 && status < 400) {
        let target
        try {
          if (response.headers.location) target = new URL(response.headers.location, origin + path)
        } catch { /* Malformed redirect from company server. */ }
        if (!target) throw new LoginError("INVALID_REDIRECT", "회사 서버의 이동 주소를 확인하지 못했습니다.", status)
        if (target.origin !== origin || target.username || target.password) {
          throw new LoginError("EXTERNAL_REDIRECT", "회사 주소 외부로의 이동이 감지되어 점검을 중단했습니다.", status)
        }
        location = target.pathname
      }
      const chunks = []
      let size = 0
      try {
        for await (const chunk of body) {
          const bytes = new Uint8Array(chunk)
          size += bytes.length
          if (size > maxPageBytes) throw new LoginError("PAGE_TOO_LARGE", "회사 페이지 응답이 너무 큽니다.", status)
          chunks.push(bytes)
        }
      } catch (error) {
        if (error instanceof LoginError) throw error
        throw connectionError(error, status)
      }
      const joined = new Uint8Array(size)
      let offset = 0
      for (const part of chunks) { joined.set(part, offset); offset += part.length }
      const bytes = decodeHttpBody ? await decodeHttpBody(joined, response.headers["content-encoding"], status, observePost ? submission : undefined) : joined
      const charsetPattern = /charset\s*=\s*["']?([\w-]+)/i
      const encoding = charsetPattern.exec(response.headers["content-type"] || "")?.[1] ||
        charsetPattern.exec(String.fromCharCode(...bytes.subarray(0, 8192)))?.[1] || "euc-kr"
      if (!/^(?:utf-?8|euc-?kr|windows-949|ks_c_5601-1987|cp949)$/i.test(encoding)) {
        throw new LoginError("UNSUPPORTED_CHARSET", "회사 페이지의 문자 인코딩을 확인할 수 없습니다.", status)
      }
      const charset = /^utf/i.test(encoding) ? "utf-8" : "euc-kr"
      const html = new TextDecoder(charset).decode(bytes)
      if (observePost) submission.bodyMentionsMain = html.includes(mainPath)
      return { status, location, charset, html }
    } finally {
      if (!body.readableEnded && !body.destroyed) {
        body.once?.("error", () => {})
        body.destroy?.()
        if(body.cancel && !body.locked)await body.cancel().catch(()=>{})
      }
    }
  }

  async function checkMain(run, submission) {
    const main = await load(run, mainPath, undefined, submission)
    const observed = inspectMain(main)
    if (observed !== "frame") return { observed, status: main.status }
    const layout = mainFrameLayout(main.html)
    if (!layout.topMenu) return { observed, status: main.status }
    const reachedMain = submission?.outcome === "main_redirect" && layout.knownMain
    if (!run.session || Date.now() >= run.expiresAt) return { observed: "login", status: main.status }

    // The logout control belongs to the top menu. Never request arbitrary frame URLs or follow the logout action.
    try {
      const menu = await load(run, topMenuPath)
      const evidence = inspectMain(menu, topMenuPath)
      const hasSession = run.session && Date.now() < run.expiresAt
      if (evidence === "login" || !hasSession) return { observed: "login", status: menu.status, menuChecked: true }
      if (evidence === "authenticated") return { observed: evidence, status: menu.status, menuChecked: true }
      return { observed: reachedMain ? "main_reached" : "frame", status: menu.status, menuChecked: true }
    } catch (error) {
      if (error instanceof LoginError) {
        error.stage = "verify_menu"
        if (reachedMain && (error instanceof ConnectionError || error.httpStatus >= 500)) {
          return { observed: "main_reached", status: main.status, menuError: details("verify_menu", error) }
        }
      }
      throw error
    }
  }

  function successMessage(checked) {
    return checked.menuChecked
      ? "메인의 상단 메뉴에서 로그아웃 버튼을 확인했습니다."
      : "HTTP 메인 화면의 로그인 상태를 확인했습니다."
  }

  // Reuse the authenticated main/menu checks without opening or submitting a login form.
  directLogin.verify = async run => {
    if (!run.session || !(run.expiresAt > Date.now())) return false
    try {
      const result = await checkMain(run)
      return result.observed === "authenticated" && !!run.session && run.expiresAt > Date.now()
    } catch (error) {
      if ([401,403].includes(error.httpStatus)) return false
      throw error
    }
  }
  return directLogin

  async function directLogin(path, body, state, onVerifiedSession) {
    const run = state.http ||= {}
    let stage = path === "start" ? "main_check" : "submit"
    let submission
    const context = () => ({
      ...(run.mainCheck ? { mainCheck: run.mainCheck } : {}),
      ...(submission?.httpStatus ? { submission } : {}),
    })
    const askForCredentials = () => ({ ...credentials, ...context() })
    function finish(phase, message, diagnostic) {
      delete run.session
      delete run.expiresAt
      run.waiting = false
      run.result = { phase, message, ...diagnostic, ...context() }
      return run.result
    }
    try {
      if (path === "close") return finish("failed", "로그인 테스트를 종료했습니다.")
      if (run.result) return run.result
      if (path === "status") return run.waiting ? askForCredentials() : { phase: "working" }
      if (path === "start") {
        if (run.waiting) return askForCredentials()
        try {
          const checked = await checkMain(run)
          if (checked.observed === "authenticated") return finish("authenticated", successMessage(checked))
        } catch (error) {
          if (!(error instanceof ConnectionError) && error.code !== "UPSTREAM_HTTP_STATUS") throw error
          run.mainCheck = details("main_check", error)
        }
        stage = "login_page"
        const form = await load(run, loginPath)
        if (form.location) throw new LoginError("UNEXPECTED_REDIRECT", "회사 로그인 페이지가 다른 경로로 이동합니다.", form.status)
        if (form.status !== 200 || !knownLoginForm(form.html)) {
          throw new LoginError("LOGIN_FORM_MISMATCH", "로그인 페이지에서 확인된 회사 로그인 양식을 찾을 수 없습니다.", form.status)
        }
        if (!run.session || run.expiresAt <= Date.now()) throw new LoginError("MISSING_LOGIN_SESSION", "회사 로그인 세션을 확인할 수 없습니다.", form.status)
        run.charset = form.charset
        run.waiting = true
        return askForCredentials()
      }
      if (path !== "respond" || !run.waiting || body?.requestId !== credentials.action.id) {
        throw new LoginError("STALE_REQUEST", "먼저 로그인 테스트를 다시 시작해 주세요.")
      }
      const { login_id: loginId, password } = body.values || {}
      if (typeof loginId !== "string" || !loginId || loginId.length > 256 ||
          typeof password !== "string" || !password || password.length > 1024) {
        throw new LoginError("INVALID_CREDENTIAL_INPUT", "회사 아이디와 비밀번호를 확인해 주세요.")
      }
      if (!run.session || run.expiresAt <= Date.now()) throw new LoginError("SESSION_EXPIRED", "회사 로그인 세션이 만료됐습니다.")
      run.waiting = false
      const payload = formBody(loginId, password, run.charset)
      submission = {}
      const post = await load(run, submitPath, payload, submission)
      submission.outcome = pageOutcome(post, submitPath)
      if (submission.outcome === "authentication_exception") {
        throw new LoginError("UPSTREAM_AUTH_EXCEPTION", "회사 서버가 계정 제출을 처리하는 중 인증 예외를 반환했습니다.", post.status)
      }
      stage = "verify_main"
      const main = await checkMain(run, submission)
      const observed = main.observed
      if (observed === "main_reached") {
        return finish("main_reached", "회사 로그인 응답에 따라 메인 화면의 상단 메뉴, 왼쪽 메뉴, 본문 프레임을 확인했습니다.", {
          ...(main.menuError ? { menuError: main.menuError } : {})
        })
      }
      if (main.menuChecked) stage = "verify_menu"
      if (observed === "authenticated" && submission.outcome === "credential_rejected") {
        throw new LoginError("CONFLICTING_LOGIN_EVIDENCE", "회사 서버는 계정 정보를 거절했지만 메인 화면에는 로그아웃 항목이 있습니다. 회사 로그인 페이지에서 계정 상태를 확인해 주세요.", main.status)
      }
      if (observed === "login") {
        if (main.menuChecked) {
          throw new LoginError("LOGIN_REQUIRED_AFTER_SUBMIT", "상단 메뉴 요청에서 로그인 세션을 확인하지 못했습니다.", main.status)
        }
        const reason = submission.outcome === "main_redirect"
          ? "회사 서버가 메인 화면으로 이동하도록 응답했지만, 그 메인 화면에서 다시 로그인을 요구했습니다."
          : "계정 제출 응답에서 메인 이동 지시를 확인하지 못했습니다. 웹앱이 별도로 조회한 메인 화면에서도 로그인을 요구했습니다."
        throw new LoginError("LOGIN_REQUIRED_AFTER_SUBMIT", reason, main.status)
      }
      if (observed === "frame") {
        const message = main.menuChecked
          ? "상단 메뉴를 조회했으나 로그인 상태를 확인할 수 있는 로그아웃 버튼을 찾지 못했습니다."
          : "메인 프레임 문서에서 확인된 상단 메뉴 주소를 찾지 못했습니다."
        throw new LoginError("MAIN_FRAME_UNVERIFIED", message, main.status)
      }
      if (observed !== "authenticated") {
        throw new LoginError("MAIN_UNVERIFIED", "계정 제출 후 메인 화면에서 로그인 상태를 확인하지 못했습니다.", main.status)
      }
      if (submission.outcome==="main_redirect" && run.session && run.expiresAt>Date.now())
        onVerifiedSession?.({session:run.session,expiresAt:Math.min(run.expiresAt,Number.MAX_SAFE_INTEGER),charset:run.charset})
      return finish("authenticated", successMessage(main))
    } catch (error) {
      const failure = error instanceof LoginError ? error : new LoginError("RESPONSE_ERROR", "회사 HTTP 로그인 응답을 처리하지 못했습니다.")
      if (stage === "submit" && submission && !submission.outcome && failure.httpStatus) {
        submission.outcome = failure.code === "EXTERNAL_REDIRECT" ? "other_redirect" : "unclassified"
      }
      return finish("failed", failure.message, details(stage, failure))
    }
  }
}

module.exports = { createHttpLogin, LoginError, maxPageBytes, koreanFormValue, updateSession, sessionName }
