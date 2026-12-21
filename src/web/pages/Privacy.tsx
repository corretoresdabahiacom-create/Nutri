import { useState } from 'react'
import { Link } from 'react-router-dom'
import { get, post, setToken } from '../api'
import { readPrefs } from '../CookieBanner'
import { Badge, Err, Page, useLoad, useMe } from '../ui'

const KIND: Record<string, string> = { access: 'Acesso aos meus dados', correction: 'Correção de dados', portability: 'Portabilidade', anonymization: 'Anonimização/bloqueio', deletion: 'Eliminação de dados', information: 'Informação sobre tratamento', sharing_info: 'Com quem os dados são compartilhados', revoke_consent: 'Revogar consentimento', other: 'Outra solicitação' }
const STATUS: Record<string, string> = { received: 'Recebida', in_progress: 'Em andamento', completed: 'Concluída', denied: 'Negada (com justificativa)' }
const day = (s?: string) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—')

export function Privacy() {
  const { me } = useMe()
  const [err, setErr] = useState<unknown>(null), [msg, setMsg] = useState(''), [f, setF] = useState({ kind: 'access', detail: '' })
  const [del, setDel] = useState({ confirm: '', password: '' }), [showDel, setShowDel] = useState(false)
  const cons = useLoad(() => get('/privacy/consents'), []), reqs = useLoad(() => get('/privacy/requests'), []), legal = useLoad(() => get('/public/legal'), [])
  const run = async (fn: () => Promise<any>, ok: string) => { setErr(null); setMsg(''); try { const r = await fn(); setMsg(ok); cons.reload(); reqs.reload(); return r } catch (x) { setErr(x); return null } }
  const current = (k: string) => (cons.data?.current ?? []).find((c: any) => c.purpose === k)?.action === 'granted'
  const optional = (cons.data?.purposes ?? []).filter((p: any) => !p.required)
  const exportMine = async () => {
    const r = await run(() => get('/privacy/me/export'), 'Cópia gerada')
    if (r) { const u = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = u; a.download = 'meus-dados.json'; a.click(); URL.revokeObjectURL(u) }
  }
  const prefs = readPrefs()
  return (
    <Page title="Privacidade e meus dados">
      <Err e={err} />{msg && <div className="okmsg" role="status">{msg}</div>}
      {legal.data && !legal.data.configured && <div className="warnbox">O controlador ainda não preencheu CNPJ e canal de privacidade nesta instalação. Os documentos mostram “[a preencher]” até a configuração (variáveis CONTROLLER_* e PRIVACY_EMAIL).</div>}
      <div className="card"><h2 style={{ marginTop: 0 }}>Documentos</h2>
        <p>Versão vigente: <b>{cons.data?.legal_version ?? '—'}</b> · <Link to="/privacidade">Política de Privacidade</Link> · <Link to="/termos">Termos de Uso</Link> · <Link to="/cookies">Política de Cookies</Link></p>
        <p className="muted">Encarregado (DPO): {legal.data?.dpo_name ?? '[a preencher]'} · Canal: {legal.data?.privacy_email ?? '[a preencher]'}</p></div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Meus consentimentos</h2>
        <p className="muted">Termos e Política são necessários para usar o serviço. Os itens abaixo são opcionais e podem ser revogados a qualquer momento.</p>
        {optional.filter((p: any) => !p.key.startsWith('cookies_')).map((p: any) => <label key={p.key} className="chk"><input type="checkbox" checked={current(p.key)} onChange={(e) => run(() => post('/privacy/consents', { purpose: p.key, granted: e.target.checked }), 'Preferência salva')} /> {p.title} — <span className="muted">{p.text}</span></label>)}
        <p className="muted">Cookies neste navegador: {prefs ? `estatísticas ${prefs.analytics ? 'aceitas' : 'recusadas'}, publicidade ${prefs.marketing ? 'aceita' : 'recusada'} (em ${day(prefs.at)})` : 'sem escolha registrada'}. <a href="#" onClick={(e) => { e.preventDefault(); window.dispatchEvent(new Event('nv-cookie-open')) }}>Alterar</a></p>
        <details><summary>Histórico de aceites (versão e data)</summary><div className="tw"><table><thead><tr><th>Quando</th><th>Finalidade</th><th>Ação</th><th>Versão</th></tr></thead><tbody>{(cons.data?.history ?? []).map((h: any, i: number) => <tr key={i}><td>{String(h.created_at).slice(0, 16).replace('T', ' ')}</td><td>{h.purpose}</td><td>{h.action === 'granted' ? 'aceitou' : 'revogou'}</td><td>{h.version}</td></tr>)}</tbody></table></div></details></div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Direitos do titular (LGPD, art. 18)</h2>
        <p className="muted">Registre sua solicitação e receba um protocolo. Prazo de resposta: até 15 dias. Dados de pacientes/atletas são controlados pela organização que os atende; podemos encaminhar sua solicitação a ela.</p>
        <form onSubmit={async (e) => { e.preventDefault(); const r = await run(() => post('/privacy/requests', f), 'Solicitação registrada'); if (r) setF({ kind: 'access', detail: '' }) }}>
          <div className="field"><label>O que você precisa?</label><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label>Detalhes (opcional)</label><textarea rows={3} maxLength={2000} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} /></div>
          <button type="submit">Enviar solicitação</button></form>
        <div className="tw"><table><thead><tr><th>Protocolo</th><th>Tipo</th><th>Situação</th><th>Prazo</th><th>Resposta</th></tr></thead><tbody>{(reqs.data?.items ?? []).map((r: any) => <tr key={r.id}><td><code>{r.protocol}</code></td><td>{KIND[r.kind] ?? r.kind}</td><td><Badge v={r.status === 'completed' ? 'ok' : r.status === 'denied' ? 'warn' : ''} text={STATUS[r.status] ?? r.status} /></td><td>{day(r.due_at)}</td><td>{r.resolution ?? '—'}</td></tr>)}</tbody></table></div></div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Meus dados e exclusão da conta</h2>
        <div className="row"><button className="sec" onClick={exportMine}>Baixar cópia dos meus dados (JSON)</button><button className="bad" onClick={() => setShowDel(!showDel)}>Excluir minha conta</button></div>
        {showDel && <form style={{ marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); const r = await run(() => post('/privacy/account/delete', del), 'Conta excluída'); if (r) { alert(`Conta excluída (protocolo ${r.protocol}).`); setToken(null); window.dispatchEvent(new Event('nv-logout')) } }}>
          <p className="warnbox">Seus dados de identificação serão <b>anonimizados</b> e suas sessões encerradas. A trilha de auditoria e os registros de aceite são mantidos pelo prazo legal. Não é possível desfazer. Se você é o único administrador de uma organização, transfira a administração antes.</p>
          <div className="field"><label>Sua senha</label><input type="password" value={del.password} onChange={(e) => setDel({ ...del, password: e.target.value })} required autoComplete="current-password" /></div>
          <div className="field"><label>Digite EXCLUIR para confirmar ({me.user.email})</label><input value={del.confirm} onChange={(e) => setDel({ ...del, confirm: e.target.value })} required /></div>
          <button className="bad" type="submit" disabled={del.confirm !== 'EXCLUIR'}>Excluir definitivamente</button></form>}</div>
    </Page>
  )
}
