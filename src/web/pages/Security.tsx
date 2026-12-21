import { useState } from 'react'
import { del, get, post } from '../api'
import { Err, Page, useLoad, useMe } from '../ui'

const when = (s?: string) => (s ? String(s).slice(0, 16).replace('T', ' ') : '—')

export function Security() {
  const { me, reload } = useMe()
  const [err, setErr] = useState<unknown>(null), [msg, setMsg] = useState('')
  const [mfa, setMfa] = useState<any>(null), [code, setCode] = useState(''), [codes, setCodes] = useState<string[] | null>(null)
  const [pw, setPw] = useState({ current_password: '', new_password: '' }), [dis, setDis] = useState({ password: '', code: '' }), [showDis, setShowDis] = useState(false), [showRegen, setShowRegen] = useState(false), [rg, setRg] = useState({ password: '', code: '' })
  const sess = useLoad(() => get('/auth/sessions'), []), rec = useLoad(() => (me.user.mfa_enabled ? get('/auth/mfa/recovery-codes/status') : Promise.resolve(null)), [me.user.mfa_enabled])
  const run = async (fn: () => Promise<any>, ok: string) => { setErr(null); setMsg(''); try { const r = await fn(); setMsg(ok); sess.reload(); rec.reload(); reload(); return r } catch (x) { setErr(x) } }
  const forced = (me.user as any).mfa_mandatory && !me.user.mfa_enabled
  return (
    <Page title="Segurança da conta">
      <Err e={err} />{msg && <div className="okmsg" role="status">{msg}</div>}
      {forced && <div className="err" role="alert"><b>Sua conta é administrativa: a autenticação em dois fatores é obrigatória.</b> Ative-a abaixo para continuar usando o sistema.</div>}

      <div className="card"><h2 style={{ marginTop: 0 }}>Autenticação em dois fatores (TOTP)</h2>
        {codes && <div className="warnbox"><b>Guarde estes códigos de recuperação agora — eles não serão exibidos novamente.</b> Cada um vale uma única vez.
          <pre className="codes">{codes.join('\n')}</pre>
          <div className="row"><button className="sec" onClick={() => navigator.clipboard?.writeText(codes.join('\n')).catch(() => {})}>Copiar</button><button onClick={() => setCodes(null)}>Já guardei</button></div></div>}
        {me.user.mfa_enabled ? <>
          <p>Ativo. Códigos de recuperação restantes: <b>{rec.data?.remaining ?? '—'}</b></p>
          <div className="row"><button className="sec" onClick={async () => { setShowRegen(!showRegen) }}>Gerar novos códigos de recuperação</button>
            {!(me.user as any).mfa_mandatory && <button className="bad" onClick={() => setShowDis(!showDis)}>Desativar MFA</button>}</div>
          {showRegen && <div className="row" style={{ marginTop: 8 }}><input type="password" placeholder="Senha" value={rg.password} onChange={(e) => setRg({ ...rg, password: e.target.value })} /><input placeholder="Código atual do app" value={rg.code} onChange={(e) => setRg({ ...rg, code: e.target.value })} /><button onClick={async () => { const r = await run(() => post('/auth/mfa/recovery-codes', rg), 'Novos códigos gerados (os anteriores deixaram de valer)'); if (r) { setCodes(r.recovery_codes); setShowRegen(false); setRg({ password: '', code: '' }) } }}>Gerar</button></div>}
          {showDis && <div className="row" style={{ marginTop: 8 }}><input type="password" placeholder="Senha" value={dis.password} onChange={(e) => setDis({ ...dis, password: e.target.value })} /><input placeholder="Código atual" value={dis.code} onChange={(e) => setDis({ ...dis, code: e.target.value })} /><button className="bad" onClick={() => run(() => post('/auth/mfa/disable', dis), 'MFA desativado')}>Confirmar</button></div>}
        </> : mfa ? <div><p>1) Cadastre este segredo no app autenticador: <code>{mfa.secret}</code></p><p>2) Digite o código gerado:</p>
          <div className="row"><input style={{ width: 140 }} placeholder="000000" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
            <button onClick={async () => { const r = await run(() => post('/auth/mfa/enable', { code }), 'MFA ativado'); if (r) { setCodes(r.recovery_codes); setMfa(null) } }}>Confirmar</button></div></div>
          : <button onClick={async () => { try { setMfa(await post('/auth/mfa/setup')) } catch (x) { setErr(x) } }}>Ativar MFA</button>}
      </div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Alterar senha</h2>
        <form onSubmit={(e) => { e.preventDefault(); run(() => post('/auth/change-password', pw), 'Senha alterada. As demais sessões foram encerradas.').then(() => setPw({ current_password: '', new_password: '' })) }}>
          <div className="field"><label>Senha atual</label><input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required /></div>
          <div className="field"><label>Nova senha (mín. 10 caracteres, letras e números; sem senhas comuns)</label><input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required /></div>
          <button type="submit">Alterar senha</button></form></div>

      <div className="card"><div className="top"><h2 style={{ margin: 0 }}>Sessões ativas</h2>
        <button className="sec" onClick={() => run(() => post('/auth/sessions/revoke-others'), 'Outras sessões encerradas')}>Encerrar todas as outras</button></div>
        <div className="tw"><table><thead><tr><th>Dispositivo</th><th>Rede</th><th>Iniciada</th><th>Última atividade</th><th /></tr></thead>
          <tbody>{(sess.data?.sessions ?? []).map((s: any) => <tr key={s.id}><td>{s.device ?? '—'} {s.current && <span className="badge ok">esta sessão</span>}</td><td>{s.network ?? '—'}</td><td>{when(s.created_at)}</td><td>{when(s.last_seen_at)}</td>
            <td>{!s.current && <button className="sec" onClick={() => run(() => del('/auth/sessions/' + s.id), 'Sessão encerrada')}>Encerrar</button>}</td></tr>)}</tbody></table></div></div>

      <div className="card"><h2 style={{ marginTop: 0 }}>Dispositivos reconhecidos</h2>
        <p className="muted">Identificamos apenas navegador e sistema (sem impressão digital invasiva). Um acesso de dispositivo novo gera alerta no sistema{' '}e por e-mail, quando o envio estiver configurado.</p>
        <div className="tw"><table><thead><tr><th>Dispositivo</th><th>Primeiro acesso</th><th>Último acesso</th><th /></tr></thead>
          <tbody>{(sess.data?.devices ?? []).map((d: any) => <tr key={d.id}><td>{d.label}</td><td>{when(d.first_seen_at)}</td><td>{when(d.last_seen_at)}</td><td><button className="sec" onClick={() => run(() => del('/auth/devices/' + d.id), 'Dispositivo removido')}>Esquecer</button></td></tr>)}</tbody></table></div></div>
    </Page>
  )
}
