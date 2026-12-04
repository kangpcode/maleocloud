-- ===========================================================================
-- Project files (file manager) — metadata; bytes live in the content-addressed
-- artifact blob store (MALEO_ARTIFACT_ROOT/blobs).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS hosting_project_files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES hosting_projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  blob_ref TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES identity_users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, path)
);
CREATE INDEX IF NOT EXISTS idx_project_files_project ON hosting_project_files(project_id, path);