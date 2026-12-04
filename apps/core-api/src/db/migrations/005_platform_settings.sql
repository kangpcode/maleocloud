-- ===========================================================================
-- Platform settings — a single row the Superadmin controls (main domain,
-- panel/api domains, fallback domain, region and ACME contact). The Gungnirfile
-- renderer reads this so the edge identity is configurable at runtime.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS identity_platform_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  main_domain TEXT NOT NULL DEFAULT 'maleocloud.id',
  panel_domain TEXT NOT NULL DEFAULT 'panel.maleocloud.id',
  api_domain TEXT NOT NULL DEFAULT 'api.maleocloud.id',
  fallback_domain TEXT NOT NULL DEFAULT 'fallback.maleocloud.id',
  region TEXT NOT NULL DEFAULT 'id-bdg-1',
  acme_email TEXT NOT NULL DEFAULT 'ops@maleocloud.id',
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO identity_platform_settings (id, updated_at)
VALUES (1, datetime('now'));