import { Hono } from 'hono'
import {
  type AppEnv, SESSION_TTL_MS, adminMfaEnforced, audit, cookieHeader, createSession, rateLimit, SESSION_COOKIE
} from '../lib/auth'
import {
  PBKDF2_ITERATIONS, decryptValue, encryptValue, hashPassword, newTotpSecret, randomToken, sha256Hex, timingSafeEqual, verifyTotp
} from '../lib/crypto'
import { checkPassword, deviceHash, deviceInfo, maskIp, securityAlert, sendPlatformMail } from '../lib/security'
import { LEGAL_VERSION, PURPOSES } from '../lib/legal'
import { HttpError, bad, clientIp, conflict, forbidden, notFound, nowIso, readBody, uid } from '../lib/util'
import { ALL_PERMS, ROLE_TEMPLATES } from '../lib/rbac'

const lim = (env: any, k: string, d: number) => Number(env[k] ?? d) || d
export const authPublic = new Hono<AppEnv>()
export const authPrivate = new Hono<AppEnv>()

export function validatePassword(pw: unknown, ctx: { email?: string; name?: string } = {}): string {
  const err = typeof pw === 'string' ? checkPassword(pw, ctx) : 'Senha inválida'
  if (err) throw bad('weak_password', err)
  return pw as string
}
/** Mensagem única para qualquer falha de acesso: não revela se o e-mail existe, se a conta está bloqueada ou qual dado falhou. */
const GENERIC_LOGIN = 'Não foi possível realizar o acesso. Verifique suas informações ou utilize a recuperação de senha.'
const loginFail = () => new HttpError(401, 'invalid_credentials', GENERIC_LOGIN)
/** Bloqueio progressivo: 5ª falha = 1 min, depois 2, 4, 8, 16 e no máximo 30 min. */
export const lockMinutes = (fails: number) => (fails < 5 ? 0 : Math.min(30, 2 ** (fails - 5)))
const newRecoveryCodes = () => Array.from({ length: 10 }, () => { const t = randomToken(6); return `${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8, 12)}` })
const normCode = (c: string) => c.trim().toLowerCase().replace(/[^a-f0-9]/g, '')
async function storeRecoveryCodes(env: any, userId: string) {
  const codes = newRecoveryCodes(), ts = nowIso()
  const hashes = await Promise.all(codes.map((c) => sha256Hex(normCode(c))))
  await env.DB.batch([
    env.DB.prepare('DELETE FROM mfa_recovery_codes WHERE user_id=?').bind(userId),
    ...hashes.map((h) => env.DB.prepare('INSERT INTO mfa_recovery_codes (id,user_id,code_hash,created_at) VALUES (?,?,?,?)').bind(uid(), userId, h, ts))
  ])
  return codes
}
const emailOk = (e: unknown): string => {
  if (typeof e !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 200) throw bad('invalid_email', 'E-mail inválido')
  return e.toLowerCase().trim()
}

/** Cria papéis-modelo, perfis de orçamento e (se aplicável) categorias de dieta editáveis para uma organização. */
export async function bootstrapOrg(db: D1Database, orgId: string, modules: string[]): Promise<Record<string, string>> {
  const ts = nowIso()
  const roleIds: Record<string, string> = {}
  const stmts: D1PreparedStatement[] = []
  for (const r of ROLE_TEMPLATES) {
    const id = uid()
    roleIds[r.key] = id
    const perms = r.permissions.filter((p) => (ALL_PERMS as readonly string[]).includes(p))
    stmts.push(db.prepare('INSERT INTO roles (id,org_id,key,name,permissions,is_system,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)')
      .bind(id, orgId, r.key, r.name, JSON.stringify(perms), ts, ts))
  }
  const profiles = [
    ['economico', 'Econômico', 'Alimentos acessíveis, sazonais, redução de desperdício e alternativas regionais.'],
    ['intermediario', 'Intermediário', 'Equilíbrio entre variedade, qualidade e custo.'],
    ['premium', 'Premium', 'Ingredientes diferenciados, maior variedade, conveniência e produtos especiais.']
  ]
  for (const [key, name, desc] of profiles)
    stmts.push(db.prepare('INSERT INTO budget_profiles (id,org_id,key,name,description,rules,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(uid(), orgId, key, name, desc, '{}', ts, ts))
  if (modules.includes('clinical')) {
    // Categorias iniciais SEM regras clínicas: a instituição define o que cada denominação significa.
    for (const [key, name] of [['geral', 'Geral'], ['branda', 'Branda'], ['pastosa', 'Pastosa'], ['liquida', 'Líquida'], ['liquida_restrita', 'Líquida restrita'],
      ['hipossodica', 'Hipossódica'], ['hipoglicidica', 'Hipoglicídica'], ['hiperproteica', 'Hiperproteica'], ['hipoproteica', 'Hipoproteica']])
      stmts.push(db.prepare('INSERT INTO diet_types (id,org_id,key,name,description,rules,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
        .bind(uid(), orgId, key, name, 'Defina as regras desta categoria conforme o protocolo da instituição.', '{}', ts, ts))
  }
  await db.batch(stmts)
  return roleIds
}

authPublic.get('/health', (c) => c.json({ ok: true, service: 'nutrivida-pro', time: nowIso() }))

authPublic.get('/plans', async (c) => {
  const r = await c.env.DB.prepare('SELECT key,name,modules,limits FROM plans WHERE active=1 ORDER BY name').all<any>()
  return c.json({
    items: r.results.map((p) => ({ key: p.key, name: p.name, modules: JSON.parse(p.modules), limits: JSON.parse(p.limits) }))
  })
})

authPublic.post('/auth/register', async (c) => {
  const ip = clientIp(c)
  if (!(await rateLimit(c.env, `register:${ip}`, lim(c.env, 'RL_REGISTER', 10), 3600))) throw new HttpError(429, 'rate_limited', 'Muitas tentativas. Aguarde.')
  const b = await readBody(c)
  const email = emailOk(b.email)
  const name = String(b.name ?? '').trim()
  const password = validatePassword(b.password, { email, name })
  const orgName = String(b.organization_name ?? '').trim()
  if (!name || !orgName) throw bad('missing_field', 'Informe name e organization_name')
  if (b.accept_terms !== true) throw bad('terms_required', 'É necessário aceitar os Termos de Uso e declarar ciência da Política de Privacidade')
  const plan = await c.env.DB.prepare('SELECT id,modules,key FROM plans WHERE key=? AND active=1').bind(String(b.plan_key ?? 'individual')).first<any>()
  if (!plan) throw bad('invalid_plan', 'Plano inexistente')
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) throw conflict('email_in_use', 'E-mail já cadastrado')
  const ts = nowIso()
  const orgId = uid(), userId = uid()
  const pw = await hashPassword(password)
  const isAdmin = !!c.env.PLATFORM_ADMIN_EMAIL && c.env.PLATFORM_ADMIN_EMAIL.toLowerCase() === email
  const consentStmts = [['terms', true], ['privacy_notice', true], ['product_communications', b.accept_communications === true]].map(([purpose, granted]) => {
    const pu = PURPOSES[purpose as string]
    return { pu, granted: granted as boolean }
  })
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO organizations (id,name,kind,plan_id,ai_enabled,require_mfa,settings,created_at,updated_at) VALUES (?,?,?,?,0,0,?,?,?)')
      .bind(orgId, orgName, String(b.kind ?? 'generic').slice(0, 40), plan.id, '{}', ts, ts),
    c.env.DB.prepare('INSERT INTO users (id,email,name,password_hash,salt,iterations,is_platform_admin,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(userId, email, name.slice(0, 120), pw.hash, pw.salt, pw.iterations, isAdmin ? 1 : 0, ts, ts),
    c.env.DB.prepare('UPDATE users SET password_changed_at=? WHERE id=?').bind(ts, userId)
  ])
  for (const { pu, granted } of consentStmts)
    await c.env.DB.prepare('INSERT INTO consents (id,user_id,org_id,purpose,version,text,text_hash,action,method,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(uid(), userId, orgId, pu.key, LEGAL_VERSION, pu.text, await sha256Hex(pu.text), granted ? 'granted' : 'declined', 'checkbox_signup', ts).run()
  const roles = await bootstrapOrg(c.env.DB, orgId, JSON.parse(plan.modules))
  await c.env.DB.prepare('INSERT INTO memberships (id,org_id,user_id,role_id,unit_id,created_at,updated_at) VALUES (?,?,?,?,NULL,?,?)')
    .bind(uid(), orgId, userId, roles.administrador, ts, ts).run()
  const s = await createSession(c.env, userId, orgId, ip, c.req.header('User-Agent'))
  await audit({ env: c.env, auth: { orgId, userId } as any, ip }, 'register_organization', 'organizations', orgId, { plan: plan.key })
  c.header('Set-Cookie', cookieHeader(s.token))
  return c.json({ token: s.token, expires: s.expires, organization_id: orgId, user_id: userId }, 201)
})

const DUMMY_SALT = 'AAAAAAAAAAAAAAAAAAAAAA=='

authPublic.post('/auth/login', async (c) => {
  const ip = clientIp(c)
  const b = await readBody(c)
  const email = emailOk(b.email)
  if (!(await rateLimit(c.env, `login-ip:${ip}`, lim(c.env, 'RL_LOGIN_IP', 30), 600)) || !(await rateLimit(c.env, `login-email:${email}`, 10, 900)))
    throw new HttpError(429, 'rate_limited', 'Muitas tentativas. Aguarde alguns minutos.')
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first<any>()
  if (!u || !u.active) {
    await hashPassword(String(b.password ?? ''), DUMMY_SALT) // iguala o tempo de resposta
    throw loginFail()
  }
  // conta bloqueada: mesma resposta de uma senha errada (não revela o estado); a senha nem é verificada
  if (u.locked_until && u.locked_until > nowIso()) {
    await hashPassword(String(b.password ?? ''), DUMMY_SALT)
    await audit({ env: c.env, auth: { userId: u.id, orgId: null } as any, ip }, 'login_blocked_locked', 'users', u.id)
    throw loginFail()
  }
  const h = await hashPassword(String(b.password ?? ''), u.salt, u.iterations)
  if (!timingSafeEqual(h.hash, u.password_hash)) {
    const fails = (u.failed_logins ?? 0) + 1, mins = lockMinutes(fails)
    const lock = mins ? new Date(Date.now() + mins * 60_000).toISOString() : null
    await c.env.DB.prepare('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?').bind(fails, lock, u.id).run()
    await audit({ env: c.env, auth: { userId: u.id, orgId: null } as any, ip }, 'login_failed', 'users', u.id, { consecutive: fails })
    if (mins && fails === 5)
      await securityAlert(c.env, { kind: 'account_locked', userId: u.id, email: u.email, ip, title: 'Tentativas de acesso falhas na sua conta', body: 'Sua conta foi bloqueada temporariamente após várias tentativas de acesso com senha incorreta.' })
    throw loginFail()
  }
  if (u.mfa_enabled) {
    const secret = await decryptValue<string>(c.env, u.mfa_secret, `users.mfa_secret.${u.id}`)
    if (!b.totp && !b.recovery_code) throw new HttpError(401, 'mfa_required', 'Informe o código de autenticação em dois fatores')
    let okMfa = false
    if (b.recovery_code) {
      const row = await c.env.DB.prepare('SELECT id FROM mfa_recovery_codes WHERE user_id=? AND code_hash=? AND used_at IS NULL')
        .bind(u.id, await sha256Hex(normCode(String(b.recovery_code)))).first<any>()
      if (row) {
        const r = await c.env.DB.prepare('UPDATE mfa_recovery_codes SET used_at=? WHERE id=? AND used_at IS NULL').bind(nowIso(), row.id).run()
        okMfa = (r.meta.changes ?? 0) === 1 // uso único mesmo sob requisições concorrentes
        if (okMfa) await securityAlert(c.env, { kind: 'mfa_recovery_used', userId: u.id, email: u.email, ip, title: 'Código de recuperação de MFA usado', body: 'Um código de recuperação foi usado para entrar na sua conta.' })
      }
    } else okMfa = !!secret && (await verifyTotp(secret, String(b.totp)))
    if (!okMfa) {
      await audit({ env: c.env, auth: { userId: u.id, orgId: null } as any, ip }, 'mfa_failed', 'users', u.id)
      throw new HttpError(401, 'invalid_mfa', 'Código de autenticação inválido')
    }
  }
  await c.env.DB.prepare('UPDATE users SET failed_logins=0, locked_until=NULL, last_login_at=? WHERE id=?').bind(nowIso(), u.id).run()
  const orgs = (await c.env.DB.prepare(
    'SELECT DISTINCT o.id,o.name FROM memberships m JOIN organizations o ON o.id=m.org_id WHERE m.user_id=? AND m.active=1'
  ).bind(u.id).all<any>()).results
  let orgId: string | null = null
  if (b.org_id) {
    if (!orgs.some((o) => o.id === b.org_id)) throw forbidden('Você não pertence a esta organização')
    orgId = b.org_id
  } else if (orgs.length === 1) orgId = orgs[0].id
  const ua = c.req.header('User-Agent')
  const s = await createSession(c.env, u.id, orgId, ip, ua)
  await audit({ env: c.env, auth: { userId: u.id, orgId } as any, ip }, 'login', 'users', u.id)
  await trackDevice(c.env, u, orgId, ua, ip)
  c.header('Set-Cookie', cookieHeader(s.token))
  return c.json({ token: s.token, expires: s.expires, organization_id: orgId, organizations: orgs, needs_org: orgId === null && orgs.length > 1 })
})

/** Identificação proporcional do dispositivo (navegador + sistema). Primeiro acesso de um dispositivo novo gera alerta, exceto no 1º login da conta. */
async function trackDevice(env: any, u: any, orgId: string | null, ua: string | undefined, ip: string) {
  const info = deviceInfo(ua), dh = await deviceHash(u.id, info.family), ts = nowIso()
  const known = await env.DB.prepare('SELECT id FROM user_devices WHERE user_id=? AND device_hash=?').bind(u.id, dh).first()
  if (known) { await env.DB.prepare('UPDATE user_devices SET last_seen_at=? WHERE id=?').bind(ts, known.id).run(); return }
  const any = await env.DB.prepare('SELECT 1 FROM user_devices WHERE user_id=?').bind(u.id).first()
  await env.DB.prepare('INSERT INTO user_devices (id,user_id,device_hash,label,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?)').bind(uid(), u.id, dh, info.label, ts, ts).run()
  if (any) await securityAlert(env, { kind: 'new_device', userId: u.id, orgId, email: u.email, ip, title: 'Novo acesso à sua conta', body: `Detectamos um acesso por ${info.label} (rede ${maskIp(ip)}) em ${ts.slice(0, 16).replace('T', ' ')} UTC.` })
}

// ---------- recuperação de senha ----------
const RESET_TTL_MS = 30 * 60_000
authPublic.post('/auth/forgot-password', async (c) => {
  const ip = clientIp(c)
  const b = await readBody(c)
  const email = emailOk(b.email)
  if (!(await rateLimit(c.env, `forgot-ip:${ip}`, 10, 3600)) || !(await rateLimit(c.env, `forgot-email:${email}`, 3, 3600)))
    throw new HttpError(429, 'rate_limited', 'Muitas tentativas. Aguarde antes de pedir novamente.')
  const work = async () => {
    const u = await c.env.DB.prepare('SELECT id,email,active FROM users WHERE email=?').bind(email).first<any>()
    if (!u || !u.active) return
    const token = randomToken(32), ts = nowIso()
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM password_resets WHERE user_id=? AND used_at IS NULL').bind(u.id), // só o link mais recente vale
      c.env.DB.prepare('INSERT INTO password_resets (token_hash,user_id,expires_at,ip,created_at) VALUES (?,?,?,?,?)')
        .bind(await sha256Hex(token), u.id, new Date(Date.now() + RESET_TTL_MS).toISOString(), ip, ts)
    ])
    await audit({ env: c.env, auth: { userId: u.id, orgId: null } as any, ip }, 'password_reset_requested', 'users', u.id)
    const base = (c.env.APP_URL ?? new URL(c.req.url).origin).replace(/\/$/, '')
    await sendPlatformMail(c.env, u.email, 'Recuperação de senha - NutriVida Pro',
      `Recebemos um pedido para redefinir a senha da sua conta.\n\nAcesse (válido por 30 minutos e uso único):\n${base}/reset-password?token=${token}\n\nSe você não pediu, ignore esta mensagem: sua senha continua a mesma.`)
  }
  // Resposta idêntica exista ou não a conta; o trabalho roda em segundo plano para não diferenciar o tempo.
  try { c.executionCtx.waitUntil(work().catch(() => {})) } catch { await work().catch(() => {}) }
  return c.json({ ok: true, message: 'Se o e-mail estiver cadastrado, enviaremos as instruções de recuperação.' }, 202)
})

authPublic.post('/auth/reset-password', async (c) => {
  const ip = clientIp(c)
  if (!(await rateLimit(c.env, `reset-ip:${ip}`, 20, 3600))) throw new HttpError(429, 'rate_limited', 'Muitas tentativas. Aguarde.')
  const b = await readBody(c)
  const th = await sha256Hex(String(b.token ?? ''))
  const row = await c.env.DB.prepare('SELECT * FROM password_resets WHERE token_hash=?').bind(th).first<any>()
  const invalid = bad('invalid_reset_token', 'Link inválido, expirado ou já utilizado. Solicite uma nova recuperação.')
  if (!row || row.used_at || row.expires_at < nowIso()) throw invalid
  const u = await c.env.DB.prepare('SELECT id,email,name,active FROM users WHERE id=?').bind(row.user_id).first<any>()
  if (!u || !u.active) throw invalid
  const password = validatePassword(b.new_password, { email: u.email, name: u.name })
  // consome o token de forma atômica: só um pedido concorrente vence
  const used = await c.env.DB.prepare('UPDATE password_resets SET used_at=? WHERE token_hash=? AND used_at IS NULL').bind(nowIso(), th).run()
  if ((used.meta.changes ?? 0) !== 1) throw invalid
  const pw = await hashPassword(password), ts = nowIso()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash=?,salt=?,iterations=?,failed_logins=0,locked_until=NULL,password_changed_at=?,updated_at=? WHERE id=?').bind(pw.hash, pw.salt, pw.iterations, ts, ts, u.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id), // encerra todas as sessões
    c.env.DB.prepare('DELETE FROM password_resets WHERE user_id=?').bind(u.id)
  ])
  await audit({ env: c.env, auth: { userId: u.id, orgId: null } as any, ip }, 'password_reset_done', 'users', u.id)
  await securityAlert(c.env, { kind: 'password_reset', userId: u.id, email: u.email, ip, title: 'Sua senha foi redefinida', body: 'A senha da sua conta foi redefinida e todas as sessões foram encerradas.' })
  return c.json({ ok: true })
})

authPublic.post('/auth/accept-invitation', async (c) => {
  const b = await readBody(c)
  const ip = clientIp(c)
  if (!(await rateLimit(c.env, `invite:${ip}`, 20, 3600))) throw new HttpError(429, 'rate_limited', 'Muitas tentativas')
  const inv = await c.env.DB.prepare('SELECT * FROM invitations WHERE token_hash=?').bind(await sha256Hex(String(b.token ?? ''))).first<any>()
  if (!inv || inv.accepted_at || inv.expires_at < nowIso()) throw bad('invalid_invitation', 'Convite inválido ou expirado')
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(inv.email).first())
    throw conflict('email_in_use', 'Este e-mail já possui conta. Entre e aceite o convite autenticado.')
  const name = String(b.name ?? '').trim()
  if (!name) throw bad('missing_field', 'Informe o nome')
  const password = validatePassword(b.password, { email: inv.email, name })
  if (b.accept_terms !== true) throw bad('terms_required', 'É necessário aceitar os Termos de Uso e declarar ciência da Política de Privacidade')
  const ts = nowIso(), userId = uid(), pw = await hashPassword(password)
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO users (id,email,name,password_hash,salt,iterations,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(userId, inv.email, name.slice(0, 120), pw.hash, pw.salt, pw.iterations, ts, ts),
    c.env.DB.prepare('INSERT INTO memberships (id,org_id,user_id,role_id,unit_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .bind(uid(), inv.org_id, userId, inv.role_id, inv.unit_id, ts, ts),
    c.env.DB.prepare('UPDATE invitations SET accepted_at=? WHERE id=?').bind(ts, inv.id),
    c.env.DB.prepare('UPDATE users SET password_changed_at=? WHERE id=?').bind(ts, userId)
  ])
  for (const k of ['terms', 'privacy_notice'])
    await c.env.DB.prepare('INSERT INTO consents (id,user_id,org_id,purpose,version,text,text_hash,action,method,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(uid(), userId, inv.org_id, k, LEGAL_VERSION, PURPOSES[k].text, await sha256Hex(PURPOSES[k].text), 'granted', 'checkbox_invitation', ts).run()
  await audit({ env: c.env, auth: { userId, orgId: inv.org_id } as any, ip }, 'accept_invitation', 'invitations', inv.id)
  return c.json({ ok: true, user_id: userId }, 201)
})

// ---------- autenticadas ----------

authPrivate.get('/auth/me', async (c) => {
  const a = c.get('auth')
  const perms = new Set<string>()
  for (const m of a.memberships) for (const p of m.perms) perms.add(p)
  const orgs = (await c.env.DB.prepare(
    'SELECT DISTINCT o.id,o.name FROM memberships m JOIN organizations o ON o.id=m.org_id WHERE m.user_id=? AND m.active=1'
  ).bind(a.userId).all<any>()).results
  return c.json({
    user: { id: a.userId, email: a.email, name: a.name, mfa_enabled: a.mfaEnabled, is_platform_admin: a.isPlatformAdmin, mfa_mandatory: adminMfaEnforced(c.env) && (a.isPlatformAdmin || a.memberships.some((m) => m.roleKey === 'administrador')) },
    organization: a.org && { id: a.org.id, name: a.org.name, ai_enabled: a.org.aiEnabled, require_mfa: a.org.requireMfa, plan: a.org.planKey, limits: a.org.limits },
    organizations: orgs,
    modules: [...a.modules],
    permissions: [...perms].sort(),
    memberships: a.memberships.map((m) => ({ id: m.id, role: m.roleKey, unit_id: m.unitId }))
  })
})

authPrivate.post('/auth/logout', async (c) => {
  const h = c.req.header('Authorization')
  const ck = c.req.header('Cookie') ?? ''
  const token = h?.startsWith('Bearer ') ? h.slice(7).trim() : ck.split(';').map((x) => x.trim()).find((x) => x.startsWith(SESSION_COOKIE + '='))?.split('=')[1]
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256Hex(token)).run()
  c.header('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`)
  return c.json({ ok: true })
})

authPrivate.post('/auth/switch-org', async (c) => {
  const a = c.get('auth')
  const b = await readBody(c)
  const ok = await c.env.DB.prepare('SELECT 1 FROM memberships WHERE user_id=? AND org_id=? AND active=1').bind(a.userId, String(b.org_id ?? '')).first()
  if (!ok) throw forbidden('Você não pertence a esta organização')
  const s = await createSession(c.env, a.userId, b.org_id, clientIp(c), c.req.header('User-Agent'))
  c.header('Set-Cookie', cookieHeader(s.token))
  return c.json({ token: s.token, expires: s.expires, organization_id: b.org_id })
})

authPrivate.post('/auth/change-password', async (c) => {
  const a = c.get('auth')
  const b = await readBody(c)
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE id=?').bind(a.userId).first<any>()
  const h = await hashPassword(String(b.current_password ?? ''), u.salt, u.iterations)
  if (!timingSafeEqual(h.hash, u.password_hash)) throw new HttpError(401, 'invalid_credentials', 'Senha atual incorreta')
  const next = validatePassword(b.new_password, { email: u.email, name: u.name })
  if (next === b.current_password) throw bad('weak_password', 'A nova senha deve ser diferente da atual')
  const pw = await hashPassword(next), ts = nowIso()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash=?,salt=?,iterations=?,password_changed_at=?,updated_at=? WHERE id=?').bind(pw.hash, pw.salt, pw.iterations, ts, ts, a.userId),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(a.userId) // encerra todas as sessões
  ])
  await audit(c, 'change_password', 'users', a.userId)
  await securityAlert(c.env, { kind: 'password_changed', userId: a.userId, orgId: a.orgId, email: u.email, ip: clientIp(c), title: 'Sua senha foi alterada', body: 'A senha da sua conta foi alterada e todas as sessões foram encerradas.' })
  return c.json({ ok: true })
})

// ---------- sessões e dispositivos ----------
authPrivate.get('/auth/sessions', async (c) => {
  const a = c.get('auth')
  const rows = (await c.env.DB.prepare('SELECT id,ip,device_label,created_at,last_seen_at,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC').bind(a.userId, nowIso()).all<any>()).results
  const devices = (await c.env.DB.prepare('SELECT id,label,first_seen_at,last_seen_at FROM user_devices WHERE user_id=? ORDER BY last_seen_at DESC').bind(a.userId).all<any>()).results
  return c.json({
    sessions: rows.map((r) => ({ id: r.id, device: r.device_label, network: maskIp(r.ip), created_at: r.created_at, last_seen_at: r.last_seen_at, expires_at: r.expires_at, current: r.id === a.sessionId })),
    devices
  })
})
authPrivate.delete('/auth/sessions/:id', async (c) => {
  const a = c.get('auth')
  const r = await c.env.DB.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').bind(c.req.param('id'), a.userId).run() // só as próprias sessões
  if ((r.meta.changes ?? 0) === 0) throw notFound('Sessão')
  await audit(c, 'session_revoked', 'sessions', c.req.param('id'))
  return c.json({ ok: true })
})
authPrivate.post('/auth/sessions/revoke-others', async (c) => {
  const a = c.get('auth')
  const r = await c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').bind(a.userId, a.sessionId).run()
  await audit(c, 'sessions_revoked_others', 'users', a.userId, { count: r.meta.changes ?? 0 })
  await securityAlert(c.env, { kind: 'sessions_revoked', userId: a.userId, orgId: a.orgId, ip: clientIp(c), title: 'Outras sessões encerradas', body: `Você encerrou ${r.meta.changes ?? 0} outra(s) sessão(ões).` })
  return c.json({ ok: true, revoked: r.meta.changes ?? 0 })
})
authPrivate.delete('/auth/devices/:id', async (c) => {
  const a = c.get('auth')
  const r = await c.env.DB.prepare('DELETE FROM user_devices WHERE id=? AND user_id=?').bind(c.req.param('id'), a.userId).run()
  if ((r.meta.changes ?? 0) === 0) throw notFound('Dispositivo')
  return c.json({ ok: true })
})

// ---------- MFA ----------
authPrivate.post('/auth/mfa/setup', async (c) => {
  const a = c.get('auth')
  if (a.mfaEnabled) throw conflict('mfa_already_enabled', 'MFA já está ativo')
  const secret = newTotpSecret()
  await c.env.DB.prepare('UPDATE users SET mfa_secret=? WHERE id=?').bind(await encryptValue(c.env, secret, `users.mfa_secret.${a.userId}`), a.userId).run()
  return c.json({ secret, otpauth_url: `otpauth://totp/NutriVidaPro:${encodeURIComponent(a.email)}?secret=${secret}&issuer=NutriVidaPro&digits=6&period=30` })
})
authPrivate.post('/auth/mfa/enable', async (c) => {
  const a = c.get('auth')
  const b = await readBody(c)
  const u = await c.env.DB.prepare('SELECT mfa_secret FROM users WHERE id=?').bind(a.userId).first<any>()
  const secret = await decryptValue<string>(c.env, u?.mfa_secret, `users.mfa_secret.${a.userId}`)
  if (!secret) throw bad('mfa_not_setup', 'Execute /auth/mfa/setup primeiro')
  if (!(await verifyTotp(secret, String(b.code ?? '')))) throw bad('invalid_mfa', 'Código inválido')
  await c.env.DB.prepare('UPDATE users SET mfa_enabled=1 WHERE id=?').bind(a.userId).run()
  const recovery_codes = await storeRecoveryCodes(c.env, a.userId)
  await audit(c, 'mfa_enabled', 'users', a.userId)
  await securityAlert(c.env, { kind: 'mfa_enabled', userId: a.userId, orgId: a.orgId, email: a.email, ip: clientIp(c), title: 'MFA ativado', body: 'A autenticação em dois fatores foi ativada na sua conta.' })
  // exibidos uma única vez: só o hash fica guardado
  return c.json({ ok: true, recovery_codes })
})
authPrivate.post('/auth/mfa/recovery-codes', async (c) => {
  const a = c.get('auth')
  const b = await readBody(c)
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE id=?').bind(a.userId).first<any>()
  const secret = await decryptValue<string>(c.env, u.mfa_secret, `users.mfa_secret.${a.userId}`)
  const h = await hashPassword(String(b.password ?? ''), u.salt, u.iterations)
  if (!u.mfa_enabled || !timingSafeEqual(h.hash, u.password_hash) || !secret || !(await verifyTotp(secret, String(b.code ?? ''))))
    throw new HttpError(401, 'invalid_credentials', 'Senha ou código inválido')
  const recovery_codes = await storeRecoveryCodes(c.env, a.userId)
  await audit(c, 'mfa_recovery_regenerated', 'users', a.userId)
  return c.json({ recovery_codes })
})
authPrivate.get('/auth/mfa/recovery-codes/status', async (c) => {
  const r = await c.env.DB.prepare('SELECT COUNT(*) n FROM mfa_recovery_codes WHERE user_id=? AND used_at IS NULL').bind(c.get('auth').userId).first<any>()
  return c.json({ remaining: r?.n ?? 0 })
})
authPrivate.post('/auth/mfa/disable', async (c) => {
  const a = c.get('auth')
  const b = await readBody(c)
  if (a.org?.requireMfa) throw forbidden('A organização exige MFA')
  if (adminMfaEnforced(c.env) && (a.isPlatformAdmin || a.memberships.some((m) => m.roleKey === 'administrador'))) throw forbidden('Contas administrativas não podem desativar o MFA')
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE id=?').bind(a.userId).first<any>()
  const h = await hashPassword(String(b.password ?? ''), u.salt, u.iterations)
  const secret = await decryptValue<string>(c.env, u.mfa_secret, `users.mfa_secret.${a.userId}`)
  if (!timingSafeEqual(h.hash, u.password_hash) || !secret || !(await verifyTotp(secret, String(b.code ?? ''))))
    throw new HttpError(401, 'invalid_credentials', 'Senha ou código inválido')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET mfa_enabled=0, mfa_secret=NULL WHERE id=?').bind(a.userId),
    c.env.DB.prepare('DELETE FROM mfa_recovery_codes WHERE user_id=?').bind(a.userId)
  ])
  await audit(c, 'mfa_disabled', 'users', a.userId)
  await securityAlert(c.env, { kind: 'mfa_disabled', userId: a.userId, orgId: a.orgId, email: a.email, ip: clientIp(c), title: 'MFA desativado', body: 'A autenticação em dois fatores foi desativada na sua conta.' })
  return c.json({ ok: true })
})
export { SESSION_TTL_MS, PBKDF2_ITERATIONS }
