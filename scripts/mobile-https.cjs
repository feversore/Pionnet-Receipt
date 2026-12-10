require("../server/local-settings.cjs")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { generateKeyPairSync, randomBytes, X509Certificate, createPrivateKey } = require("node:crypto")
const { isIPv4 } = require("node:net")
const { spawnSync } = require("node:child_process")

const project = path.resolve(__dirname, "..")
const directory = path.join(project, ".local-https")
const caName = "receipt-dev-ca.cer"
const certName = "server-cert.pem"
const keyName = "server-key.pem"

function privateAddresses() {
  const addresses = Object.values(os.networkInterfaces()).flat()
    .filter(item => !item.internal && isIPv4(item.address) &&
      /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(item.address))
    .map(item => item.address)
  return [...new Set(addresses)].sort()
}

function findOpenSSL() {
  const candidates = ["openssl"]
  if (process.platform === "win32") {
    if (process.env.ProgramFiles) candidates.push(path.join(process.env.ProgramFiles, "Git/usr/bin/openssl.exe"))
    if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, "Programs/Git/usr/bin/openssl.exe"))
  }
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["version"], { windowsHide: true, encoding: "utf8" })
    if (probe.status === 0 && probe.stdout.startsWith("OpenSSL ")) return candidate
  }
  throw Error("OpenSSL 실행 파일을 찾을 수 없습니다. Git for Windows의 OpenSSL을 설치하거나 개발 HTTPS 인증서 경로를 설정해 주세요.")
}

function createCertificates(addresses) {
  const executable = findOpenSSL()
  const staging = fs.mkdtempSync(path.join(project, ".local-https-build-"))
  fs.chmodSync(staging, 0o700)
  const stagedPath = name => path.join(staging, name)
  // A short-lived encrypted CA key can only be unlocked by this process during generation.
  const passphrase = randomBytes(32).toString("hex")
  const temporary = ["ca-key.enc", "ca.pem", "server.csr", "extensions.cnf"]
  function openssl(args, pass) {
    const run = spawnSync(executable, args, {
      cwd: staging, windowsHide: true, input: pass ? pass + "\n" : undefined,
      stdio: ["pipe", "ignore", "pipe"], timeout: 20000,
    })
    if (run.error || run.status !== 0) throw Error("OpenSSL이 모바일 개발 인증서를 만들지 못했습니다.")
  }
  try {
    const makeKey = options => generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { format: "pem", type: "pkcs8", ...options },
      publicKeyEncoding: { format: "pem", type: "spki" },
    }).privateKey
    fs.writeFileSync(stagedPath("ca-key.enc"), makeKey({ cipher: "aes-256-cbc", passphrase }), { mode: 0o600 })
    openssl(["req", "-new", "-x509", "-sha256", "-days", "365", "-subj", "/CN=Receipts Local Test CA",
      "-key", "ca-key.enc", "-passin", "stdin", "-out", "ca.pem",
      "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0", "-addext", "keyUsage=critical,keyCertSign,cRLSign"], passphrase)
    fs.writeFileSync(stagedPath(keyName), makeKey({}), { mode: 0o600 })
    openssl(["req", "-new", "-sha256", "-subj", "/CN=Receipts Mobile Test", "-key", keyName, "-out", "server.csr"])
    const names = ["DNS:localhost", "IP:127.0.0.1", ...addresses.map(ip => "IP:" + ip)]
    fs.writeFileSync(stagedPath("extensions.cnf"), [
      "basicConstraints=critical,CA:FALSE", "keyUsage=critical,digitalSignature,keyEncipherment",
      "extendedKeyUsage=serverAuth", "subjectAltName=" + names.join(","), "",
    ].join("\n"))
    openssl(["x509", "-req", "-sha256", "-days", "180", "-in", "server.csr", "-CA", "ca.pem",
      "-CAkey", "ca-key.enc", "-passin", "stdin", "-set_serial", "0x" + randomBytes(16).toString("hex"),
      "-extfile", "extensions.cnf", "-out", certName], passphrase)
    openssl(["x509", "-in", "ca.pem", "-outform", "DER", "-out", caName])
    for (const file of temporary) fs.unlinkSync(stagedPath(file))
    try {
      fs.renameSync(staging, directory)
    } catch (error) {
      // A concurrent launch may have published its own complete certificate set.
      if (!fs.existsSync(directory)) throw error
    }
  } finally {
    if (fs.existsSync(staging)) {
      for (const file of [...temporary, certName, keyName, caName]) {
        fs.rmSync(stagedPath(file), { force: true })
      }
      fs.rmdirSync(staging)
    }
  }
}

function prepareMobileHttps() {
  const addresses = privateAddresses()
  const cert = process.env.RECEIPTS_DEV_TLS_CERT
  const key = process.env.RECEIPTS_DEV_TLS_KEY
  if (cert || key) {
    if (!cert || !key) throw Error("개발 HTTPS 인증서와 개인 키 경로를 함께 설정해 주세요.")
    return { addresses, cert: path.resolve(cert), key: path.resolve(key), ca: null }
  }

  if (!fs.existsSync(directory)) createCertificates(addresses)
  const files = { addresses, cert: path.join(directory, certName), key: path.join(directory, keyName), ca: path.join(directory, caName) }
  try {
    const ca = new X509Certificate(fs.readFileSync(files.ca))
    const leaf = new X509Certificate(fs.readFileSync(files.cert))
    const keyMatches = leaf.checkPrivateKey(createPrivateKey(fs.readFileSync(files.key)))
    const now = Date.now()
    if (!ca.ca || !leaf.verify(ca.publicKey) || !keyMatches ||
        [ca, leaf].some(c => Date.parse(c.validFrom) > now || Date.parse(c.validTo) <= now) ||
        !leaf.checkHost("localhost") || !leaf.checkIP("127.0.0.1") || !addresses.every(ip => leaf.checkIP(ip))) {
      throw Error()
    }
  } catch {
    throw Error("기존 개발 인증서가 현재 IP와 유효기간에 맞지 않거나 파일이 불완전합니다. 서버를 종료하고 .local-https 폴더 이름을 .local-https-old-날짜로 변경한 뒤 다시 실행하세요. 새 공개 CA를 휴대폰에 설치해야 합니다.")
  }
  return files
}

async function main() {
  const tls = prepareMobileHttps()
  if (tls.ca) {
    const fingerprint = new X509Certificate(fs.readFileSync(tls.ca)).fingerprint256
    console.log("휴대폰에 설치할 공개 CA 인증서  " + tls.ca)
    console.log("공개 CA SHA-256  " + fingerprint)
  }
  process.env.RECEIPTS_DEV_TLS_CERT = tls.cert
  process.env.RECEIPTS_DEV_TLS_KEY = tls.key
  await require("./dev.cjs").main()
}

module.exports = { prepareMobileHttps }
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
