import { useState } from 'react'
import { Link } from 'react-router-dom'
import { get, post, setToken } from '../api'
import { Err } from '../ui'

export function Login({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [f, setF] = useState({ email: '', password: '', name: '', organization_name: '', plan_key: 'institucional', totp: '', recovery: '' })
  const [terms, setTerms] = useState(false), [news, setNews] = useState(false), [useRecovery, setUseRecovery] = useState(false)
  const [plans, setPlans] = useState<any[]>([]), [err, setErr] = useState<unknown>(null), [needMfa, setNeedMfa] = useState(false)
  const loadPlans = () => get('/plans').then((r) => setPlans(r.items ?? r)).catch(() => {})
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null)
    try {
      if (mode === 'register' && !terms) return setErr({ message: 'É necessário aceitar os Termos de Uso e a Política de Privacidade para criar a conta.' })
      const r = mode === 'login'
        ? await post('/auth/login', { email: f.email, password: f.password, totp: useRecovery ? undefined : f.totp || undefined, recovery_code: useRecovery ? f.recovery || undefined : undefined })
        : await post('/auth/register', { email: f.email, password: f.password, name: f.name, organization_name: f.organization_name, plan_key: f.plan_key, accept_terms: true })
      setToken(r.token)
      if (mode === 'register' && news) { try { await post('/privacy/consents', { purpose: 'product_communications', granted: true }) } catch { /* opcional */ } }
      onDone()
    } catch (x: any) { if (x.code === 'mfa_required') setNeedMfa(true); setErr(x) }
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  return (
    <div className="login">
      <h1 style={{ marginBottom: 4 }}>NutriVida Pro</h1>
      <p className="muted">Nutrição esportiva, hospitalar, UAN, restaurantes, hotéis e resorts.</p>
      <form className="card" onSubmit={submit}>
        <Err e={err} />
        {mode === 'register' && <>
          <div className="field"><label>Seu nome</label><input value={f.name} onChange={set('name')} required /></div>
          <div className="field"><label>Organização</label><input value={f.organization_name} onChange={set('organization_name')} required /></div>
          <div className="field"><label>Plano</label><select value={f.plan_key} onFocus={() => !plans.length && loadPlans()} onChange={set('plan_key')}>{(plans.length ? plans : [{ key: 'institucional', name: 'Institucional' }]).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></div>
        </>}
        <div className="field"><label>E-mail</label><input type="email" value={f.email} onChange={set('email')} required autoComplete="username" /></div>
        <div className="field"><label>Senha {mode === 'register' && '(mín. 10 caracteres, letras e números)'}</label><input type="password" value={f.password} onChange={set('password')} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></div>
        {mode === 'login' && (needMfa || f.totp || useRecovery) && (useRecovery
          ? <div className="field"><label>Código de recuperação *</label><input value={f.recovery} onChange={set('recovery')} autoComplete="off" /><a href="#" onClick={(e) => { e.preventDefault(); setUseRecovery(false) }}>Usar o app autenticador</a></div>
          : <div className="field"><label>Código de 2 fatores {needMfa ? '*' : '(se ativado)'}</label><input value={f.totp} onChange={set('totp')} inputMode="numeric" maxLength={6} autoComplete="one-time-code" /><a href="#" onClick={(e) => { e.preventDefault(); setUseRecovery(true) }}>Perdi o acesso ao app: usar código de recuperação</a></div>)}
        {mode === 'login' && !needMfa && !f.totp && !useRecovery && <p className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>Se a sua conta usa 2 fatores, o código será pedido após a senha.</p>}
        {mode === 'register' && <>
          <label className="chk"><input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required /> Li e aceito os <Link to="/termos" target="_blank">Termos de Uso</Link> e a <Link to="/privacidade" target="_blank">Política de Privacidade</Link>. *</label>
          <label className="chk"><input type="checkbox" checked={news} onChange={(e) => setNews(e.target.checked)} /> Quero receber novidades por e-mail (opcional; posso revogar quando quiser).</label></>}
        <div className="row"><button type="submit">{mode === 'login' ? 'Entrar' : 'Criar organização'}</button>
          <button type="button" className="sec" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Criar conta' : 'Já tenho conta'}</button></div>
      </form>
      {mode === 'login' && <p><Link to="/esqueci-senha">Esqueci minha senha</Link></p>}
      <p className="muted" style={{ fontSize: 12 }}><Link to="/privacidade">Privacidade</Link> · <Link to="/termos">Termos</Link> · <Link to="/cookies">Cookies</Link></p>
      <p className="muted" style={{ fontSize: 12 }}>Os planos e módulos são configuráveis; esta versão não realiza cobrança.</p>
    </div>
  )
}
