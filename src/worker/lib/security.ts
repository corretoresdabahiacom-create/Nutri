import { type Env, nowIso, uid } from './util'
import { sha256Hex } from './crypto'

// ---------- senhas ----------
/** Senhas notoriamente comuns (PT/EN) que passariam na regra de tamanho+letras+números. Comparadas após normalização. */
const COMMON = new Set([
  'password', 'senha', 'senhas', 'senha123', 'senhaforte', 'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbn', 'zxcvbnm', 'admin', 'administrador',
  'administrator', 'root', 'letmein', 'welcome', 'bemvindo', 'iloveyou', 'eutamo', 'monkey', 'dragon', 'master', 'login', 'abc', 'abcdef', 'abcdefgh',
  'brasil', 'brazil', 'flamengo', 'corinthians', 'palmeiras', 'saopaulo', 'santos', 'gremio', 'vasco', 'cruzeiro', 'bahia', 'vitoria', 'futebol',
  'mudar', 'mudar123', 'trocar', 'teste', 'testando', 'usuario', 'user', 'guest', 'test', 'changeme', 'nutri', 'nutrivida', 'nutricao', 'nutricionista',
  'mamae', 'papai', 'amor', 'princesa', 'gatinho', 'jesus', 'deus', 'jesuscristo', 'senhor', 'familia', 'felicidade', 'liberdade', 'cavalo', 'chocolate',
  'football', 'baseball', 'sunshine', 'princess', 'superman', 'batman', 'trustno', 'passw0rd', 'p4ssw0rd', 'pa55word', 'pass', 'secret', 'segredo'
])

export function checkPassword(pw: string, ctx: { email?: string; name?: string } = {}): string | null {
  if (typeof pw !== 'string') return 'Senha inválida'
  if (pw.length < 10) return 'A senha deve ter ao menos 10 caracteres'
  if (pw.length > 256) return 'A senha pode ter no máximo 256 caracteres'
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'A senha deve conter letras e números'
  const low = pw.toLowerCase()
  const base = low.replace(/[^a-z0-9]/g, '').replace(/\d+$/, '')
  const words = base.match(/[a-z]+/g) ?? []
  if (COMMON.has(low) || COMMON.has(base) || (words.length === 1 && COMMON.has(words[0])))
    return 'Esta senha é muito comum. Escolha outra, de preferência uma frase longa'
  if (new Set(low).size <= 3) return 'A senha tem caracteres demais repetidos'
  if (/(.)\1{4,}/.test(low)) return 'A senha tem caracteres demais repetidos'
  const seq = '0123456789 abcdefghijklmnopqrstuvwxyz qwertyuiop asdfghjkl zxcvbnm'
  for (let i = 0; i + 6 <= low.length; i++) {
    const s = low.slice(i, i + 6)
    if (seq.includes(s) || seq.includes([...s].reverse().join(''))) return 'A senha contém sequência óbvia (ex.: 123456, abcdef, qwerty)'
  }
  const local = (ctx.email ?? '').split('@')[0]?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? ''
  if (local.length >= 4 && low.replace(/[^a-z0-9]/g, '').includes(local)) return 'A senha não deve conter seu e-mail'
  for (const part of (ctx.name ?? '').toLowerCase().split(/\s+/))
    if (part.length >= 4 && low.includes(part)) return 'A senha não deve conter seu nome'
  return null
}

// ---------- dispositivos ----------
export function deviceInfo(ua: string | undefined): { label: string; family: string } {
  const u = ua ?? ''
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : /curl|node|python|axios|fetch/i.test(u) ? 'Cliente de API' : 'Navegador'
  const os = /Android/.test(u) ? 'Android' : /iPhone|iPad|iOS/.test(u) ? 'iOS' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'macOS' : /Linux/.test(u) ? 'Linux' : 'sistema desconhecido'
  return { label: `${browser} em ${os}`, family: `${browser}|${os}` }
}
/** Mascara o último trecho do IP (minimização: o usuário reconhece a rede, não o endereço completo). */
export function maskIp(ip: string | null | undefined): string {
  if (!ip) return ''
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + ':…'
  const p = ip.split('.')
  return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.•` : ip
}
export async function deviceHash(userId: string, family: string) {
  return sha256Hex(`${userId}|${family}`)
}

// ---------- e-mail de plataforma (recuperação, alertas) ----------
export function mailConfigured(env: Env) {
  return !!env.RESEND_API_KEY && !!env.EMAIL_FROM
}
/** Envia e-mail transacional com as credenciais da plataforma. Nunca lança; devolve false se não configurado/falhou. */
export async function sendPlatformMail(env: Env, to: string, subject: string, text: string): Promise<boolean> {
  if (!mailConfigured(env)) return false
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text })
    })
    return r.ok
  } catch {
    return false
  }
}

// ---------- alertas de segurança ----------
export type AlertKind =
  | 'new_device' | 'password_changed' | 'password_reset' | 'mfa_enabled' | 'mfa_disabled' | 'mfa_recovery_used' | 'account_locked'
  | 'permission_change' | 'bulk_export' | 'access_denied_burst' | 'sessions_revoked' | 'account_deleted'

/**
 * Registra um alerta: auditoria (`security.<tipo>`), notificação interna ao próprio usuário e, se o e-mail de plataforma estiver
 * configurado, e-mail ao usuário. Nunca inclui senha, token ou dados clínicos.
 */
export async function securityAlert(
  env: Env,
  a: { kind: AlertKind; userId: string; orgId?: string | null; email?: string | null; title: string; body: string; ip?: string | null; notifyAdmins?: boolean }
) {
  const ts = nowIso()
  try {
    await env.DB.prepare('INSERT INTO audit_log (id,org_id,user_id,action,entity,entity_id,meta,ip,ts) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(uid(), a.orgId ?? null, a.userId, `security.${a.kind}`, 'users', a.userId, JSON.stringify({ title: a.title }), a.ip ?? null, ts).run()
    if (a.orgId) {
      await env.DB.prepare("INSERT INTO notifications (id,org_id,user_id,title,body,kind,created_at,updated_at) VALUES (?,?,?,?,?,'security',?,?)")
        .bind(uid(), a.orgId, a.userId, a.title, a.body, ts, ts).run()
      if (a.notifyAdmins) {
        const admins = (await env.DB.prepare(
          "SELECT DISTINCT m.user_id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.org_id=? AND m.active=1 AND r.key='administrador' AND m.user_id<>?"
        ).bind(a.orgId, a.userId).all<any>()).results
        for (const ad of admins)
          await env.DB.prepare("INSERT INTO notifications (id,org_id,user_id,title,body,kind,created_at,updated_at) VALUES (?,?,?,?,?,'security',?,?)")
            .bind(uid(), a.orgId, ad.user_id, a.title, a.body, ts, ts).run()
      }
    }
    if (a.email) await sendPlatformMail(env, a.email, `[NutriVida Pro] ${a.title}`, `${a.body}\n\nSe não foi você, altere sua senha e encerre as sessões em Configurações > Segurança.`)
  } catch (e) {
    console.error('alerta_falhou', e instanceof Error ? e.message : String(e))
  }
}

// ---------- prazos ----------
/** Soma dias úteis (sábado e domingo não contam; feriados não são considerados — validar com o jurídico). */
export function addBusinessDays(from: Date, n: number): Date {
  const d = new Date(from)
  let left = n
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1)
    const w = d.getUTCDay()
    if (w !== 0 && w !== 6) left--
  }
  return d
}
export function protocol(prefix: string): string {
  const b = crypto.getRandomValues(new Uint8Array(5))
  return `${prefix}-${new Date().getUTCFullYear()}-${[...b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase().slice(0, 8)}`
}
