import { Hono } from 'hono'
import { type AppEnv, audit, needPlatformAdmin } from '../lib/auth'
import { addBusinessDays, protocol } from '../lib/security'
import { bad, notFound, nowIso, readBody, uid } from '../lib/util'

/**
 * Registro de incidentes de segurança. Somente administrador da plataforma (com MFA). Sem exclusão: a retenção mínima é de 5 anos
 * (Res. CD/ANPD nº 15/2024). O prazo de 3 dias úteis para comunicar a ANPD conta do conhecimento do incidente; esta tela não envia
 * comunicação alguma — a decisão e o envio são do encarregado/jurídico.
 */
export const incidents = new Hono<AppEnv>()
incidents.use('/admin/incidents*', needPlatformAdmin)

const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const
const STATUSES = ['open', 'contained', 'investigating', 'resolved'] as const

const view = (r: any) => ({ ...r, anpd_required: !!r.anpd_required, overdue: !!r.anpd_required && !r.anpd_notified_at && !!r.anpd_deadline && r.anpd_deadline < nowIso() })

incidents.get('/admin/incidents', async (c) => {
  const rows = (await c.env.DB.prepare('SELECT * FROM security_incidents ORDER BY detected_at DESC LIMIT 300').all()).results
  return c.json({ items: rows.map(view) })
})
incidents.post('/admin/incidents', async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  const severity = String(b.severity ?? ''), description = String(b.description ?? '').trim(), category = String(b.category ?? '').trim()
  if (!(SEVERITIES as readonly string[]).includes(severity)) throw bad('invalid_severity', `Gravidade: ${SEVERITIES.join(', ')}`)
  if (!description || !category) throw bad('missing_field', 'Informe category e description')
  const detected = b.detected_at ? new Date(String(b.detected_at)) : new Date()
  if (isNaN(detected.getTime())) throw bad('invalid_date', 'detected_at inválido')
  if (b.org_id && !(await c.env.DB.prepare('SELECT 1 FROM organizations WHERE id=?').bind(String(b.org_id)).first())) throw notFound('Organização')
  const anpd = b.anpd_required === true
  const id = uid(), ts = nowIso(), prot = protocol('INC')
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO security_incidents (id,protocol,org_id,detected_at,severity,status,category,description,data_affected,subjects_estimate,containment,anpd_required,anpd_deadline,retain_until,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, prot, b.org_id ? String(b.org_id) : null, detected.toISOString(), severity, 'open', category.slice(0, 80), description.slice(0, 4000), b.data_affected ? String(b.data_affected).slice(0, 1000) : null,
        Number.isFinite(Number(b.subjects_estimate)) && b.subjects_estimate !== undefined ? Number(b.subjects_estimate) : null, b.containment ? String(b.containment).slice(0, 2000) : null,
        anpd ? 1 : 0, anpd ? addBusinessDays(detected, 3).toISOString() : null, new Date(Date.now() + 5 * 365.25 * 86400000).toISOString(), a.userId, ts, ts),
    c.env.DB.prepare('INSERT INTO security_incident_events (id,incident_id,actor_user_id,kind,note,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), id, a.userId, 'opened', 'Incidente registrado', ts)
  ])
  await audit(c, 'incident_opened', 'security_incidents', id, { protocol: prot, severity })
  return c.json({ id, protocol: prot }, 201)
})
incidents.get('/admin/incidents/:id', async (c) => {
  const r = await c.env.DB.prepare('SELECT * FROM security_incidents WHERE id=?').bind(c.req.param('id')).first<any>()
  if (!r) throw notFound('Incidente')
  const events = (await c.env.DB.prepare('SELECT kind,note,actor_user_id,created_at FROM security_incident_events WHERE incident_id=? ORDER BY created_at').bind(r.id).all()).results
  return c.json({ ...view(r), events })
})
incidents.put('/admin/incidents/:id', async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  const r = await c.env.DB.prepare('SELECT * FROM security_incidents WHERE id=?').bind(c.req.param('id')).first<any>()
  if (!r) throw notFound('Incidente')
  const sets: string[] = [], vals: unknown[] = [], notes: string[] = []
  const set = (col: string, v: unknown, note?: string) => { sets.push(`${col}=?`); vals.push(v); if (note) notes.push(note) }
  if (b.status !== undefined) {
    if (!(STATUSES as readonly string[]).includes(String(b.status))) throw bad('invalid_status', `Status: ${STATUSES.join(', ')}`)
    set('status', b.status, `Status: ${b.status}`)
    if (b.status === 'resolved') set('resolved_at', nowIso())
  }
  if (b.severity !== undefined) {
    if (!(SEVERITIES as readonly string[]).includes(String(b.severity))) throw bad('invalid_severity', `Gravidade: ${SEVERITIES.join(', ')}`)
    set('severity', b.severity, `Gravidade: ${b.severity}`)
  }
  for (const k of ['containment', 'root_cause', 'data_affected'] as const) if (b[k] !== undefined) set(k, String(b[k]).slice(0, 2000), `${k} atualizado`)
  if (b.subjects_estimate !== undefined) set('subjects_estimate', Number(b.subjects_estimate))
  if (b.anpd_required !== undefined) {
    set('anpd_required', b.anpd_required ? 1 : 0, `Comunicação à ANPD ${b.anpd_required ? 'exigida' : 'não exigida'}`)
    set('anpd_deadline', b.anpd_required ? addBusinessDays(new Date(r.detected_at), 3).toISOString() : null)
  }
  if (b.anpd_notified_at !== undefined) set('anpd_notified_at', b.anpd_notified_at ? new Date(String(b.anpd_notified_at)).toISOString() : null, 'ANPD comunicada')
  if (b.subjects_notified_at !== undefined) set('subjects_notified_at', b.subjects_notified_at ? new Date(String(b.subjects_notified_at)).toISOString() : null, 'Titulares comunicados')
  if (!sets.length) throw bad('nothing_to_update', 'Nenhum campo para atualizar')
  const ts = nowIso()
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE security_incidents SET ${sets.join(', ')}, updated_at=? WHERE id=?`).bind(...vals, ts, r.id),
    c.env.DB.prepare('INSERT INTO security_incident_events (id,incident_id,actor_user_id,kind,note,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), r.id, a.userId, 'update', notes.join('; ') || 'Atualizado', ts)
  ])
  await audit(c, 'incident_updated', 'security_incidents', r.id)
  return c.json({ ok: true })
})
incidents.post('/admin/incidents/:id/events', async (c) => {
  const a = c.get('auth'), b = await readBody(c)
  const r = await c.env.DB.prepare('SELECT id FROM security_incidents WHERE id=?').bind(c.req.param('id')).first<any>()
  if (!r) throw notFound('Incidente')
  const note = String(b.note ?? '').trim()
  if (!note) throw bad('missing_field', 'Informe note')
  await c.env.DB.prepare('INSERT INTO security_incident_events (id,incident_id,actor_user_id,kind,note,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), r.id, a.userId, 'note', note.slice(0, 2000), nowIso()).run()
  return c.json({ ok: true }, 201)
})
