import { useState } from 'react'
import { get, post, put } from '../api'
import { Badge, Err, Page, useLoad } from '../ui'

const SEV = ['low', 'medium', 'high', 'critical'], ST = ['open', 'contained', 'investigating', 'resolved']
const SEVPT: Record<string, string> = { low: 'baixa', medium: 'média', high: 'alta', critical: 'crítica' }
const STPT: Record<string, string> = { open: 'aberto', contained: 'contido', investigating: 'em investigação', resolved: 'resolvido' }
const dt = (s?: string) => (s ? String(s).slice(0, 16).replace('T', ' ') : '—')

/** Somente administrador da plataforma. O sistema NÃO envia comunicação à ANPD ou a titulares: apenas registra, calcula prazos e lembra. */
export function AdminSecurity() {
  const [err, setErr] = useState<unknown>(null), [msg, setMsg] = useState('')
  const inc = useLoad(() => get('/admin/incidents'), []), prv = useLoad(() => get('/admin/privacy-requests'), [])
  const [f, setF] = useState({ severity: 'medium', category: '', description: '', data_affected: '', subjects_estimate: '', containment: '', anpd_required: false })
  const [sel, setSel] = useState<any>(null), [note, setNote] = useState('')
  const run = async (fn: () => Promise<any>, ok: string) => { setErr(null); setMsg(''); try { const r = await fn(); setMsg(ok); inc.reload(); prv.reload(); return r } catch (x) { setErr(x) } }
  const open = async (id: string) => setSel(await get('/admin/incidents/' + id))
  return (
    <Page title="Incidentes e solicitações de titulares">
      <Err e={err} />{msg && <div className="okmsg" role="status">{msg}</div>}
      <div className="warnbox"><b>Prazo ANPD:</b> quando o incidente puder acarretar risco ou dano relevante, a comunicação à ANPD e aos titulares deve ocorrer em até <b>3 dias úteis</b> do conhecimento (Res. CD/ANPD nº 15/2024). Esta tela registra e calcula o prazo (sábados e domingos não contam; feriados <b>não</b> são considerados). A decisão e o envio são do encarregado/jurídico — nada é enviado automaticamente. Registros são mantidos por no mínimo 5 anos e não podem ser excluídos. Roteiro: docs/INCIDENTES.md.</div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Registrar incidente</h2>
        <form onSubmit={async (e) => { e.preventDefault(); const r = await run(() => post('/admin/incidents', { ...f, subjects_estimate: f.subjects_estimate === '' ? undefined : Number(f.subjects_estimate) }), 'Incidente registrado'); if (r) setF({ ...f, category: '', description: '', data_affected: '', subjects_estimate: '', containment: '', anpd_required: false }) }}>
          <div className="row"><div className="field"><label>Gravidade</label><select value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{SEV.map((s) => <option key={s} value={s}>{SEVPT[s]}</option>)}</select></div>
            <div className="field"><label>Categoria</label><input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} required placeholder="ex.: acesso indevido" /></div>
            <div className="field"><label>Titulares afetados (estimativa)</label><input type="number" min={0} value={f.subjects_estimate} onChange={(e) => setF({ ...f, subjects_estimate: e.target.value })} /></div></div>
          <div className="field"><label>Descrição</label><textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required /></div>
          <div className="field"><label>Dados afetados</label><input value={f.data_affected} onChange={(e) => setF({ ...f, data_affected: e.target.value })} /></div>
          <div className="field"><label>Contenção adotada</label><input value={f.containment} onChange={(e) => setF({ ...f, containment: e.target.value })} /></div>
          <label className="chk"><input type="checkbox" checked={f.anpd_required} onChange={(e) => setF({ ...f, anpd_required: e.target.checked })} /> Pode acarretar risco ou dano relevante aos titulares (exige comunicação à ANPD — calcula o prazo)</label>
          <button type="submit">Registrar</button></form></div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Incidentes</h2>
        <div className="tw"><table><thead><tr><th>Protocolo</th><th>Detectado</th><th>Gravidade</th><th>Status</th><th>Prazo ANPD</th><th /></tr></thead><tbody>{(inc.data?.items ?? []).map((i: any) => <tr key={i.id}><td><code>{i.protocol}</code></td><td>{dt(i.detected_at)}</td><td><Badge v={i.severity === 'critical' || i.severity === 'high' ? 'bad' : ''} text={SEVPT[i.severity]} /></td><td>{STPT[i.status] ?? i.status}</td>
          <td>{i.anpd_required ? <>{dt(i.anpd_deadline)} {i.anpd_notified_at ? <Badge v="ok" text="comunicado" /> : i.overdue ? <Badge v="bad" text="VENCIDO" /> : <Badge v="warn" text="pendente" />}</> : '—'}</td><td><button className="sec" onClick={() => open(i.id)}>Abrir</button></td></tr>)}</tbody></table></div>
        {sel && <div className="card"><h3 style={{ marginTop: 0 }}>{sel.protocol} — {sel.category}</h3><p>{sel.description}</p>
          <div className="row"><select value={sel.status} onChange={(e) => run(() => put('/admin/incidents/' + sel.id, { status: e.target.value }), 'Status atualizado').then(() => open(sel.id))}>{ST.map((s) => <option key={s} value={s}>{STPT[s]}</option>)}</select>
            {sel.anpd_required && !sel.anpd_notified_at && <button className="sec" onClick={() => { if (window.confirm('Confirme que a comunicação à ANPD JÁ foi enviada pelo encarregado/jurídico. O sistema não envia nada.')) run(() => put('/admin/incidents/' + sel.id, { anpd_notified_at: new Date().toISOString() }), 'Comunicação à ANPD registrada').then(() => open(sel.id)) }}>Registrar que a ANPD foi comunicada</button>}</div>
          <h4>Linha do tempo</h4><ul>{(sel.events ?? []).map((e: any) => <li key={e.id}>{dt(e.created_at)} — <b>{e.kind}</b>: {e.note}</li>)}</ul>
          <div className="row"><input style={{ flex: 1 }} placeholder="Registrar ação/anotação" value={note} onChange={(e) => setNote(e.target.value)} /><button onClick={() => note.trim() && run(() => post(`/admin/incidents/${sel.id}/events`, { kind: 'note', note }), 'Anotação registrada').then(() => { setNote(''); open(sel.id) })}>Adicionar</button></div></div>}</div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Solicitações de titulares (prazo: 15 dias)</h2>
        <div className="tw"><table><thead><tr><th>Protocolo</th><th>Tipo</th><th>Status</th><th>Prazo</th><th>Ação</th></tr></thead><tbody>{(prv.data?.items ?? []).map((r: any) => <tr key={r.id}><td><code>{r.protocol}</code></td><td>{r.kind}</td><td>{r.status} {r.overdue && <Badge v="bad" text="VENCIDA" />}</td><td>{dt(r.due_at)}</td>
          <td><div className="row">{['in_progress', 'completed', 'denied'].map((s) => <button key={s} className="sec" onClick={() => { let resolution: string | undefined; if (s !== 'in_progress') { resolution = window.prompt(s === 'denied' ? 'Justificativa da negativa (obrigatória):' : 'Resposta ao titular:') ?? undefined; if (s === 'denied' && !resolution) return } run(() => put('/admin/privacy-requests/' + r.id, { status: s, resolution }), 'Solicitação atualizada') }}>{s === 'in_progress' ? 'Em andamento' : s === 'completed' ? 'Concluir' : 'Negar'}</button>)}</div></td></tr>)}</tbody></table></div></div>
    </Page>
  )
}
