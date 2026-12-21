import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { post } from '../api'
import { Err } from '../ui'

export function Forgot() {
  const [email, setEmail] = useState(''), [sent, setSent] = useState(false), [err, setErr] = useState<unknown>(null), [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => { e.preventDefault(); setErr(null); setBusy(true); try { await post('/auth/forgot-password', { email }); setSent(true) } catch (x) { setErr(x) } finally { setBusy(false) } }
  return (
    <div className="login"><h1>Recuperar senha</h1>
      {sent ? <div className="card"><p>Se o e-mail estiver cadastrado, enviaremos as instruções. O link vale por 30 minutos e só pode ser usado uma vez.</p><Link to="/">Voltar ao login</Link></div>
        : <form className="card" onSubmit={submit}><Err e={err} />
          <div className="field"><label>E-mail da conta</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></div>
          <div className="row"><button type="submit" disabled={busy}>{busy ? 'Enviando…' : 'Enviar link'}</button><Link to="/">Cancelar</Link></div></form>}
    </div>
  )
}

export function ResetPassword() {
  const [sp] = useSearchParams(), token = sp.get('token') ?? ''
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [err, setErr] = useState<unknown>(null), [ok, setOk] = useState(false), [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null)
    if (pw !== pw2) return setErr({ message: 'As senhas não conferem' })
    setBusy(true)
    try { await post('/auth/reset-password', { token, new_password: pw }); setOk(true); history.replaceState(null, '', '/reset-password') } catch (x) { setErr(x) } finally { setBusy(false) }
  }
  return (
    <div className="login"><h1>Nova senha</h1>
      {ok ? <div className="card"><p>Senha alterada. Por segurança, todas as sessões anteriores foram encerradas.</p><Link to="/">Ir para o login</Link></div>
        : <form className="card" onSubmit={submit}><Err e={err} />
          {!token && <p className="muted">Link incompleto. <Link to="/esqueci-senha">Solicite um novo.</Link></p>}
          <div className="field"><label>Nova senha (mín. 10 caracteres, letras e números; sem senhas comuns)</label><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="new-password" /></div>
          <div className="field"><label>Repita a nova senha</label><input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} required autoComplete="new-password" /></div>
          <div className="row"><button type="submit" disabled={busy || !token}>{busy ? 'Salvando…' : 'Redefinir senha'}</button></div></form>}
    </div>
  )
}
