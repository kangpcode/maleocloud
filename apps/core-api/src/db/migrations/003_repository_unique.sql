CREATE UNIQUE INDEX IF NOT EXISTS idx_hosting_projects_repository
  ON hosting_projects(repository)
  WHERE repository IS NOT NULL;
