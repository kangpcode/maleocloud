-- ===========================================================================
-- Default project domain — the base domain under which every project gets an
-- automatic subdomain (Vercel-style), e.g. `my-app.maleo.app`. Superadmin
-- controlled; the project-creation service reads it to mint unique hostnames.
-- ===========================================================================

ALTER TABLE identity_platform_settings ADD COLUMN project_domain TEXT NOT NULL DEFAULT 'maleo.app';