import { Hono } from 'hono'
import { type AppEnv, SESSION_COOKIE, audit, needPlatformAdmin, rateLimit } from '../lib/auth'
import { hashPassword, randomToken, sha256Hex, timingSafeEqual } from '../lib/crypto'
import { LEGAL_VERSION, PURPOSES, controllerInfo } from '../lib/legal'
import { maskIp, protocol, securityAlert } from '../lib/security'
import { HttpError, bad, clientIp, conflict, notFound, nowIso, readBody, uid } from '../lib/util'

export const privacy = new Hono<AppEnv>()
/** Rotas públicas: identificação do controlador e versões dos documentos (para as páginas de privacidade, termos e cookies). */
export const privacyPublic = new Hono<AppEnv>()

privacyPublic.get('/public/legal', (c) =>
  c.json({ ...controllerInfo(c.env), purposes: Object.values(PURPOSES).map((p) => ({ key: p.key, required: p.required, basis: p.basis, title: p.title, text: p.text })) })
)

const KINDS = ['access', 'correction', 'portability', 'anonymization', 'deletion', 'information', 'sharing_info', 'revoke_consent', 'other'] as const
const STATUSES = ['received', 'in_progress', 'completed', 'denied'] as const
const DUE_DAYS = 15 // art. 19, II da LGPD: resposta completa em até 15 dias

// ---------- consentimentos ----------
async function latestConsents(c: any, userId: string) {
  const rows = (await c.env.DB.prepare('SELECT purpose,version,action,method,created_at FROM consents WHERE user_id=? ORDER BY created_at DESC, rowid DESC').bind(userId).all()).results as any[]
  const seen = new Set<string>(), current: any[] = []
  for (const r of rows) if (!seen.has(r.purpose)) { seen.add(r.purpose); current.push(r) }
  return { current, history: rows }
}
privacy.get('/privacy/consents', async (c) => {
  const { current, history } = await latestConsents(c, c.get('auth').userId)
  return c.json({ legal_version: LEGAL_VERSION, purposes: Object.values(PURPOSES), current, history })
})
privacy.post('/privacy/consents', async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  const pu = PURPOSES[String(b.purpose ?? '')]
  if (!pu) throw bad('invalid_purpose', 'Finalidade desconhecida')
  if (typeof b.granted !== 'boolean') throw bad('missing_field', 'Informe granted (true/false)')
  if (pu.required && !b.granted) throw bad('required_purpose', 'Este aceite é necessário para usar o serviço. Para encerrar o vínculo, exclua sua conta.')
  await c.env.DB.prepare('INSERT INTO consents (id,user_id,org_id,purpose,version,text,text_hash,action,method,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(uid(), a.userId, a.orgId, pu.key, LEGAL_VERSION, pu.text, await sha256Hex(pu.text), b.granted ? 'granted' : 'revoked', 'privacy_center', nowIso()).run()
  await audit(c, b.granted ? 'consent_granted' : 'consent_revoked', 'consents', pu.key)
  return c.json({ ok: true })
})

// ---------- solicitações do titular ----------
privacy.post('/privacy/requests', async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  if (!(await rateLimit(c.env, `privreq:${a.userId}`, 10, 86400))) throw new HttpError(429, 'rate_limited', 'Limite diário de solicitações atingido')
  const kind = String(b.kind ?? '')
  if (!(KINDS as readonly string[]).includes(kind)) throw bad('invalid_kind', `Tipo inválido. Aceitos: ${KINDS.join(', ')}`)
  const id = uid(), ts = nowIso(), prot = protocol('PRV'), due = new Date(Date.now() + DUE_DAYS * 86400000).toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO privacy_requests (id,protocol,user_id,org_id,kind,detail,status,due_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(id, prot, a.userId, a.orgId, kind, String(b.detail ?? '').slice(0, 2000) || null, 'received', due, ts, ts),
    c.env.DB.prepare('INSERT INTO privacy_request_events (id,request_id,actor_user_id,status,note,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), id, a.userId, 'received', 'Solicitação registrada pelo titular', ts)
  ])
  await audit(c, 'privacy_request_created', 'privacy_requests', id, { kind, protocol: prot })
  return c.json({ id, protocol: prot, due_at: due, status: 'received' }, 201)
})
privacy.get('/privacy/requests', async (c) => {
  const a = c.get('auth')
  const items = (await c.env.DB.prepare('SELECT id,protocol,kind,detail,status,due_at,resolution,resolved_at,created_at FROM privacy_requests WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(a.userId).all()).results
  return c.json({ items })
})
privacy.get('/privacy/requests/:id', async (c) => {
  const a = c.get('auth')
  const r = await c.env.DB.prepare('SELECT * FROM privacy_requests WHERE id=? AND user_id=?').bind(c.req.param('id'), a.userId).first<any>() // só as próprias
  if (!r) throw notFound('Solicitação')
  const events = (await c.env.DB.prepare('SELECT status,note,created_at FROM privacy_request_events WHERE request_id=? ORDER BY created_at').bind(r.id).all()).results
  return c.json({ ...r, events })
})

// Atendimento (controlador dos dados de conta = operador da plataforma)
privacy.get('/admin/privacy-requests', needPlatformAdmin, async (c) => {
  const st = c.req.query('status')
  const rows = (await c.env.DB.prepare(`SELECT p.id,p.protocol,p.kind,p.detail,p.status,p.due_at,p.resolution,p.resolved_at,p.created_at,u.email FROM privacy_requests p JOIN users u ON u.id=p.user_id ${st ? 'WHERE p.status=?' : ''} ORDER BY p.due_at LIMIT 300`).bind(...(st ? [st] : [])).all<any>()).results
  const now = nowIso()
  return c.json({ items: rows.map((r) => ({ ...r, overdue: !['completed', 'denied'].includes(r.status) && r.due_at < now })) })
})
privacy.put('/admin/privacy-requests/:id', needPlatformAdmin, async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  const r = await c.env.DB.prepare('SELECT * FROM privacy_requests WHERE id=?').bind(c.req.param('id')).first<any>()
  if (!r) throw notFound('Solicitação')
  if (!(STATUSES as readonly string[]).includes(String(b.status))) throw bad('invalid_status', `Status aceitos: ${STATUSES.join(', ')}`)
  const done = ['completed', 'denied'].includes(b.status), ts = nowIso()
  if (b.status === 'denied' && !String(b.resolution ?? '').trim()) throw bad('missing_field', 'Informe a justificativa da negativa')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE privacy_requests SET status=?, resolution=?, resolved_at=?, updated_at=? WHERE id=?').bind(b.status, b.resolution ? String(b.resolution).slice(0, 2000) : r.resolution, done ? ts : null, ts, r.id),
    c.env.DB.prepare('INSERT INTO privacy_request_events (id,request_id,actor_user_id,status,note,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), r.id, a.userId, b.status, b.resolution ? String(b.resolution).slice(0, 2000) : null, ts)
  ])
  await audit(c, 'privacy_request_updated', 'privacy_requests', r.id, { status: b.status })
  return c.json({ ok: true })
})

// ---------- acesso/portabilidade dos próprios dados de conta ----------
privacy.get('/privacy/me/export', async (c) => {
  const a = c.get('auth')
  const q = async (sql: string, ...p: unknown[]) => (await c.env.DB.prepare(sql).bind(...p).all<any>()).results
  const user = await c.env.DB.prepare('SELECT id,email,name,created_at,last_login_at,password_changed_at,mfa_enabled FROM users WHERE id=?').bind(a.userId).first<any>()
  const bundle = {
    generated_at: nowIso(), legal_version: LEGAL_VERSION,
    note: 'Dados da sua conta de usuário. Dados de pacientes/atletas pertencem às organizações (controladoras) e são atendidos por elas.',
    user,
    memberships: await q('SELECT m.org_id,o.name AS organization,r.key AS role,m.unit_id,m.active,m.created_at FROM memberships m JOIN organizations o ON o.id=m.org_id JOIN roles r ON r.id=m.role_id WHERE m.user_id=?', a.userId),
    consents: await q('SELECT purpose,version,action,method,text,created_at FROM consents WHERE user_id=? ORDER BY created_at', a.userId),
    privacy_requests: await q('SELECT protocol,kind,status,due_at,resolution,created_at FROM privacy_requests WHERE user_id=? ORDER BY created_at', a.userId),
    sessions: (await q('SELECT device_label,ip,created_at,last_seen_at FROM sessions WHERE user_id=?', a.userId)).map((s) => ({ device: s.device_label, network: maskIp(s.ip), created_at: s.created_at, last_seen_at: s.last_seen_at })),
    devices: await q('SELECT label,first_seen_at,last_seen_at FROM user_devices WHERE user_id=?', a.userId),
    activity_log: (await q('SELECT action,entity,ts,ip FROM audit_log WHERE user_id=? ORDER BY ts DESC LIMIT 1000', a.userId)).map((l) => ({ action: l.action, entity: l.entity, ts: l.ts, network: maskIp(l.ip) }))
  }
  await audit(c, 'privacy_export', 'users', a.userId)
  return new Response(JSON.stringify(bundle, null, 2), { headers: { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="meus-dados.json"', 'Cache-Control': 'private, no-store' } })
})

// ---------- exclusão da conta (anonimização) ----------
privacy.post('/privacy/account/delete', async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  if (b.confirm !== 'EXCLUIR') throw bad('confirmation_required', 'Envie confirm: "EXCLUIR" para confirmar')
  if (!(await rateLimit(c.env, `acctdel:${a.userId}`, 5, 3600))) throw new HttpError(429, 'rate_limited', 'Muitas tentativas')
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE id=?').bind(a.userId).first<any>()
  const h = await hashPassword(String(b.password ?? ''), u.salt, u.iterations)
  if (!timingSafeEqual(h.hash, u.password_hash)) throw new HttpError(401, 'invalid_credentials', 'Senha incorreta')
  // não deixa uma organização sem administrador
  const adminOrgs = (await c.env.DB.prepare("SELECT m.org_id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.user_id=? AND m.active=1 AND r.key='administrador'").bind(a.userId).all<any>()).results
  for (const o of adminOrgs) {
    const others = await c.env.DB.prepare("SELECT 1 FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.org_id=? AND m.active=1 AND r.key='administrador' AND m.user_id<>?").bind(o.org_id, a.userId).first()
    if (!others) throw conflict('sole_admin', 'Você é o único administrador de uma organização. Transfira a administração ou solicite o encerramento da organização antes de excluir a conta.')
  }
  const ts = nowIso(), prot = protocol('PRV'), rid = uid(), ghost = `removido+${a.userId.slice(0, 8)}@invalid.local`
  const junk = await hashPassword(randomToken(32))
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET email=?, name='Usuário removido', password_hash=?, salt=?, iterations=?, mfa_secret=NULL, mfa_enabled=0, active=0, failed_logins=0, locked_until=NULL, deleted_at=?, updated_at=? WHERE id=?").bind(ghost, junk.hash, junk.salt, junk.iterations, ts, ts, a.userId),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(a.userId),
    c.env.DB.prepare('DELETE FROM user_devices WHERE user_id=?').bind(a.userId),
    c.env.DB.prepare('DELETE FROM password_resets WHERE user_id=?').bind(a.userId),
    c.env.DB.prepare('DELETE FROM mfa_recovery_codes WHERE user_id=?').bind(a.userId),
    c.env.DB.prepare('DELETE FROM notifications WHERE user_id=?').bind(a.userId),
    c.env.DB.prepare('UPDATE memberships SET active=0, updated_at=? WHERE user_id=?').bind(ts, a.userId),
    c.env.DB.prepare('UPDATE professionals SET display_name=NULL, council=NULL, council_number=NULL, specialty=NULL, notes=NULL, updated_at=? WHERE user_id=?').bind(ts, a.userId),
    c.env.DB.prepare('INSERT INTO privacy_requests (id,protocol,user_id,org_id,kind,detail,status,due_at,resolution,resolved_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(rid, prot, a.userId, a.orgId, 'deletion', 'Exclusão pelo próprio titular', 'completed', ts, 'Conta anonimizada e acessos revogados. Registros de auditoria, aceites e dados clínicos de pacientes (de responsabilidade das organizações) são mantidos conforme obrigações legais.', ts, ts, ts)
  ])
  await audit({ env: c.env, auth: { userId: a.userId, orgId: a.orgId } as any, ip: clientIp(c) }, 'account_deleted', 'users', a.userId, { protocol: prot })
  c.header('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`)
  // confirmação ao e-mail original (antes anonimizado só no banco)
  await securityAlert(c.env, { kind: 'account_deleted', userId: a.userId, email: a.email, ip: clientIp(c), title: 'Conta excluída', body: `Sua conta foi excluída (protocolo ${prot}).` })
  return c.json({ ok: true, protocol: prot })
})
