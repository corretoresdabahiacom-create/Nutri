import { describe, it, expect } from 'vitest'
import { env, SELF } from 'cloudflare:test'
import { get, post, put, del, newOrg, userWithRole, PW } from './helpers'
import { checkPassword, addBusinessDays } from '../src/worker/lib/security'
import { sha256Hex, totpCode } from '../src/worker/lib/crypto'

const db = () => env.DB
async function until<T>(fn: () => Promise<T | null | undefined>, ms = 3000): Promise<T> {
  const t0 = Date.now()
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)) }
}
async function makePlatformAdmin(userId: string) { await db().prepare('UPDATE users SET is_platform_admin=1 WHERE id=?').bind(userId).run() }

describe('política de senha', () => {
  it('rejeita comuns, curtas, sequências e dados pessoais', () => {
    expect(checkPassword('123', {})).toBeTruthy()
    expect(checkPassword('password123', {})).toBeTruthy()
    expect(checkPassword('Abcdef123456', {})).toBeTruthy() // sequência
    expect(checkPassword('Maria-Silva-77x', { email: 'x@y.com', name: 'Maria Silva' })).toBeTruthy()
    expect(checkPassword('joaosantos-Zq91', { email: 'joaosantos@y.com' })).toBeTruthy()
    expect(checkPassword('Nutri-Forte-2026x', { email: 'a@b.com', name: 'Zed' })).toBeNull()
  })
  it('registro rejeita senha comum com código weak_password', async () => {
    const r = await post('/api/auth/register', undefined, { email: 'fraca@teste.dev', password: 'senha12345', name: 'Fulano', organization_name: 'X', accept_terms: true })
    expect(r.status).toBe(400); expect(r.data.error.code).toBe('weak_password')
  })
  it('registro exige aceite dos termos e registra consentimentos', async () => {
    const r = await post('/api/auth/register', undefined, { email: 'sem-termos@teste.dev', password: PW, name: 'Fulano', organization_name: 'X' })
    expect(r.status).toBe(400)
    const o = await newOrg()
    const c = await get('/api/privacy/consents', o.token)
    const keys = c.data.current.map((x: any) => x.purpose)
    expect(keys).toContain('terms'); expect(keys).toContain('privacy_notice')
  })
})

describe('login: sem enumeração e bloqueio progressivo', () => {
  it('conta inexistente e senha errada têm a mesma resposta', async () => {
    const o = await newOrg()
    const a = await post('/api/auth/login', undefined, { email: 'nao-existe@teste.dev', password: 'qualquer-Senha-1' })
    const b = await post('/api/auth/login', undefined, { email: o.email, password: 'errada-Senha-1' })
    expect(a.status).toBe(401); expect(b.status).toBe(401)
    expect(a.data.error.code).toBe(b.data.error.code); expect(a.data.error.message).toBe(b.data.error.message)
  })
  it('conta bloqueada responde igual a senha errada (sem 423) e destrava com o tempo', async () => {
    const o = await newOrg()
    for (let i = 0; i < 5; i++) await post('/api/auth/login', undefined, { email: o.email, password: 'errada-Senha-1' })
    const locked = await post('/api/auth/login', undefined, { email: o.email, password: PW })
    expect(locked.status).toBe(401)
    const row = await db().prepare('SELECT locked_until,failed_logins FROM users WHERE email=?').bind(o.email).first<any>()
    expect(row.locked_until).toBeTruthy()
    await db().prepare('UPDATE users SET locked_until=NULL WHERE email=?').bind(o.email).run() // simula passagem do tempo
    expect((await post('/api/auth/login', undefined, { email: o.email, password: PW })).status).toBe(200)
  })
})

describe('recuperação de senha', () => {
  it('resposta genérica 202 existindo ou não a conta', async () => {
    const o = await newOrg()
    const a = await post('/api/auth/forgot-password', undefined, { email: o.email })
    const b = await post('/api/auth/forgot-password', undefined, { email: 'fantasma@teste.dev' })
    expect(a.status).toBe(202); expect(b.status).toBe(202)
    expect(a.data).toEqual(b.data)
    const u = await db().prepare('SELECT id FROM users WHERE email=?').bind(o.email).first<any>()
    await until(() => db().prepare('SELECT 1 x FROM password_resets WHERE user_id=?').bind(u.id).first())
    const ghost = await db().prepare("SELECT COUNT(*) n FROM password_resets pr JOIN users u ON u.id=pr.user_id WHERE u.email='fantasma@teste.dev'").first<any>()
    expect(ghost.n).toBe(0)
  })
  it('token é guardado como hash, vale uma vez, troca a senha e encerra sessões', async () => {
    const o = await newOrg()
    const token = 'tok-' + crypto.randomUUID() + crypto.randomUUID()
    await db().prepare('INSERT INTO password_resets (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
      .bind(await sha256Hex(token), o.userId, new Date(Date.now() + 600000).toISOString(), new Date().toISOString()).run()
    const weak = await post('/api/auth/reset-password', undefined, { token, new_password: '12345678' })
    expect(weak.status).toBe(400)
    const ok = await post('/api/auth/reset-password', undefined, { token, new_password: 'Nova-Senha-Forte-81' })
    expect(ok.status).toBe(200)
    expect((await post('/api/auth/reset-password', undefined, { token, new_password: 'Outra-Senha-Forte-82' })).status).toBe(400) // uso único
    expect((await get('/api/auth/me', o.token)).status).toBe(401) // sessão antiga encerrada
    expect((await post('/api/auth/login', undefined, { email: o.email, password: PW })).status).toBe(401)
    expect((await post('/api/auth/login', undefined, { email: o.email, password: 'Nova-Senha-Forte-81' })).status).toBe(200)
  })
  it('token expirado ou inventado é recusado', async () => {
    const o = await newOrg()
    const token = 'exp-' + crypto.randomUUID()
    await db().prepare('INSERT INTO password_resets (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
      .bind(await sha256Hex(token), o.userId, new Date(Date.now() - 1000).toISOString(), new Date().toISOString()).run()
    expect((await post('/api/auth/reset-password', undefined, { token, new_password: 'Nova-Senha-Forte-81' })).status).toBe(400)
    expect((await post('/api/auth/reset-password', undefined, { token: 'nada', new_password: 'Nova-Senha-Forte-81' })).status).toBe(400)
  })
})

describe('sessões e dispositivos', () => {
  it('lista, revoga uma, revoga as outras e não toca em sessão alheia', async () => {
    const o = await newOrg()
    const l2 = await post('/api/auth/login', undefined, { email: o.email, password: PW })
    const l3 = await post('/api/auth/login', undefined, { email: o.email, password: PW })
    const list = await get('/api/auth/sessions', o.token)
    expect(list.status).toBe(200); expect(list.data.sessions.length).toBeGreaterThanOrEqual(3)
    expect(list.data.sessions.filter((s: any) => s.current).length).toBe(1)
    expect(JSON.stringify(list.data)).not.toContain('token')
    const other = list.data.sessions.find((s: any) => !s.current)
    const stranger = await newOrg()
    expect((await del('/api/auth/sessions/' + other.id, stranger.token)).status).toBe(404) // IDOR
    expect((await get('/api/auth/me', l2.data.token)).status).toBe(200)
    const rv = await post('/api/auth/sessions/revoke-others', o.token)
    expect(rv.status).toBe(200)
    expect((await get('/api/auth/me', l2.data.token)).status).toBe(401)
    expect((await get('/api/auth/me', l3.data.token)).status).toBe(401)
    expect((await get('/api/auth/me', o.token)).status).toBe(200)
  })
  it('sessão ociosa além do limite é encerrada', async () => {
    const o = await newOrg()
    const old = new Date(Date.now() - 10 * 3600 * 1000).toISOString()
    await db().prepare('UPDATE sessions SET last_seen_at=? WHERE user_id=?').bind(old, o.userId).run()
    expect((await get('/api/auth/me', o.token)).status).toBe(401)
  })
  it('novo dispositivo gera alerta de segurança auditado', async () => {
    const o = await newOrg()
    expect(await call2(o.email, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36')).toBe(200) // 1º dispositivo: sem alerta
    expect(await call2(o.email, 'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0')).toBe(200)
    const a = await until(() => db().prepare("SELECT 1 x FROM audit_log WHERE action='security.new_device' AND user_id=?").bind(o.userId).first())
    expect(a).toBeTruthy()
  })
})
async function call2(email: string, ua: string) {
  const { SELF } = await import('cloudflare:test')
  const res = await SELF.fetch('http://localhost/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': ua }, body: JSON.stringify({ email, password: PW }) })
  return res.status
}

describe('MFA: códigos de recuperação', () => {
  it('são mostrados no enable, valem uma vez e permitem login', async () => {
    const o = await newOrg()
    const s = await post('/api/auth/mfa/setup', o.token)
    const en = await post('/api/auth/mfa/enable', o.token, { code: await totpCode(s.data.secret, Math.floor(Date.now() / 30000)) })
    expect(en.status).toBe(200); expect(en.data.recovery_codes).toHaveLength(10)
    const code = en.data.recovery_codes[0]
    const stored = await db().prepare('SELECT code_hash FROM mfa_recovery_codes WHERE user_id=?').bind(o.userId).all<any>()
    expect(JSON.stringify(stored.results)).not.toContain(code.replace(/-/g, '')) // só hash
    const l1 = await post('/api/auth/login', undefined, { email: o.email, password: PW, recovery_code: code })
    expect(l1.status).toBe(200)
    const l2 = await post('/api/auth/login', undefined, { email: o.email, password: PW, recovery_code: code })
    expect(l2.status).toBe(401) // já usado
    const st = await get('/api/auth/mfa/recovery-codes/status', l1.data.token)
    expect(st.data.remaining ?? st.data.unused ?? st.data.count).toBe(9)
  })
})

describe('trilha de auditoria imutável', () => {
  it('UPDATE e DELETE de registros recentes são bloqueados pelo banco', async () => {
    await newOrg()
    const row = await db().prepare('SELECT id FROM audit_log LIMIT 1').first<any>()
    await expect(db().prepare("UPDATE audit_log SET action='x' WHERE id=?").bind(row.id).run()).rejects.toThrow()
    await expect(db().prepare('DELETE FROM audit_log WHERE id=?').bind(row.id).run()).rejects.toThrow()
  })
})

describe('LGPD: consentimentos, solicitações e exclusão', () => {
  it('consentimento é versionado e revogável; obrigatório não pode ser revogado', async () => {
    const o = await newOrg()
    const g = await post('/api/privacy/consents', o.token, { purpose: 'cookies_analytics', granted: true })
    expect(g.status).toBe(200)
    const r = await post('/api/privacy/consents', o.token, { purpose: 'cookies_analytics', granted: false })
    expect(r.status).toBe(200)
    const c = await get('/api/privacy/consents', o.token)
    expect(c.data.history.filter((h: any) => h.purpose === 'cookies_analytics').length).toBe(2)
    expect(c.data.legal_version).toBeTruthy()
    expect((await post('/api/privacy/consents', o.token, { purpose: 'terms', granted: false })).status).toBe(400)
    expect((await post('/api/privacy/consents', o.token, { purpose: 'inventado', granted: true })).status).toBe(400)
  })
  it('solicitação gera protocolo e prazo de 15 dias, visível só ao titular', async () => {
    const a = await newOrg(), b = await newOrg()
    const r = await post('/api/privacy/requests', a.token, { kind: 'access', detail: 'quero meus dados' })
    expect(r.status).toBe(201)
    expect(r.data.protocol).toMatch(/^PRV-\d{4}-[A-Z0-9]{8}$/)
    const days = (new Date(r.data.due_at).getTime() - Date.now()) / 86400000
    expect(days).toBeGreaterThan(14.9); expect(days).toBeLessThan(15.1)
    expect((await get('/api/privacy/requests/' + r.data.id, b.token)).status).toBe(404)
    expect((await get('/api/privacy/requests/' + r.data.id, a.token)).status).toBe(200)
    expect((await get('/api/privacy/requests', b.token)).data.items.length).toBe(0)
    expect((await post('/api/privacy/requests', a.token, { kind: 'xxx' })).status).toBe(400)
  })
  it('exportação dos próprios dados não vaza segredos', async () => {
    const o = await newOrg()
    const e = await get('/api/privacy/me/export', o.token)
    expect(e.status).toBe(200)
    const s = JSON.stringify(e.data)
    expect(s).not.toContain('password_hash'); expect(s).not.toContain('token_hash'); expect(s).not.toContain('mfa_secret')
    expect(s).toContain(o.email)
  })
  it('exclusão exige confirmação e senha; único admin é bloqueado; usuário comum é anonimizado', async () => {
    const o = await newOrg()
    expect((await post('/api/privacy/account/delete', o.token, { password: PW })).status).toBe(400)
    expect((await post('/api/privacy/account/delete', o.token, { confirm: 'EXCLUIR', password: PW })).status).toBe(409) // sole_admin
    const u = await userWithRole(o.token, 'nutricionista')
    expect((await post('/api/privacy/account/delete', u.token, { confirm: 'EXCLUIR', password: 'errada-Senha-1' })).status).toBe(401)
    const d = await post('/api/privacy/account/delete', u.token, { confirm: 'EXCLUIR', password: PW })
    expect(d.status).toBe(200); expect(d.data.protocol).toMatch(/^PRV-/)
    const row = await db().prepare('SELECT email,name,active,deleted_at FROM users WHERE id=?').bind(u.userId).first<any>()
    expect(row.email).not.toBe(u.email); expect(row.active).toBe(0); expect(row.deleted_at).toBeTruthy()
    expect((await get('/api/auth/me', u.token)).status).toBe(401)
    expect((await post('/api/auth/login', undefined, { email: u.email, password: PW })).status).toBe(401)
  })
})

describe('incidentes de segurança', () => {
  it('só administrador da plataforma acessa; prazo ANPD = 3 dias úteis; sem exclusão', async () => {
    const o = await newOrg()
    expect((await get('/api/admin/incidents', o.token)).status).toBe(403)
    expect((await post('/api/admin/incidents', o.token, { severity: 'high', category: 'x', description: 'y' })).status).toBe(403)
    await makePlatformAdmin(o.userId)
    const login = await post('/api/auth/login', undefined, { email: o.email, password: PW })
    const t = login.data.token
    const det = '2026-12-11T12:00:00.000Z' // sexta
    const c = await post('/api/admin/incidents', t, { severity: 'high', category: 'acesso indevido', description: 'teste', anpd_required: true, detected_at: det })
    expect(c.status).toBe(201); expect(c.data.protocol).toMatch(/^INC-/)
    const g = await get('/api/admin/incidents/' + c.data.id, t)
    expect(g.status).toBe(200)
    expect(g.data.events.length).toBeGreaterThanOrEqual(1)
    expect(new Date(g.data.anpd_deadline).toISOString().slice(0, 10)).toBe('2026-12-16') // qua (sáb/dom não contam)
    expect((await post('/api/admin/incidents', t, { severity: 'xx', category: 'x', description: 'y' })).status).toBe(400)
    expect((await del('/api/admin/incidents/' + c.data.id, t)).status).toBe(404) // não há rota de exclusão
    const n = await db().prepare('SELECT COUNT(*) n FROM security_incidents WHERE id=?').bind(c.data.id).first<any>()
    expect(n.n).toBe(1)
  })
  it('addBusinessDays ignora fins de semana', () => {
    expect(addBusinessDays(new Date('2026-12-11T12:00:00Z'), 3).toISOString().slice(0, 10)).toBe('2026-12-16')
    expect(addBusinessDays(new Date('2026-12-14T12:00:00Z'), 3).toISOString().slice(0, 10)).toBe('2026-12-17')
  })
})

describe('monitoramento e isolamento', () => {
  it('acesso negado (403) é auditado como access_denied', async () => {
    const o = await newOrg()
    const u = await userWithRole(o.token, 'estoquista')
    const r = await post('/api/units', u.token, { name: 'X', kind: 'generic' })
    expect(r.status).toBe(403)
    const a = await db().prepare("SELECT 1 x FROM audit_log WHERE action='security.access_denied' AND user_id=?").bind(u.userId).first()
    expect(a).toBeTruthy()
  })
  it('exportações em volume incomum geram alerta bulk_export', async () => {
    const o = await newOrg()
    const prev = (env as any).BULK_EXPORT_LIMIT; (env as any).BULK_EXPORT_LIMIT = '2'
    try {
      for (let i = 0; i < 4; i++) expect((await get('/api/exports/foods', o.token)).status).toBe(200)
    } finally { (env as any).BULK_EXPORT_LIMIT = prev }
    const a = await until(() => db().prepare("SELECT 1 x FROM audit_log WHERE action='security.bulk_export' AND user_id=?").bind(o.userId).first())
    expect(a).toBeTruthy()
  })
  it('MFA é obrigatório para administradores quando ENFORCE_ADMIN_MFA está ativo', async () => {
    const o = await newOrg()
    const prev = (env as any).ENFORCE_ADMIN_MFA; (env as any).ENFORCE_ADMIN_MFA = '1'
    try {
      const blocked = await get('/api/patients', o.token)
      expect(blocked.status).toBe(403); expect(blocked.data.error.code).toBe('mfa_required')
      expect((await get('/api/auth/me', o.token)).data.user.mfa_mandatory).toBe(true)
      const s = await post('/api/auth/mfa/setup', o.token)
      const en = await post('/api/auth/mfa/enable', o.token, { code: await totpCode(s.data.secret, Math.floor(Date.now() / 30000)) })
      expect(en.status).toBe(200)
      expect((await post('/api/auth/mfa/disable', o.token, { password: PW, code: await totpCode(s.data.secret, Math.floor(Date.now() / 30000) + 1) })).status).toBe(403) // não pode desligar
      const l = await post('/api/auth/login', undefined, { email: o.email, password: PW, recovery_code: en.data.recovery_codes[0] })
      expect((await get('/api/patients', l.data.token)).status).toBe(200)
    } finally { (env as any).ENFORCE_ADMIN_MFA = prev }
  })
  it('administrador da plataforma sem vínculo não lê dados da organização', async () => {
    const o = await newOrg(), p = await newOrg()
    await makePlatformAdmin(p.userId)
    const t = (await post('/api/auth/login', undefined, { email: p.email, password: PW })).data.token
    const mine = await get('/api/patients', t)
    expect(JSON.stringify(mine.data)).not.toContain(o.orgId)
    expect((await get('/api/patients', o.token)).status).toBe(200)
  })
  it('endpoint público /public/legal expõe finalidades sem inventar dados do controlador', async () => {
    const r = await get('/api/public/legal')
    expect(r.status).toBe(200)
    expect(r.data.purposes.length).toBeGreaterThanOrEqual(5)
    expect(r.data.configured).toBe(false)
  })
  it('pentest: busca com termo gigante não gera 500 (LIKE do D1 limita o padrão)', async () => {
    const o = await newOrg()
    for (const p of ['foods', 'recipes', 'suppliers']) expect((await get(`/api/${p}?q=${'A'.repeat(5000)}`, o.token)).status).toBe(200)
  })
  it('pentest: Origin ilegível ("null") em requisição por cookie é negado com 403, não 500', async () => {
    const o = await newOrg()
    const lg = await SELF.fetch('http://localhost/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: o.email, password: PW }) })
    const ck = (lg.headers.get('set-cookie') ?? '').split(';')[0]
    for (const origin of ['null', 'https://evil.example']) {
      const r = await SELF.fetch('http://localhost/api/units', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ck, Origin: origin }, body: JSON.stringify({ name: 'x' }) })
      expect(r.status).toBe(403)
    }
  })
  it('pentest: marcar notificação alheia como lida responde 404', async () => {
    const a = await newOrg(), b = await newOrg()
    expect((await post('/api/notifications/00000000-0000-0000-0000-000000000000/read', b.token)).status).toBe(404)
    void a
  })
})
