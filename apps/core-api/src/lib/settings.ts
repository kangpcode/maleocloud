import { one, run, nowIso } from '../db/index.ts'

export interface PlatformSettings {
  mainDomain: string
  panelDomain: string
  apiDomain: string
  fallbackDomain: string
  projectDomain: string
  serverIp: string
  region: string
  acmeEmail: string
  updatedAt: string
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  mainDomain: 'maleocloud.id',
  panelDomain: 'panel.maleocloud.id',
  apiDomain: 'api.maleocloud.id',
  fallbackDomain: 'fallback.maleocloud.id',
  projectDomain: 'maleo.app',
  serverIp: '',
  region: 'id-bdg-1',
  acmeEmail: 'ops@maleocloud.id',
  updatedAt: '',
}

interface SettingsRow {
  main_domain: string
  panel_domain: string
  api_domain: string
  fallback_domain: string
  project_domain: string
  server_ip: string
  region: string
  acme_email: string
  updated_at: string
}

function ensureRow(): void {
  run(
    `INSERT OR IGNORE INTO identity_platform_settings
       (id, main_domain, panel_domain, api_domain, fallback_domain, project_domain, server_ip, region, acme_email, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    DEFAULT_SETTINGS.mainDomain,
    DEFAULT_SETTINGS.panelDomain,
    DEFAULT_SETTINGS.apiDomain,
    DEFAULT_SETTINGS.fallbackDomain,
    DEFAULT_SETTINGS.projectDomain,
    DEFAULT_SETTINGS.serverIp,
    DEFAULT_SETTINGS.region,
    DEFAULT_SETTINGS.acmeEmail,
    nowIso(),
  )
}

export function getSettings(): PlatformSettings {
  ensureRow()
  const row = one<SettingsRow>('SELECT * FROM identity_platform_settings WHERE id = 1')
  if (!row) return { ...DEFAULT_SETTINGS }
  return {
    mainDomain: row.main_domain || DEFAULT_SETTINGS.mainDomain,
    panelDomain: row.panel_domain || DEFAULT_SETTINGS.panelDomain,
    apiDomain: row.api_domain || DEFAULT_SETTINGS.apiDomain,
    fallbackDomain: row.fallback_domain || DEFAULT_SETTINGS.fallbackDomain,
    projectDomain: row.project_domain || DEFAULT_SETTINGS.projectDomain,
    serverIp: row.server_ip ?? '',
    region: row.region || DEFAULT_SETTINGS.region,
    acmeEmail: row.acme_email || DEFAULT_SETTINGS.acmeEmail,
    updatedAt: row.updated_at,
  }
}

export function updateSettings(patch: Partial<Omit<PlatformSettings, 'updatedAt'>>): PlatformSettings {
  ensureRow()
  const current = getSettings()
  const next: PlatformSettings = {
    mainDomain: patch.mainDomain ?? current.mainDomain,
    panelDomain: patch.panelDomain ?? current.panelDomain,
    apiDomain: patch.apiDomain ?? current.apiDomain,
    fallbackDomain: patch.fallbackDomain ?? current.fallbackDomain,
    projectDomain: patch.projectDomain ?? current.projectDomain,
    serverIp: patch.serverIp ?? current.serverIp,
    region: patch.region ?? current.region,
    acmeEmail: patch.acmeEmail ?? current.acmeEmail,
    updatedAt: nowIso(),
  }
  run(
    `UPDATE identity_platform_settings
        SET main_domain = ?, panel_domain = ?, api_domain = ?, fallback_domain = ?,
            project_domain = ?, server_ip = ?, region = ?, acme_email = ?, updated_at = ?
      WHERE id = 1`,
    next.mainDomain,
    next.panelDomain,
    next.apiDomain,
    next.fallbackDomain,
    next.projectDomain,
    next.serverIp,
    next.region,
    next.acmeEmail,
    next.updatedAt,
  )
  return next
}