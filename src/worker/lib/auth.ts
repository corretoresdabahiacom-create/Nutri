import type { Context, MiddlewareHandler } from 'hono'
import { type Env, HttpError, clientIp, forbidden, notFound, nowIso, parseJson, uid } from './util'
import { modulesForPerm } from './rbac'
import { randomToken, sha256Hex } from './crypto'
import { deviceInfo, securityAlert } from './security'

export interface Membership {
  id: string
  roleId: string
  roleKey: string
  unitId: string | null
  /** null = todas as unidades da organização; senão, a unidade e seus descendentes */
  unitIds: Set<string> | null
  perms: Set<string>
}
export interface AuthCtx {
  userId: string
  email: string
  name: string
  orgId: string | null
  isPlatformAdmin: boolean
  mfaEnabled: boolean
  memberships: Membership[]
  modules: Set<string>
  org: { id: string; name: string; aiEnabled: boolean; requireMfa: boolean; limits: Record<string, number>; planKey: string | null } | null
  viaCookie: boolean
  sessionId: string
}
export type AppEnv = { Bindings: Env; Variables: { auth: AuthCtx } }
export type AppCtx = Context<AppEnv>

export const SESSION_COOKIE = 'nv_session'
export const SESSION_TTL_MS = 12 * 3600 * 1000

/** Ociosidade máxima da sessão (minutos). Padrão 240; configurável por SESSION_IDLE_MIN. */
export const idleMs = (env: Env) => (Number(env.SESSION_IDLE_MIN) > 0 ? Number(env.SESSION_IDLE_MIN) : 240) * 60_000

export async function createSession(env: Env, userId: string, orgId: string | null, ip: string, ua: string | undefined) {
  const token = randomToken(32), id = uid(), ts = nowIso()
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString()
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,org_id,expires_at,ip,user_agent,created_at,id,last_seen_at,device_label) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(await sha256Hex(token), userId, orgId, expires, ip, (ua ?? '').slice(0, 200), ts, id, ts, deviceInfo(ua).label)
    .run()
  return { token, expires, id }
}

export function cookieHeader(token: string, maxAgeSec = SESSION_TTL_MS / 1000) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`
}

function readToken(c: Context): { token: string; viaCookie: boolean } | null {
  const h = c.req.header('Authorization')
  if (h?.startsWith('Bearer ')) return { token: h.slice(7).trim(), viaCookie: false }
  const ck = c.req.header('Cookie')
  if (ck) {
    for (const part of ck.split(';')) {
      const [k, ...v] = part.trim().split('=')
      if (k === SESSION_COOKIE) return { token: v.join('='), viaCookie: true }
    }
  }
  return null
}

export async function loadAuth(c: Context<AppEnv>): Promise<AuthCtx | null> {
  const t = readToken(c)
  if (!t || !/^[0-9a-f]{64}$/.test(t.token)) return null
  const env = c.env
  const th = await sha256Hex(t.token)
  const s = await env.DB.prepare('SELECT id, user_id, org_id, expires_at, last_seen_at FROM sessions WHERE token_hash=?').bind(th).first<any>()
  if (!s || s.expires_at <= nowIso()) return null
  const seen = s.last_seen_at ? Date.parse(s.last_seen_at) : Date.now()
  if (Date.now() - seen > idleMs(env)) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(th).run() // sessão ociosa: encerrada
    return null
  }
  if (Date.now() - seen > 5 * 60_000) await env.DB.prepare('UPDATE sessions SET last_seen_at=? WHERE token_hash=?').bind(nowIso(), th).run()
  const u = await env.DB.prepare('SELECT id,email,name,mfa_enabled,is_platform_admin,active FROM users WHERE id=?').bind(s.user_id).first<any>()
  if (!u || !u.active) return null
  const auth: AuthCtx = {
    userId: u.id, email: u.email, name: u.name, orgId: s.org_id ?? null, isPlatformAdmin: !!u.is_platform_admin,
    mfaEnabled: !!u.mfa_enabled, memberships: [], modules: new Set(), org: null, viaCookie: t.viaCookie, sessionId: s.id ?? ''
  }
  if (s.org_id) {
    const org = await env.DB.prepare(
      'SELECT o.id,o.name,o.ai_enabled,o.require_mfa,p.key AS plan_key,p.modules,p.limits FROM organizations o LEFT JOIN plans p ON p.id=o.plan_id WHERE o.id=?'
    ).bind(s.org_id).first<any>()
    if (!org) return null
    const mods = parseJson<string[]>(org.modules, [])
    auth.modules = new Set(['core', ...mods])
    auth.org = {
      id: org.id, name: org.name, aiEnabled: !!org.ai_enabled, requireMfa: !!org.require_mfa,
      limits: parseJson(org.limits, {}), planKey: org.plan_key ?? null
    }
    const [ms, units] = await Promise.all([
      env.DB.prepare(
        'SELECT m.id,m.role_id,m.unit_id,r.key AS role_key,r.permissions FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.user_id=? AND m.org_id=? AND m.active=1'
      ).bind(u.id, s.org_id).all<any>(),
      env.DB.prepare('SELECT id,parent_unit_id FROM units WHERE org_id=?').bind(s.org_id).all<any>()
    ])
    const children = new Map<string, string[]>()
    for (const un of units.results) if (un.parent_unit_id) children.set(un.parent_unit_id, [...(children.get(un.parent_unit_id) ?? []), un.id])
    const descend = (id: string, acc: Set<string>) => {
      if (acc.has(id)) return
      acc.add(id)
      for (const ch of children.get(id) ?? []) descend(ch, acc)
    }
    for (const m of ms.results) {
      let unitIds: Set<string> | null = null
      if (m.unit_id) {
        unitIds = new Set()
        descend(m.unit_id, unitIds)
      }
      auth.memberships.push({
        id: m.id, roleId: m.role_id, roleKey: m.role_key, unitId: m.unit_id ?? null, unitIds,
        perms: new Set(parseJson<string[]>(m.permissions, []))
      })
    }
    if (auth.memberships.length === 0 && !auth.isPlatformAdmin) return null
  }
  return auth
}

export function can(a: AuthCtx, perm: string, unitId?: string | null): boolean {
  if (!a.orgId) return false
  if (!modulesForPerm(perm).some((m) => a.modules.has(m))) return false
  return a.memberships.some((m) => m.perms.has(perm) && (unitId == null || m.unitIds === null || m.unitIds.has(unitId)))
}

/** null = todas as unidades; array = somente essas; [] = nenhuma. */
export function unitScope(a: AuthCtx, perm: string): string[] | null {
  if (!a.orgId || !modulesForPerm(perm).some((m) => a.modules.has(m))) return []
  const ms = a.memberships.filter((m) => m.perms.has(perm))
  if (ms.some((m) => m.unitIds === null)) return null
  const set = new Set<string>()
  for (const m of ms) for (const id of m.unitIds ?? []) set.add(id)
  return [...set]
}
export const hasOrgWide = (a: AuthCtx, perm: string) => unitScope(a, perm) === null

export function assertCan(a: AuthCtx, perm: string, unitId?: string | null) {
  if (!can(a, perm, unitId)) throw forbidden(`Permissão necessária: ${perm}`)
}

/** Exige sessão válida, aplica CSRF para cookie e MFA obrigatório da organização. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = await loadAuth(c)
  if (!auth) throw new HttpError(401, 'unauthenticated', 'Sessão ausente ou expirada')
  if (auth.viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('Origin')
    const host = new URL(c.req.url).host
    const originHost = (() => { try { return origin ? new URL(origin).host : undefined } catch { return null } })() // Origin: null/ilegível => nega
    const ok = origin ? originHost === host : c.req.header('X-Requested-With') === 'nutrivida'
    if (!ok) throw forbidden('Origem da requisição não permitida')
  }
  const path = new URL(c.req.url).pathname
  if (!auth.mfaEnabled && !path.startsWith('/api/auth/')) {
    const privileged = auth.memberships.some((m) => [...m.perms].some((p) => p !== 'portal.self'))
    if (auth.org?.requireMfa && privileged) throw new HttpError(403, 'mfa_required', 'A organização exige MFA: ative a autenticação em dois fatores')
    // MFA obrigatório para contas privilegiadas (administrador da plataforma e administradores de organização)
    if (adminMfaEnforced(c.env) && (auth.isPlatformAdmin || auth.memberships.some((m) => m.roleKey === 'administrador')))
      throw new HttpError(403, 'mfa_required', 'Contas administrativas exigem autenticação em dois fatores: ative o MFA em Configurações > Segurança')
  }
  c.set('auth', auth)
  await next()
}

/** MFA obrigatório para administradores. Desligável só explicitamente (ENFORCE_ADMIN_MFA=0), p.ex. em testes e desenvolvimento local. */
export const adminMfaEnforced = (env: Env) => env.ENFORCE_ADMIN_MFA !== '0'

export const need = (perm: string): MiddlewareHandler<AppEnv> => async (c, next) => {
  assertCan(c.get('auth'), perm)
  await next()
}
export const needAny = (...perms: string[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const a = c.get('auth')
  if (!perms.some((p) => can(a, p))) throw forbidden(`Permissão necessária: ${perms.join(' ou ')}`)
  await next()
}
export const needPlatformAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('auth').isPlatformAdmin) throw forbidden('Somente administrador da plataforma')
  await next()
}

export async function audit(
  c: AppCtx | { env: Env; auth: AuthCtx | null; ip?: string },
  action: string, entity?: string, entityId?: string, meta: Record<string, unknown> = {}
) {
  const env = 'env' in c && 'auth' in c ? (c as any).env as Env : (c as AppCtx).env
  const auth = 'req' in c ? (c as AppCtx).get('auth') : (c as any).auth as AuthCtx | null
  const ip = 'req' in c ? clientIp(c as AppCtx) : (c as any).ip ?? null
  await env.DB.prepare('INSERT INTO audit_log (id,org_id,user_id,action,entity,entity_id,meta,ip,ts) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(uid(), auth?.orgId ?? null, auth?.userId ?? null, action, entity ?? null, entityId ?? null, JSON.stringify(meta), ip, nowIso())
    .run()
}

/** Janela fixa por chave. Retorna false quando o limite foi excedido. */
export async function rateLimit(env: Env, key: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000)
  const start = now - (now % windowSec)
  const row = await env.DB.prepare('SELECT window_start,count FROM rate_limits WHERE key=?').bind(key).first<any>()
  if (!row || row.window_start !== start) {
    await env.DB.prepare('INSERT INTO rate_limits (key,window_start,count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start,count=1')
      .bind(key, start).run()
    return true
  }
  if (row.count >= limit) return false
  await env.DB.prepare('UPDATE rate_limits SET count=count+1 WHERE key=?').bind(key).run()
  return true
}

/** Garante que a unidade pertence à organização da sessão (404 caso contrário) e que o usuário tem a permissão nela. */
export async function requireUnit(c: AppCtx, perm: string, unitId: unknown): Promise<string> {
  const id = String(unitId ?? '')
  const a = c.get('auth')
  const ok = id && (await c.env.DB.prepare('SELECT 1 FROM units WHERE id=? AND org_id=?').bind(id, a.orgId).first())
  if (!ok) throw notFound('Unidade')
  assertCan(a, perm, id)
  return id
}

/** Exportações em volume: acima do limite por hora (padrão 30), o usuário e os administradores recebem alerta (uma vez por hora). */
export async function trackBulk(c: AppCtx, what: string) {
  const a = c.get('auth'), limit = Number(c.env.BULK_EXPORT_LIMIT) > 0 ? Number(c.env.BULK_EXPORT_LIMIT) : 30
  if (await rateLimit(c.env, `bulk:${a.userId}`, limit, 3600)) return
  if (await rateLimit(c.env, `bulk-alert:${a.userId}`, 1, 3600))
    await securityAlert(c.env, { kind: 'bulk_export', userId: a.userId, orgId: a.orgId, ip: clientIp(c), notifyAdmins: true, title: 'Volume incomum de exportações',
      body: `${a.email} fez mais de ${limit} exportações/downloads em 1 hora (último: ${what}).` })
}

/** Registra negações de acesso (403) como evento de segurança e alerta em rajada (possível varredura de IDs/permissões). */
export const logDenied: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next()
  if (c.res.status !== 403) return
  const a = c.get('auth')
  if (!a) return
  await audit(c, 'security.access_denied', 'http', undefined, { method: c.req.method, path: new URL(c.req.url).pathname })
  if (!(await rateLimit(c.env, `denied:${a.userId}`, 20, 600)) && (await rateLimit(c.env, `denied-alert:${a.userId}`, 1, 3600)))
    await securityAlert(c.env, { kind: 'access_denied_burst', userId: a.userId, orgId: a.orgId, ip: clientIp(c), notifyAdmins: true, title: 'Muitas tentativas de acesso negadas',
      body: `${a.email} teve mais de 20 acessos negados em 10 minutos. Pode indicar tentativa de acessar dados de terceiros.` })
}
