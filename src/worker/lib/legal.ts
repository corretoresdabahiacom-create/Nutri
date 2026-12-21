import type { Env } from './util'

/** Versão dos documentos jurídicos vigentes. Mudou o texto, mude a versão: novos aceites são registrados com a nova versão. */
export const LEGAL_VERSION = '2026-12-15.1'

export interface ConsentPurpose { key: string; required: boolean; basis: string; title: string; text: string }

/**
 * Finalidades registráveis. `terms` e `privacy_notice` são aceite/ciência (base: execução de contrato), não consentimento
 * em sentido estrito da LGPD; `product_communications` e `cookies_*` são consentimento facultativo e revogável.
 */
export const PURPOSES: Record<string, ConsentPurpose> = {
  terms: {
    key: 'terms', required: true, basis: 'Execução de contrato (art. 7º, V)', title: 'Termos de Uso',
    text: `Li e aceito os Termos de Uso do NutriVida Pro (versão ${LEGAL_VERSION}).`
  },
  privacy_notice: {
    key: 'privacy_notice', required: true, basis: 'Transparência (art. 6º, VI e art. 9º)', title: 'Política de Privacidade',
    text: `Declaro ter lido a Política de Privacidade do NutriVida Pro (versão ${LEGAL_VERSION}) e fui informado sobre como meus dados são tratados.`
  },
  product_communications: {
    key: 'product_communications', required: false, basis: 'Consentimento (art. 7º, I)', title: 'Comunicações de novidades',
    text: 'Aceito receber e-mails com novidades e dicas do NutriVida Pro. Posso revogar a qualquer momento, sem prejuízo do uso do serviço.'
  },
  cookies_analytics: {
    key: 'cookies_analytics', required: false, basis: 'Consentimento (art. 7º, I)', title: 'Cookies/armazenamento de estatísticas',
    text: 'Autorizo o uso de ferramentas de estatística de uso. (Atualmente nenhuma está ativa.)'
  },
  cookies_marketing: {
    key: 'cookies_marketing', required: false, basis: 'Consentimento (art. 7º, I)', title: 'Cookies/pixels de publicidade',
    text: 'Autorizo o uso de pixels e cookies de publicidade. (Atualmente nenhum está ativo.)'
  }
}

/** Identificação do controlador e canais. Vêm de variáveis de ambiente; o que não estiver configurado aparece como pendente (não inventamos dados). */
export function controllerInfo(env: Env) {
  const v = (x?: string) => (x && x.trim() ? x.trim() : null)
  return {
    legal_version: LEGAL_VERSION,
    controller_name: v(env.CONTROLLER_NAME), controller_cnpj: v(env.CONTROLLER_CNPJ), controller_address: v(env.CONTROLLER_ADDRESS),
    dpo_name: v(env.DPO_NAME), privacy_email: v(env.PRIVACY_EMAIL), support_email: v(env.SUPPORT_EMAIL),
    configured: !!(v(env.CONTROLLER_NAME) && v(env.CONTROLLER_CNPJ) && v(env.PRIVACY_EMAIL))
  }
}
