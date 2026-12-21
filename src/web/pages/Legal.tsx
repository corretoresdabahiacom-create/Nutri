import { Link } from 'react-router-dom'
import { get } from '../api'
import { Md } from '../Md'
import { useLoad } from '../ui'
import privacy from '../../../docs/legal/POLITICA_PRIVACIDADE.md?raw'
import terms from '../../../docs/legal/TERMOS_DE_USO.md?raw'
import cookies from '../../../docs/legal/POLITICA_COOKIES.md?raw'

const DOCS = { privacidade: privacy, termos: terms, cookies } as const

/** Páginas públicas (sem login). Os dados do controlador vêm da configuração; se faltarem, aparece "[a preencher]" — nunca inventamos. */
export function LegalPage({ doc }: { doc: keyof typeof DOCS }) {
  const info = useLoad(() => get('/public/legal'), [])
  const c = info.data
  const vars: Record<string, string> = c ? {
    CONTROLADOR_NOME: c.controller_name ?? '', CONTROLADOR_CNPJ: c.controller_cnpj ?? '', CONTROLADOR_ENDERECO: c.controller_address ?? '', DPO: c.dpo_name ?? '', FORO: '',
    CANAL_PRIVACIDADE: c.privacy_email ?? '', CANAL_SUPORTE: c.support_email ?? ''
  } : {}
  for (const k of Object.keys(vars)) if (!vars[k]) delete vars[k]
  return (
    <div className="legal">
      <nav className="row no-print"><Link to="/">← Voltar</Link><Link to="/privacidade">Privacidade</Link><Link to="/termos">Termos de Uso</Link><Link to="/cookies">Cookies</Link></nav>
      <Md src={DOCS[doc]} vars={vars} />
    </div>
  )
}
