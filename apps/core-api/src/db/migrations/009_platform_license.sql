-- ===========================================================================
-- Platform license — a single row. A free Hobby license is provisioned at
-- install; Superadmin activates a Pro/Enterprise key (optionally verified
-- against portal-phxserv.vercel.app).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS identity_platform_license (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  plan TEXT NOT NULL DEFAULT 'hobby',
  status TEXT NOT NULL DEFAULT 'active',
  provider TEXT NOT NULL DEFAULT 'maleocloud',
  license_key TEXT NOT NULL DEFAULT '',
  activated_at TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO identity_platform_license (id, created_at)
VALUES (1, datetime('now'));