import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

const KEY = 'nv_cookie_prefs'
export type CookiePrefs = { analytics: boolean; marketing: boolean; at: string; v: string }
const VERSION = '2026-12-15.1'
export function readPrefs(): CookiePrefs | null {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return p && p.v === VERSION ? p : null } catch { return null }
}
export function savePrefs(analytics: boolean, marketing: boolean) {
  try { localStorage.setItem(KEY, JSON.stringify({ analytics, marketing, at: new Date().toISOString(), v: VERSION })) } catch { /* sem armazenamento: a escolha vale só nesta página */ }
  window.dispatchEvent(new Event('nv-cookie-prefs'))
}

/**
 * Aviso de cookies. Aceitar, Rejeitar e Personalizar têm o mesmo peso visual. Nenhuma caixa vem marcada.
 * Hoje só há itens estritamente necessários; as categorias abaixo são opt-in para uso futuro e nenhuma ferramenta as lê ainda.
 */
export function CookieBanner() {
  const [show, setShow] = useState(false), [custom, setCustom] = useState(false), [a, setA] = useState(false), [m, setM] = useState(false)
  useEffect(() => {
    const f = () => setShow(!readPrefs()); f()
    const open = () => { setShow(true); setCustom(true) }
    window.addEventListener('nv-cookie-prefs', f); window.addEventListener('nv-cookie-open', open)
    return () => { window.removeEventListener('nv-cookie-prefs', f); window.removeEventListener('nv-cookie-open', open) }
  }, [])
  if (!show) return null
  const done = (x: boolean, y: boolean) => { savePrefs(x, y); setShow(false); setCustom(false) }
  return (
    <div className="cookie" role="dialog" aria-label="Preferências de cookies" aria-live="polite">
      <p><b>Cookies e armazenamento</b> — Usamos apenas o que é <b>estritamente necessário</b> para você entrar e manter a sessão. Não há rastreadores de publicidade nem estatísticas de terceiros ativos hoje. Veja a <Link to="/cookies">Política de Cookies</Link> e a <Link to="/privacidade">Política de Privacidade</Link>.</p>
      {custom && <div className="card">
        <label><input type="checkbox" checked disabled /> Necessários (sempre ativos: sessão e esta escolha)</label>
        <label><input type="checkbox" checked={a} onChange={(e) => setA(e.target.checked)} /> Estatísticas de uso (nenhuma ferramenta ativa hoje)</label>
        <label><input type="checkbox" checked={m} onChange={(e) => setM(e.target.checked)} /> Publicidade (nenhuma ferramenta ativa hoje)</label>
      </div>}
      <div className="row">
        <button onClick={() => done(true, true)}>Aceitar todos</button>
        <button onClick={() => done(false, false)}>Rejeitar não essenciais</button>
        {custom ? <button onClick={() => done(a, m)}>Salvar minha escolha</button> : <button onClick={() => setCustom(true)}>Personalizar</button>}
      </div>
    </div>
  )
}
