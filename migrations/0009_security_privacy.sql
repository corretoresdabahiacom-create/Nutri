-- NutriVida Pro - 0009 segurança, privacidade e LGPD
-- Reversão: ver docs/SECURITY.md (seção "Reverter a migration 0009"). Todas as alterações são aditivas.

-- Sessões identificáveis (listar/encerrar), última atividade (ociosidade) e rótulo de dispositivo
ALTER TABLE sessions ADD COLUMN id TEXT;
ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;
ALTER TABLE sessions ADD COLUMN device_label TEXT;
UPDATE sessions SET id = lower(hex(randomblob(16))), last_seen_at = created_at WHERE id IS NULL;
CREATE UNIQUE INDEX idx_sessions_id ON sessions(id);

ALTER TABLE users ADD COLUMN password_changed_at TEXT;
ALTER TABLE users ADD COLUMN last_login_at TEXT;
ALTER TABLE users ADD COLUMN deleted_at TEXT;

-- Recuperação de senha: só o hash do token é guardado; uso único; expira em minutos
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, ip TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_pwreset_user ON password_resets(user_id);

-- Códigos de recuperação de MFA (hash; cada código vale uma vez)
CREATE TABLE mfa_recovery_codes (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE, used_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_mfarec_user ON mfa_recovery_codes(user_id);

-- Dispositivos conhecidos (identificação proporcional: navegador + sistema, sem fingerprinting)
CREATE TABLE user_devices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device_hash TEXT NOT NULL, label TEXT NOT NULL,
  first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, UNIQUE(user_id, device_hash)
);

-- Registro de consentimentos / aceites (texto exato, versão, data, ação, forma)
CREATE TABLE consents (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, org_id TEXT, purpose TEXT NOT NULL, version TEXT NOT NULL,
  text TEXT NOT NULL, text_hash TEXT NOT NULL, action TEXT NOT NULL, method TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_consents_user ON consents(user_id, purpose, created_at);

-- Solicitações de titulares (usuários da plataforma) com protocolo, prazo e histórico
CREATE TABLE privacy_requests (
  id TEXT PRIMARY KEY, protocol TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, org_id TEXT, kind TEXT NOT NULL,
  detail TEXT, status TEXT NOT NULL DEFAULT 'received', due_at TEXT NOT NULL, resolution TEXT, resolved_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_privreq_user ON privacy_requests(user_id);
CREATE INDEX idx_privreq_org ON privacy_requests(org_id, status);
CREATE TABLE privacy_request_events (
  id TEXT PRIMARY KEY, request_id TEXT NOT NULL, actor_user_id TEXT, status TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_privreqev_req ON privacy_request_events(request_id);

-- Incidentes de segurança (retenção mínima de 5 anos; sem exclusão pela aplicação)
CREATE TABLE security_incidents (
  id TEXT PRIMARY KEY, protocol TEXT NOT NULL UNIQUE, org_id TEXT, detected_at TEXT NOT NULL, severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', category TEXT NOT NULL, description TEXT NOT NULL, data_affected TEXT,
  subjects_estimate INTEGER, containment TEXT, root_cause TEXT, anpd_required INTEGER NOT NULL DEFAULT 0,
  anpd_deadline TEXT, anpd_notified_at TEXT, subjects_notified_at TEXT, resolved_at TEXT, retain_until TEXT NOT NULL,
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_incidents_status ON security_incidents(status, detected_at);
CREATE TABLE security_incident_events (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL, actor_user_id TEXT, kind TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_incev_inc ON security_incident_events(incident_id);

-- Registro de auditoria imutável: sem UPDATE; DELETE só após 5 anos (retenção mínima)
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log é imutável');
END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
WHEN OLD.ts > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 years')
BEGIN
  SELECT RAISE(ABORT, 'audit_log: retenção mínima de 5 anos');
END;
