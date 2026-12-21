# Matriz de dados pessoais (LGPD) — NutriVida Pro

> Rascunho técnico baseado no que o código faz em 2026-12-21. **A definição final de bases legais, prazos e papéis exige validação do encarregado/jurídico.** Papéis: **PL** = Plataforma (controladora da conta do usuário); **ORG** = organização cliente (controladora dos dados de seus titulares; a Plataforma é operadora).

| Dado | Finalidade / necessidade | Base legal (proposta) | Onde fica | Retenção | Compartilhamento | Controlador | Proteção | Exclusão |
|---|---|---|---|---|---|---|---|---|
| Nome, e-mail | Conta e autenticação (necessário) | Execução de contrato (art. 7º, V) | D1 `users` | Contrato vigente | Cloudflare (operador) | PL | Acesso por papel; auditoria | Anonimização ao excluir a conta |
| Senha | Autenticar (necessário) | Execução de contrato | D1 (somente PBKDF2+salt) | Contrato vigente | Nenhum | PL | Nunca logada nem retornada | Zerada na anonimização |
| Segredo MFA e códigos de recuperação | Segurança | Legítimo interesse em segurança/prevenção à fraude (art. 7º, IX) — LIA a documentar | D1 (segredo cifrado AES-GCM; códigos em hash) | Enquanto o MFA estiver ativo | Nenhum | PL | Cifra de campo; uso único | Removidos na exclusão |
| IP, navegador/sistema, datas de acesso (sessões, dispositivos, auditoria) | Segurança, detecção de acesso suspeito, prestação de contas | Legítimo interesse em segurança (art. 7º, IX); obrigação legal para registros de acesso quando aplicável | D1 `sessions`, `user_devices`, `audit_log` | Sessão: 12 h (ociosidade 240 min); auditoria ≥ 5 anos | Cloudflare | PL | IP mascarado na tela; `audit_log` imutável | Sessões/dispositivos removidos na exclusão; auditoria conservada pelo prazo legal |
| Consentimentos (finalidade, texto, versão, data) | Prestação de contas | Obrigação legal / exercício regular de direitos (art. 7º, II e VI) | D1 `consents` | Conservado para provar o aceite | Nenhum | PL | Texto e hash do texto guardados | Mantido (evidência) |
| Solicitações de titulares | Atender art. 18 | Obrigação legal | D1 `privacy_requests` + eventos | ≥ 5 anos (sugestão) | Nenhum | PL | Acesso só do titular e administrador da plataforma | Conservado pelo prazo |
| Incidentes de segurança | Res. CD/ANPD nº 15/2024 | Obrigação legal | D1 `security_incidents` | ≥ 5 anos | ANPD/titulares, só após validação jurídica | PL | Sem rota de exclusão | Não excluível no prazo |
| E-mail para novidades | Comunicação (opcional) | **Consentimento** (art. 7º, I), revogável | D1 `consents` | Até revogar | Resend, se configurado | PL | Opt-in separado; sem pré-marcação | Revogar na tela de Privacidade |
| Dados de pacientes, atletas, hóspedes (identificação, saúde, antropometria, prescrições) — **dados sensíveis** | Prestar o serviço da organização | A definir pela ORG: tutela da saúde (art. 11, II, f) ou consentimento; **legítimo interesse não se aplica a dado sensível** | D1 (campos sensíveis cifrados AES-GCM) | Definida pela ORG (prontuário: prazos legais do conselho profissional) | Cloudflare (operador) | **ORG** (Plataforma = operadora) | Isolamento por organização/unidade, RBAC, auditoria, cifra de campo, exportação auditada | `lgpd.ts`: exportar e anonimizar por titular, a pedido da ORG |
| Dados de crianças/adolescentes cadastrados pela ORG | Idem | Art. 14: melhor interesse e consentimento específico de um dos pais/responsável, quando for a base | D1 | Idem | Idem | **ORG** | Idem | Idem |
| Documentos enviados | Registro clínico/operacional | Idem | D1 (limite de tamanho; tipos validados) | Idem | Cloudflare | **ORG** | Controle por permissão | Idem |

## Princípios (como o sistema responde)
Finalidade e necessidade (campos mínimos; sem localização precisa, IMEI, contatos); livre acesso (área Privacidade, exportação); qualidade (correção por solicitação); transparência (Política, Termos, Cookies, versionados); segurança (ver SECURITY.md); prevenção (alertas); não discriminação (sem perfilamento comercial); responsabilização (auditoria imutável, histórico de aceites e solicitações).

## Inventário de coleta e rastreamento (conferido no código em 2026-12-21)
| Mecanismo | Existe? | Observação |
|---|---|---|
| Cookie de sessão `nv_session` | Sim | Estritamente necessário |
| `sessionStorage nv_token` | Sim | Estritamente necessário |
| `localStorage nv_cookie_prefs` | Sim | Guarda a escolha do banner |
| Analytics, pixels, tag managers, gravação de sessão, mapas/fontes de terceiros | **Não** | Nenhum script de terceiros no frontend |
| Geolocalização | Não | — |
| E-mail transacional (Resend) | Só se configurado | Operador; transferência internacional possível |
| Hospedagem/banco (Cloudflare) | Sim | Operador; transferência internacional possível |

## Fornecedores / operadores
| Fornecedor | Papel | Verificações pendentes (o cliente deve fazer) |
|---|---|---|
| Cloudflare, Inc. | Operador (Workers, D1, rede) | DPA vigente, suboperadores, localização dos dados, cláusulas de transferência internacional |
| Resend | Operador (e-mail), opcional | DPA, retenção de logs de e-mail |
| Supabase | **Não em uso** | Só se a migração ocorrer |

Contratar esses serviços **não transfere** a responsabilidade do controlador.
