# Relatório de segurança e LGPD (evidência = testes em `test/`)
| Controle | Implementação | Evidência |
|---|---|---|
| Isolamento entre organizações | `org_id` em toda consulta; 404 (não 403) para fora de escopo; validação de referências cruzadas; `requireUnit` | testes de isolamento em todos os módulos; **um furo real foi encontrado e corrigido durante os testes** (unidade de outra organização aceita por admin org-wide) |
| RBAC no backend | `need`/`can` por rota + escopo de unidade | core/hospital/uan/menus tests |
| Escalada de privilégio | Não concede permissões que o ator não tem; último administrador protegido | core.test |
| Senhas | PBKDF2-SHA256 100k it. (limite do Workers), política ≥10 caracteres | core.test |
| Bloqueio de conta | 5 falhas → 15 min | core.test |
| MFA | TOTP RFC 6238; exigência por organização | core.test |
| Cifra em repouso (campo) | AES-256-GCM + AAD, rotação com `DATA_KEY_PREVIOUS` | sports/hospital/menus tests verificam texto cifrado no banco |
| Limitação de taxa | Janela fixa em D1, configurável | core.test |
| CSRF | Verificação de Origin em sessões por cookie | core.test |
| Auditoria | Ações sensíveis e leituras clínicas, sem conteúdo clínico no log; exportações auditadas | sports/demo tests |
| LGPD | Consentimento obrigatório (hóspedes), link único com expiração, minimização no resumo da cozinha, portal só do próprio titular | menus/ops tests |
| Cabeçalhos | nosniff, no-referrer, X-Frame-Options, `Cache-Control: no-store` na API | — |
**Limitações:** PBKDF2 com 100k iterações (teto do runtime); sem WAF/antivírus de upload; sem pentest independente; chaves de cifra em segredo do Worker (sem KMS); backup/restore apoia-se no *Time Travel* do D1 e em `wrangler d1 export` — **não houve teste de restauração automatizado**.


---

# Atualização 2026-12-21: segurança, privacidade e LGPD (migration 0009)
Relatório completo, quadro de aceite e riscos residuais: **docs/AUDITORIA_SEGURANCA.md**. Matriz de dados: **docs/LGPD_MATRIZ_DADOS.md**. Incidentes: **docs/INCIDENTES.md**. Minutas jurídicas: **docs/legal/** (requerem revisão jurídica).

## Novas variáveis de ambiente
`ENFORCE_ADMIN_MFA` (padrão: exigido; `0` só em dev/teste), `SESSION_IDLE_MIN` (240), `BULK_EXPORT_LIMIT` (30/h), `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `CONTROLLER_NAME`, `CONTROLLER_CNPJ`, `CONTROLLER_ADDRESS`, `DPO_NAME`, `PRIVACY_EMAIL`, `SUPPORT_EMAIL`. Sem `RESEND_API_KEY`/`EMAIL_FROM` nenhum e-mail é enviado (a recuperação de senha gera o token, mas o usuário não recebe o link).

## Reverter a migration 0009
A migration é aditiva. **Faça backup antes** (`BACKUP_KEY=... node scripts/backup.mjs backup bkp.enc --remote`). Para reverter (perde os dados de sessões-id, consentimentos, solicitações, incidentes e dispositivos criados depois — **os registros de incidentes têm retenção legal: exporte-os antes**):
```sql
DROP TRIGGER IF EXISTS audit_log_no_update;
DROP TRIGGER IF EXISTS audit_log_no_delete;
DROP TABLE IF EXISTS security_incident_events; DROP TABLE IF EXISTS security_incidents;
DROP TABLE IF EXISTS privacy_request_events;   DROP TABLE IF EXISTS privacy_requests;
DROP TABLE IF EXISTS consents; DROP TABLE IF EXISTS user_devices;
DROP TABLE IF EXISTS mfa_recovery_codes; DROP TABLE IF EXISTS password_resets;
DROP INDEX IF EXISTS idx_sessions_id;
ALTER TABLE sessions DROP COLUMN id;  ALTER TABLE sessions DROP COLUMN last_seen_at; ALTER TABLE sessions DROP COLUMN device_label;
ALTER TABLE users DROP COLUMN password_changed_at; ALTER TABLE users DROP COLUMN last_login_at; ALTER TABLE users DROP COLUMN deleted_at;
DELETE FROM d1_migrations WHERE name = '0009_security_privacy.sql';
```
O código desta versão depende dessas colunas: reverta o deploy (Cloudflare → Deployments → rollback) **antes** de reverter o banco.

## Restauração de backup e `audit_log`
Os triggers impedem apagar/alterar a trilha. Por isso `scripts/backup.mjs restore` **não limpa `audit_log`**: restaure sempre em D1 vazio; se o destino já tiver auditoria, o INSERT falha por chave duplicada (intencional).

## Proteção do repositório e da infraestrutura (recomendações — dependem de configuração externa)
GitHub: ativar proteção da `main` (PR + 1 revisão + checks `test`, `security`, `e2e`), 2FA obrigatório para todos, secret scanning e push protection, Dependabot alerts. Cloudflare: 2FA, tokens de API com escopo mínimo e expiração, regras WAF e rate limiting no domínio, alertas de notificação, Access para rotas `/api/admin/*` se houver painel interno. Segredos só via `wrangler secret`/GitHub Secrets; rotacionar `DATA_KEY` com `DATA_KEY_PREVIOUS`. Separar ambientes (dev/homologação/produção) com bancos distintos e **sem dados reais fora de produção**. Acesso excepcional a dados de cliente: somente com convite do próprio cliente (vínculo registrado e auditado); administrador da plataforma não lê dados de organizações por desenho.

## Escopo sugerido para teste de invasão externo
Autenticação/recuperação/MFA, sessões, IDOR/BOLA entre organizações, mass assignment, rotas `/api/admin/*`, uploads e documentos, webhooks/SSRF, exportações, cabeçalhos/CSP, dependências, fluxo de exclusão e exportação de titulares.
