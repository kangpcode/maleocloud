-- ===========================================================================
-- Customer panel modules: runtimes, mail hosting, marketplace starters.
-- Mirrors hosting.runtime_configs / hosting.mail_* / hosting.starters in the
-- PostgreSQL DDL. Nothing here fabricates runtime state: a row records desired
-- configuration, and the API reports whether maleod/MTA can apply it.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS hosting_runtime_configs (
  project_id TEXT PRIMARY KEY REFERENCES hosting_projects(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  version TEXT NOT NULL,
  worker_count INTEGER NOT NULL DEFAULT 1,
  profile TEXT NOT NULL DEFAULT 'production' CHECK (profile IN ('dev', 'production', 'high_concurrency')),
  start_command TEXT,
  health_path TEXT NOT NULL DEFAULT '/healthz',
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hosting_mail_domains (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  domain TEXT NOT NULL UNIQUE,
  dkim_selector TEXT NOT NULL DEFAULT 'maleo',
  dkim_public TEXT NOT NULL,
  dkim_private_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_dns' CHECK (status IN ('pending_dns', 'active', 'disabled')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hosting_mailboxes (
  id TEXT PRIMARY KEY,
  mail_domain_id TEXT NOT NULL REFERENCES hosting_mail_domains(id) ON DELETE CASCADE,
  local_part TEXT NOT NULL,
  password_enc TEXT NOT NULL,
  quota_mb INTEGER NOT NULL DEFAULT 1024,
  status TEXT NOT NULL DEFAULT 'pending_mta' CHECK (status IN ('pending_mta', 'active', 'suspended')),
  created_at TEXT NOT NULL,
  UNIQUE (mail_domain_id, local_part)
);
CREATE INDEX IF NOT EXISTS idx_mailboxes_domain ON hosting_mailboxes(mail_domain_id);

CREATE TABLE IF NOT EXISTS hosting_mail_forwarders (
  id TEXT PRIMARY KEY,
  mail_domain_id TEXT NOT NULL REFERENCES hosting_mail_domains(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  destination TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (mail_domain_id, source)
);

CREATE TABLE IF NOT EXISTS hosting_starters (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  framework TEXT NOT NULL,
  tagline TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  first_class INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 100
);
