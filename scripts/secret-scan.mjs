// Varredura simples de segredos nos arquivos versionados. Falha (exit 1) se achar algo. Não substitui um scanner dedicado (ex.: gitleaks).
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const RULES = [
  ['chave privada', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['token GitHub', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['chave AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['chave Resend', /\bre_[A-Za-z0-9]{20,}\b/],
  ['chave Stripe', /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ['JWT/service_role', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/],
  ['token Cloudflare', /\bCLOUDFLARE_API_TOKEN\s*[=:]\s*['"]?[A-Za-z0-9_-]{30,}/],
  ['atribuição de segredo', /\b(?:DATA_KEY|BACKUP_KEY|RESEND_API_KEY|PASSWORD|SECRET)\s*[=:]\s*['"][A-Za-z0-9+/_=-]{24,}['"]/]
]
const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter((f) => f && !/\.(png|jpg|ico|woff2?|lock)$|package-lock\.json$|^e2e-report\//.test(f))
let bad = 0
for (const f of files) {
  let t; try { t = readFileSync(f, 'utf8') } catch { continue }
  t.split('\n').forEach((l, i) => { if (l.includes('secret-scan:ignore')) return; for (const [n, re] of RULES) if (re.test(l)) { bad++; console.error(`${f}:${i + 1}: possível ${n}`) } })
}
if (['.dev.vars', '.env'].some((f) => files.includes(f))) { bad++; console.error('arquivo de segredos versionado') }
console.log(bad ? `${bad} achado(s)` : `Nenhum segredo encontrado em ${files.length} arquivos`)
process.exit(bad ? 1 : 0)
