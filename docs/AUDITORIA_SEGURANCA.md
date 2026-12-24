# Auditoria de segurança, privacidade e LGPD — NutriVida Pro

Data: 2026-12-15 (atualizada em 2026-12-21). Escopo: código do repositório, migrações, configuração Cloudflare Workers + D1, CI. **Não é parecer jurídico nem teste de invasão externo.** Nenhuma afirmação de “segurança total” ou “conformidade total” é feita: o que consta como APROVADO foi executado e tem evidência; o resto está marcado.

## 1. Arquitetura auditada
React/Vite (SPA) → Cloudflare Worker (Hono) → D1 (SQLite). Autenticação própria (PBKDF2, sessões com token opaco, TOTP). Sem Supabase/PostgreSQL em produção: **a migração para Supabase está aguardando uma conta/projeto do cliente** (o plano gratuito atingiu o limite de 2 projetos). Logo, **não existem políticas RLS** — a regra equivalente (isolamento por organização/unidade) é imposta no servidor e testada.

Preservado por já estar correto (não foi refeito): PBKDF2-SHA256 com salt e comparação em tempo constante; tokens guardados só como hash; cookie `HttpOnly; Secure; SameSite=Strict`; CSRF por Origin; isolamento multi-organização com 404 para linhas fora do escopo; AES-256-GCM com AAD em campos sensíveis; CSP/HSTS/nosniff em `public/_headers`; bloqueio SSRF em webhooks; auditoria; exportação/anonimização LGPD de pacientes; OpenAPI; backup cifrado.

## 2. Vulnerabilidades e lacunas encontradas (diagnóstico original)
| # | Achado | Gravidade | Prob. | Impacto | Prioridade | Situação |
|---|---|---|---|---|---|---|
| 1 | Sem recuperação de senha | Alta | Alta | Conta inacessível; pressão por reset manual inseguro | P1 | Corrigido |
| 2 | Sem listar/encerrar sessões e dispositivos | Alta | Média | Sessão roubada sem revogação pelo titular | P1 | Corrigido |
| 3 | MFA opcional para administradores | Alta | Média | Tomada de conta administrativa | P1 | Corrigido |
| 4 | `audit_log` alterável/apagável por quem tivesse acesso ao banco | Alta | Baixa | Perda de evidência | P1 | Corrigido (triggers) |
| 5 | Login diferenciava conta bloqueada (HTTP 423) e travava sem progressão | Média | Média | Enumeração de contas; DoS direcionado | P2 | Corrigido |
| 6 | Sem rejeição de senhas comuns/dados pessoais | Média | Alta | Credential stuffing | P2 | Corrigido |
| 7 | Sem registro de consentimento, área do titular, exclusão de conta | Média | Alta | Descumprimento LGPD arts. 8º, 9º, 18 | P2 | Corrigido |
| 8 | Sem banner/política de cookies e documentos legais | Média | Alta | Falta de transparência | P2 | Corrigido (minutas) |
| 9 | Sem registro de incidentes e alertas | Média | Média | Perda do prazo de 3 dias úteis da ANPD | P2 | Corrigido |
| 10 | Token de sessão em `sessionStorage` | Média | Baixa | Exposição em caso de XSS | P3 | **Risco residual** (CSP restritiva mitiga) |
| 11 | CSP com `style-src 'unsafe-inline'` | Baixa | Baixa | XSS por CSS | P4 | **Risco residual** |
| 12 | Cadastro revela e-mail já existente (409) | Baixa | Média | Enumeração no cadastro | P4 | **Risco residual** (exigiria verificação de e-mail) |
| 13 | Dependências de desenvolvimento com alertas (vitest/sharp/undici) | Baixa | Baixa | Só no ambiente de build/teste | P4 | Pendente (CI mede produção) |

Verificado sem achados: nenhum segredo no repositório nem no histórico git (varredura por padrões + `scripts/secret-scan.mjs`); `npm audit --omit=dev` = 0 vulnerabilidades; consultas SQL parametrizadas; nenhum rastreador, pixel, analytics ou gravação de sessão.

## 3. Correções implementadas
Senhas (mín. 10, máx. 256, letras+números, lista de comuns com normalização, sequências, e-mail/nome contidos); bloqueio progressivo por conta (5ª falha 1 min, dobrando até 30 min) + limite por IP e por e-mail; resposta idêntica a qualquer falha; recuperação com token aleatório de 32 bytes, hash no banco, 30 min, uso único consumido atomicamente, resposta 202 genérica, encerra todas as sessões e notifica; sessões com id, inatividade (padrão 240 min), listar/encerrar uma/encerrar as outras; dispositivos por hash de navegador+sistema (sem fingerprinting invasivo, IP mascarado) com alerta de novo dispositivo; MFA TOTP obrigatório para administradores (`ENFORCE_ADMIN_MFA`), 10 códigos de recuperação de uso único (hash), regeneração com senha+código; alertas (novo dispositivo, troca de senha, MFA, permissões, exportação volumosa, rajada de 403); `audit_log` imutável por trigger; consentimentos versionados; solicitações de titulares com protocolo e prazo de 15 dias; exportação e exclusão (anonimização) da própria conta; registro de incidentes (5 anos, sem exclusão, prazo ANPD de 3 dias úteis); páginas legais, banner de cookies; CI com varredura de segredos, `npm audit` e Dependabot.

## 4. Arquivos principais
Backend: `src/worker/lib/{security,legal,auth,util}.ts`, `src/worker/routes/{auth,privacy,incidents,core,exports,lgpd}.ts`, `src/worker/index.ts`. Migração: `migrations/0009_security_privacy.sql`. Frontend: `src/web/{App,CookieBanner,Md}.tsx`, `src/web/pages/{Auth,Reset,Security,Privacy,Legal,AdminSecurity,Settings}.tsx`. Testes: `test/security.test.ts`, `e2e/privacy.spec.ts`. Infra: `scripts/{backup,secret-scan}.mjs`, `.github/{workflows/ci-deploy.yml,dependabot.yml}`, `playwright.config.ts`.

## 5. Migration executada
`0009_security_privacy.sql` — **aditiva** (colunas e tabelas novas, 2 triggers). Aplicada no D1 de teste (vitest) e no D1 local do E2E; **não foi aplicada em produção** (o deploy depende dos segredos do GitHub, ver STATUS). Antes de aplicar em produção: `BACKUP_KEY=... node scripts/backup.mjs backup <arquivo> --remote`. Reversão em `docs/SECURITY.md`.

## 6. RLS
Não há políticas RLS porque não há PostgreSQL em uso. Equivalente testado no servidor (ver §7). Se a migração para Supabase for feita, RLS com política explícita por operação em todas as tabelas expostas, sem `service_role` no navegador e testes de isolamento A×B, é requisito de aceite e **ainda não existe**.

## 7. Testes executados (2026-12-21)
| Suíte | Resultado |
|---|---|
| `npm run typecheck` (worker + web) | sem erros |
| `npm test` — 13 arquivos | **116 aprovados / 0 falhas** (92 anteriores + 24 novos em `test/security.test.ts`) |
| E2E Playwright, chromium + mobile-chrome | **30 aprovados / 0 falhas** (inclui banner, páginas legais, recuperação, sessões, protocolo de privacidade) |
| E2E firefox, webkit, mobile-safari | **não executados aqui** (navegadores indisponíveis no ambiente); rodam na CI |
| `scripts/secret-scan.mjs` | 0 achados em 115 arquivos |
| `npm audit --omit=dev` | 0 vulnerabilidades |
| `scripts/backup.mjs verify` | ver STATUS (execução lenta; resultado registrado lá) |

Cobertura dos testes novos: resposta idêntica para conta inexistente e senha errada; bloqueio progressivo sem 423; senha comum/dados pessoais; recuperação (202 genérico, hash, uso único, expiração, token inventado, sessões antigas encerradas); sessões (listar, revogar, revogar outras, IDOR entre usuários, ociosidade); alerta de novo dispositivo; códigos de recuperação de MFA (hash, uso único, login); MFA obrigatório para administrador e impossibilidade de desligar; `audit_log` UPDATE/DELETE bloqueados; consentimentos (versão, histórico, obrigatório não revogável); protocolo PRV e prazo de 15 dias com isolamento entre titulares; exportação sem segredos; exclusão (senha, confirmação, único administrador 409, anonimização, sessão invalidada); incidentes (RBAC, prazo de 3 dias úteis, sem exclusão); `access_denied` auditado; alerta de exportação volumosa; administrador da plataforma sem vínculo não lê dados de organização; `/public/legal` não inventa dados do controlador. Os testes de isolamento multi-organização/IDOR/mass assignment anteriores (em `test/`) continuam passando.

## 8. Quadro de aceite
| Requisito | Situação | Evidência | Pendência |
|---|---|---|---|
| RLS | **NÃO APLICÁVEL** (D1, sem Postgres) | Isolamento equivalente por organização/unidade: testes em `test/` (A×B, 404 fora do escopo, IDOR) aprovados | Se migrar para Supabase: criar e testar RLS (ainda inexistente) |
| Senhas | **PARCIAL** | `security.test.ts`: política, lista de comuns, hashing PBKDF2 com salt | PBKDF2 limitado a 100 mil iterações (teto do runtime Workers; Argon2id indisponível nativamente); sem checagem em base de vazamentos (HIBP) |
| Sessões | **APROVADO** (escopo do código) | listar/revogar/ociosidade/IDOR testados; cookie HttpOnly+Secure+SameSite=Strict | Token ainda em `sessionStorage` no SPA (risco residual documentado) |
| MFA | **APROVADO** (código) | obrigatoriedade, recuperação, não desativável testados | Alerta de alteração de fator por e-mail depende de `RESEND_API_KEY`/`EMAIL_FROM` |
| APIs | **PARCIAL** | validação, rate limit, CSRF por Origin, SSRF, IDOR, CSP/HSTS testados | Sem teste de invasão externo; sem WAF (recomendado no Cloudflare) |
| LGPD | **PARCIAL** | consentimentos, protocolo/prazo, exportação, exclusão, matriz de dados | **Documentos legais são minutas sem revisão jurídica**; dados do controlador/DPO a preencher; relatório de impacto (RIPD) não elaborado |
| Cookies | **APROVADO** (comportamento) | E2E: três botões equivalentes, nada pré-marcado, escolha persiste; inventário sem rastreadores | Texto sujeito a revisão jurídica; revalidar se qualquer ferramenta for adicionada |
| Exclusão | **APROVADO** (anonimização) | teste de exclusão e E2E de privacidade | Exclusão física de dados da organização exige fluxo próprio do controlador (pacientes) — já existe em `lgpd.ts`; retenção legal definida pelo controlador |
| Incidentes | **PARCIAL** | registro, prazos, RBAC, sem exclusão testados; roteiro em `docs/INCIDENTES.md` | Procedimento precisa de designação real do encarregado/jurídico; feriados não entram no prazo; **nada é enviado à ANPD automaticamente (por desenho)** |
| Backups | **PARCIAL** | script cifrado AES-256-GCM; restauração compatível com triggers | Execução agendada em produção e teste periódico dependem do cliente; ver STATUS para o último `verify` |

## 9. Pendências
1. Revisão jurídica das três minutas e preenchimento de `CONTROLLER_*`, `DPO_NAME`, `PRIVACY_EMAIL`, `SUPPORT_EMAIL`.
2. Configurar `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` (sem isso não há e-mail de recuperação — a recuperação de senha **não funciona de ponta a ponta**, só até a geração do token).
3. Segredos `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` no GitHub (deploy não executado).
4. Proteção da branch `main` (revisão obrigatória) — recomendada, não ativada automaticamente para não bloquear o fluxo atual.
5. Teste de invasão externo independente.
6. Migração para Supabase (aguardando conta) e, nela, RLS.
7. Cobrança, cancelamento e arrependimento: **o sistema ainda não cobra** — há texto nos Termos, mas nenhum fluxo de contratação/cancelamento de assinatura foi implementado (não há o que cancelar).
8. E2E em firefox/webkit/mobile-safari (CI).

## 10. Riscos residuais
Teto de iterações PBKDF2; token em `sessionStorage`; `unsafe-inline` em estilos; enumeração no cadastro; prazo ANPD sem feriados; D1 sem RLS nativo (isolamento depende do código do servidor); e-mail transacional não configurado; operadores (Cloudflare, Resend) sem DPA verificado por esta auditoria — contratar fornecedor não transfere a responsabilidade do controlador.

## 11. Indicadores sugeridos
Tentativas de login falhas/dia; contas bloqueadas; sessões revogadas; alertas `security.*` por tipo; negações 403/dia; exportações volumosas; solicitações de titulares abertas e vencidas; tempo médio de resposta (meta ≤ 15 dias); incidentes abertos e prazo ANPD vencido (meta 0); idade da dependência mais antiga; resultado do último `backup verify`.

## 12. Plano de auditoria periódica
Semanal: Dependabot e `npm audit`. Mensal: revisar usuários privilegiados e sessões, alertas, solicitações vencidas, restaurar um backup em ambiente limpo. Trimestral: rotação de `DATA_KEY` (há `DATA_KEY_PREVIOUS`), de tokens de integração e de `RESEND_API_KEY`; revisão do inventário de cookies/terceiros. Semestral: simulado de incidente com o roteiro de `docs/INCIDENTES.md`; revisão das minutas jurídicas. Anual: teste de invasão externo e revisão da matriz de dados. A cada mudança de fornecedor, finalidade ou coleta: atualizar a matriz e a Política e incrementar `LEGAL_VERSION`.


---
## Nota sobre o teste de backup/restauração (2026-12-21)
`node scripts/backup.mjs verify` **não foi concluído** neste ambiente: depois de ~8 min sem saída foi interrompido manualmente (uma chamada `wrangler` por tabela, lenta aqui). Portanto o item **Backups permanece PARCIAL: não há evidência de restauração bem-sucedida após a migration 0009.** A CI executa o job `backup-restore` (backup, restauração e comparação); só considere aprovado depois de ver esse job verde. Ajuste feito: a restauração não apaga `audit_log` (triggers de imutabilidade).


---
## Teste de invasão (2026-12-24)
Executado em instância local; 3 achados corrigidos e com teste de regressão. Detalhes e limites em `docs/PENTEST.md`. O item “sem pentest externo” continua valendo: este foi um teste interno automatizado.
