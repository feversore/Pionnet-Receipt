const { request: companyRequest } = require("undici")
const { name, version } = require("../package.json")
const userAgent = `${name}/${version}`
const { promisify } = require("node:util")
const { gunzip, inflate, brotliDecompress } = require("node:zlib")

const { createHttpLogin, LoginError, maxPageBytes } = require("../server/http-login-core.cjs")

const gunzipBody = promisify(gunzip)
const decoders = new Map([
  ["gzip", gunzipBody], ["x-gzip", gunzipBody], ["deflate", promisify(inflate)], ["br", promisify(brotliDecompress)],
])

// undici.request exposes the wire bytes. Decode HTTP compression before the page charset.
async function decodeHttpBody(bytes, header, status, submission) {
  const codings = String(header || "").toLowerCase().split(",").map(value => value.trim())
    .filter(value => value && value !== "identity")
  const supported = codings.length <= 3 && codings.every(value => decoders.has(value))
  if (submission) submission.contentEncoding = supported ? (codings.join(", ") || "identity") : "other"
  if (!bytes.length && (status === 204 || status >= 300)) return bytes
  if (!supported) throw new LoginError("UNSUPPORTED_CONTENT_ENCODING", "회사 서버 응답의 압축 형식을 지원하지 않습니다.", status)
  for (const coding of codings.reverse()) {
    try {
      bytes = await decoders.get(coding)(bytes, { maxOutputLength: maxPageBytes })
    } catch (error) {
      if (error.code === "ERR_BUFFER_TOO_LARGE") throw new LoginError("PAGE_TOO_LARGE", "회사 페이지 응답이 너무 큽니다.", status)
      throw new LoginError("INVALID_CONTENT_ENCODING", "회사 서버 응답의 압축을 풀 수 없습니다.", status)
    }
  }
  return bytes
}

function createHttpLoginTest({request=companyRequest}={}) {
  return createHttpLogin({request,decodeHttpBody,userAgent})
}
module.exports = { createHttpLoginTest }
