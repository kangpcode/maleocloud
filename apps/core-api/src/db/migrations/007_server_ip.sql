-- ===========================================================================
-- Server IP — the address end users point their custom domains at (A record).
-- Superadmin can set it explicitly; when blank the control plane auto-detects
-- the host's public IP. Surfaced in Domains & DNS as "point your domain here".
-- ===========================================================================

ALTER TABLE identity_platform_settings ADD COLUMN server_ip TEXT NOT NULL DEFAULT '';