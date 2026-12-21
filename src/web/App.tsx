import type React from 'react'
import { useEffect, useState } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { get, hasToken, post, setToken } from './api'
import { ResourcePage } from './Resource'
import { RESOURCES } from './resources'
import { MeCtx, type Me } from './ui'
import { Login } from './pages/Auth'
import { Dashboard } from './pages/Dashboard'
import { Recipes } from './pages/Recipes'
import { Menus } from './pages/Menus'
import { MealOrders } from './pages/Hospital'
import { Production, Quality, Stock } from './pages/Ops'
import { Settings } from './pages/Settings'
import { Subject } from './pages/Subject'
import { Portal } from './pages/Portal'
import { Checklists } from './pages/Quality2'
import { Purchasing } from './pages/Purchasing'
import { Access } from './pages/Access'
import { Imports } from './pages/Imports'
import { Prescriptions } from './pages/Prescriptions'
import { Documents } from './pages/Documents'
import { Integrations } from './pages/Integrations'
import { Planning } from './pages/Planning'
import { AiPage } from './pages/AiPage'
import { Hospitality } from './pages/Hospitality'
import { Maps } from './pages/Maps'
import { Notifications } from './pages/Notifications'
import { Admin } from './pages/Admin'
import { AdminSecurity } from './pages/AdminSecurity'
import { Security } from './pages/Security'
import { Privacy } from './pages/Privacy'
import { LegalPage } from './pages/Legal'
import { Forgot, ResetPassword } from './pages/Reset'
import { CookieBanner } from './CookieBanner'

const SPECIAL: { path: string; label: string; group: string; perm: string; el: React.ReactElement }[] = [
  { path: 'recipes', label: 'Fichas técnicas', group: 'Cadastros', perm: 'recipes.read', el: <Recipes /> },
  { path: 'menus', label: 'Cardápios', group: 'Cardápios', perm: 'menus.read', el: <Menus /> },
  { path: 'athlete-view', label: 'Acompanhamento', group: 'Esportiva', perm: 'sports.read', el: <Subject type="athlete" /> },
  { path: 'patient-view', label: 'Acompanhamento', group: 'Hospitalar', perm: 'clinical.read', el: <Subject type="patient" /> },
  { path: 'meal-orders', label: 'Pedidos de refeição', group: 'Hospitalar', perm: 'hospital.read', el: <MealOrders /> },
  { path: 'stock', label: 'Estoque', group: 'UAN', perm: 'stock.read', el: <Stock /> },
  { path: 'production', label: 'Produção', group: 'UAN', perm: 'production.read', el: <Production /> },
  { path: 'purchasing', label: 'Compras', group: 'UAN', perm: 'purchase.read', el: <Purchasing /> },
  { path: 'quality', label: 'Qualidade', group: 'Qualidade', perm: 'quality.read', el: <Quality /> },
  { path: 'checklists', label: 'Checklists', group: 'Qualidade', perm: 'quality.read', el: <Checklists /> },
  { path: 'imports', label: 'Importar CSV', group: 'Cadastros', perm: 'foods.write', el: <Imports /> },
  { path: 'prescriptions', label: 'Prescrição dietética', group: 'Hospitalar', perm: 'hospital.prescribe', el: <Prescriptions /> },
  { path: 'maps', label: 'Mapas do dia', group: 'Hospitalar', perm: 'hospital.read', el: <Maps /> },
  { path: 'planning', label: 'Planejamento e demanda', group: 'UAN', perm: 'uan.read', el: <Planning /> },
  { path: 'guests', label: 'Restrições (resumo e links)', group: 'Hotel/Resort', perm: 'guests.write', el: <Hospitality /> },
  { path: 'ai', label: 'IA assistiva', group: 'Cardápios', perm: 'ai.use', el: <AiPage /> },
  { path: 'documents', label: 'Documentos', group: 'Sistema', perm: 'docs.read', el: <Documents /> },
  { path: 'integrations', label: 'Integrações', group: 'Sistema', perm: 'integrations.manage', el: <Integrations /> },
  { path: 'notifications', label: 'Notificações', group: 'Sistema', perm: 'notifications.read', el: <Notifications /> },
  { path: 'access', label: 'Usuários e papéis', group: 'Sistema', perm: 'roles.manage', el: <Access /> }
]

/** Visão sem login: documentos legais, recuperação de senha e entrada. */
function LoggedOut({ onDone }: { onDone: () => void }) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/privacidade" element={<LegalPage doc="privacidade" />} />
        <Route path="/termos" element={<LegalPage doc="termos" />} />
        <Route path="/cookies" element={<LegalPage doc="cookies" />} />
        <Route path="/esqueci-senha" element={<Forgot />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="*" element={<Login onDone={onDone} />} />
      </Routes>
      <CookieBanner />
    </BrowserRouter>
  )
}

export function App() {
  const [me, setMe] = useState<Me | null>(null), [authed, setAuthed] = useState(hasToken()), [open, setOpen] = useState(false)
  const load = () => get('/auth/me').then(setMe).catch(() => { setToken(null); setAuthed(false) })
  useEffect(() => { if (authed) load(); const f = () => { setMe(null); setAuthed(false) }; window.addEventListener('nv-logout', f); return () => window.removeEventListener('nv-logout', f) }, [authed])
  if (!authed) return <LoggedOut onDone={() => setAuthed(true)} />
  if (!me) return <p style={{ padding: 20 }}>Carregando…</p>
  const perms = new Set(me.permissions), can = (p: string) => perms.has(p)
  const portalOnly = can('portal.self') && perms.size === 1
  const items = [
    ...Object.entries(RESOURCES).filter(([, r]) => can(r.perm)).map(([k, r]) => ({ path: 'r/' + k, label: r.title.replace(/ \(.*\)/, ''), group: r.group })),
    ...SPECIAL.filter((s) => can(s.perm)).map((s) => ({ path: s.path, label: s.label, group: s.group }))
  ]
  const groups = [...new Set(items.map((i) => i.group))]
  const logout = async () => { try { await post('/auth/logout') } catch { /* ignore */ } setToken(null); setAuthed(false); setMe(null) }
  const mustMfa = !!me.user.mfa_mandatory && !me.user.mfa_enabled
  return (
    <MeCtx.Provider value={{ me, can, reload: load }}>
      <BrowserRouter>
        <div className="app">
          <nav className={'side' + (open ? ' open' : '')} onClick={() => setOpen(false)} aria-label="Navegação">
            <div className="brand"><i /> NutriVida Pro</div>
            {portalOnly ? <NavLink to="/portal">Meu portal</NavLink> : <><NavLink to="/" end>Painel</NavLink>
              {groups.map((g) => <div key={g}><div className="grp">{g}</div>{items.filter((i) => i.group === g).map((i) => <NavLink key={i.path} to={'/' + i.path}>{i.label}</NavLink>)}</div>)}
              <div className="grp">Conta</div><NavLink to="/settings">Configurações</NavLink></>}
            <NavLink to="/security">Segurança da conta</NavLink><NavLink to="/privacy">Privacidade</NavLink>
            {me.user.is_platform_admin && <><NavLink to="/admin">Plataforma (planos)</NavLink><NavLink to="/admin/security">Incidentes e titulares</NavLink></>}
            <a href="#" onClick={(e) => { e.preventDefault(); logout() }}>Sair ({me.user.name})</a>
          </nav>
          <main className="main">
            <button className="menu-btn sec no-print" onClick={() => setOpen(!open)} aria-label="Menu">☰ Menu</button>
            {mustMfa ? <Routes><Route path="/privacy" element={<Privacy />} /><Route path="*" element={<Security />} /></Routes> : <Routes>
              <Route path="/privacidade" element={<LegalPage doc="privacidade" />} />
              <Route path="/termos" element={<LegalPage doc="termos" />} />
              <Route path="/cookies" element={<LegalPage doc="cookies" />} />
              <Route path="/security" element={<Security />} />
              <Route path="/privacy" element={<Privacy />} />
              {me.user.is_platform_admin && <Route path="/admin/security" element={<AdminSecurity />} />}
              <Route path="/" element={portalOnly ? <Navigate to="/portal" /> : <Dashboard />} />
              <Route path="/portal" element={<Portal />} />
              <Route path="/settings" element={<Settings />} />
              {me.user.is_platform_admin && <Route path="/admin" element={<Admin />} />}
              {Object.entries(RESOURCES).map(([k, r]) => <Route key={k} path={'/r/' + k} element={<ResourcePage cfg={r} />} />)}
              {SPECIAL.map((s) => <Route key={s.path} path={'/' + s.path} element={s.el} />)}
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>}
          </main>
        </div>
        <CookieBanner />
      </BrowserRouter>
    </MeCtx.Provider>
  )
}

