-- ===========================================================================
-- MaleoCloud control plane — initial schema
-- Local engine: SQLite (node:sqlite). Table prefixes mirror the PostgreSQL
-- schemas in infra/postgres/001_schema.sql (identity.*, hosting.*, billing.*,
-- operations.*). The repository layer sticks to the SQL subset both share.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS identity_roles (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('internal', 'customer'))
);

CREATE TABLE IF NOT EXISTS identity_permissions (
  code TEXT PRIMARY KEY,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS identity_role_permissions (
  role_code TEXT NOT NULL REFERENCES identity_roles(code) ON DELETE CASCADE,
  permission_code TEXT NOT NULL REFERENCES identity_permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE IF NOT EXISTS identity_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_staff INTEGER NOT NULL DEFAULT 0,
  staff_role TEXT REFERENCES identity_roles(code),
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS identity_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON identity_sessions(user_id);

CREATE TABLE IF NOT EXISTS identity_orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'hobby',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS identity_org_members (
  org_id TEXT NOT NULL REFERENCES identity_orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL REFERENCES identity_roles(code),
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON identity_org_members(user_id);

CREATE TABLE IF NOT EXISTS identity_api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS identity_audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_email TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  meta TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON identity_audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS identity_device_codes (
  device_code TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES identity_users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'consumed', 'expired')),
  client TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  approved_at TEXT
);

CREATE TABLE IF NOT EXISTS identity_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES identity_users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON identity_notifications(user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Billing
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS billing_plans (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_idr INTEGER NOT NULL,
  vcpu REAL NOT NULL,
  ram_mb INTEGER NOT NULL,
  disk_gb INTEGER NOT NULL,
  bandwidth_gb INTEGER NOT NULL,
  max_projects INTEGER NOT NULL,
  max_domains INTEGER NOT NULL,
  max_databases INTEGER NOT NULL,
  build_priority TEXT NOT NULL,
  sla TEXT NOT NULL,
  badge TEXT,
  sort_order INTEGER NOT NULL,
  features TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES identity_orgs(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL REFERENCES billing_plans(code),
  status TEXT NOT NULL CHECK (status IN ('active', 'grace', 'suspended', 'cancelled')),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subs_org ON billing_subscriptions(org_id);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES identity_orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES identity_users(id),
  plan_code TEXT NOT NULL,
  amount_idr INTEGER NOT NULL,
  unique_code INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'failed')),
  provider TEXT NOT NULL CHECK (provider IN ('duitku', 'manual')),
  provider_reference TEXT,
  payment_method TEXT,
  payment_url TEXT,
  va_number TEXT,
  qr_string TEXT,
  bank_account_id TEXT,
  expires_at TEXT NOT NULL,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoices_org ON billing_invoices(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON billing_invoices(status);

CREATE TABLE IF NOT EXISTS billing_manual_proofs (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES billing_invoices(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sender_name TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proofs_invoice ON billing_manual_proofs(invoice_id);

CREATE TABLE IF NOT EXISTS billing_bank_accounts (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL,
  payload TEXT,
  processed_at TEXT NOT NULL,
  UNIQUE (provider, event_key)
);

CREATE TABLE IF NOT EXISTS billing_community_verifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES identity_orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (path IN ('open_source', 'academic', 'ecosystem')),
  repository_url TEXT,
  institution_email TEXT,
  statement TEXT NOT NULL,
  auto_check TEXT NOT NULL,
  auto_check_detail TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  review_note TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  renew_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_status ON billing_community_verifications(status, created_at DESC);

CREATE TABLE IF NOT EXISTS billing_quotes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  vcpu INTEGER NOT NULL,
  ram_mb INTEGER NOT NULL,
  disk_gb INTEGER NOT NULL,
  bandwidth_gb INTEGER NOT NULL,
  database_gb INTEGER NOT NULL,
  monthly_idr INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Hosting
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS hosting_nodes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  address TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online', 'degraded', 'offline', 'unknown')),
  role TEXT NOT NULL DEFAULT 'runtime',
  capacity_vcpu REAL NOT NULL DEFAULT 0,
  capacity_ram_mb INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  meta TEXT
);

CREATE TABLE IF NOT EXISTS hosting_projects (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES identity_orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  framework TEXT NOT NULL DEFAULT 'static',
  repository TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  node_id TEXT REFERENCES hosting_nodes(id),
  active_deployment_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (org_id, slug)
);

CREATE TABLE IF NOT EXISTS hosting_deployments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'preview')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'building', 'ready', 'failed', 'cancelled')),
  framework TEXT NOT NULL,
  commit_ref TEXT,
  commit_message TEXT,
  artifact_hash TEXT,
  artifact_path TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  log_path TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS idx_deployments_project ON hosting_deployments(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hosting_env_vars (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  environment TEXT NOT NULL,
  key TEXT NOT NULL,
  value_enc TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, environment, key)
);

CREATE TABLE IF NOT EXISTS hosting_routes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  hostname TEXT NOT NULL,
  path_prefix TEXT NOT NULL DEFAULT '/',
  deployment_id TEXT REFERENCES hosting_deployments(id) ON DELETE SET NULL,
  tls INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (hostname, path_prefix)
);

CREATE TABLE IF NOT EXISTS hosting_ssl_certificates (
  id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL UNIQUE,
  issuer TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('issued', 'pending', 'expiring', 'failed')),
  issued_at TEXT,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS hosting_databases (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  engine TEXT NOT NULL CHECK (engine IN ('sqlite', 'postgresql', 'mariadb', 'redis', 'mongodb')),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('provisioning', 'ready', 'error')),
  size_bytes INTEGER NOT NULL DEFAULT 0,
  connection_enc TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS hosting_dns_zones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  domain TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hosting_dns_records (
  id TEXT PRIMARY KEY,
  zone_id TEXT NOT NULL REFERENCES hosting_dns_zones(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  ttl INTEGER NOT NULL DEFAULT 3600,
  priority INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hosting_cron_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  schedule TEXT NOT NULL,
  command TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  last_run_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hosting_backups (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  artifact_path TEXT,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Operations
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ops_kpi_definitions (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('percent', 'ms', 'idr', 'count', 'ratio')),
  target REAL NOT NULL,
  division TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'higher' CHECK (direction IN ('higher', 'lower'))
);

CREATE TABLE IF NOT EXISTS ops_kpi_records (
  id TEXT PRIMARY KEY,
  definition_code TEXT NOT NULL REFERENCES ops_kpi_definitions(code) ON DELETE CASCADE,
  period TEXT NOT NULL,
  value REAL NOT NULL,
  recorded_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (definition_code, period)
);

CREATE TABLE IF NOT EXISTS ops_timelines (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('roadmap', 'maintenance', 'incident', 'release')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'cancelled')),
  visibility TEXT NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal', 'public')),
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  description TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_timeline_events (
  id TEXT PRIMARY KEY,
  timeline_id TEXT NOT NULL REFERENCES ops_timelines(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('minor', 'major', 'critical')),
  status TEXT NOT NULL DEFAULT 'investigating'
    CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  summary TEXT,
  timeline_id TEXT REFERENCES ops_timelines(id) ON DELETE SET NULL,
  started_at TEXT NOT NULL,
  resolved_at TEXT,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS ops_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'in_progress', 'review', 'done')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  assignee_id TEXT REFERENCES identity_users(id) ON DELETE SET NULL,
  due_at TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON ops_tasks(status);

CREATE TABLE IF NOT EXISTS ops_task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES ops_tasks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_shift_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('morning', 'afternoon', 'night', 'oncall'))
);

CREATE TABLE IF NOT EXISTS ops_shift_schedules (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES ops_shift_templates(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'attending', 'completed', 'missed')),
  UNIQUE (template_id, user_id, date)
);
CREATE INDEX IF NOT EXISTS idx_shift_date ON ops_shift_schedules(date);

CREATE TABLE IF NOT EXISTS ops_shift_attendances (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES ops_shift_schedules(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  check_in_at TEXT NOT NULL,
  check_out_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS ops_shift_handovers (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES ops_shift_schedules(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_shift_swap_requests (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES ops_shift_schedules(id) ON DELETE CASCADE,
  from_user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Control-plane infrastructure
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  dispatched_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_pending ON system_events(status, created_at);
