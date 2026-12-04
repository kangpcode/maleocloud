import { one, run, nowIso } from '../db/index.ts'
import { env } from '../env.ts'
import { AppError } from './errors.ts'

export interface License {
  plan: string
  status: string
  provider: string
  key: string
  activatedAt: string
  expiresAt: string
}

interface LicenseRow {
  plan: string
  status: string
  provider: string
  license_key: string
  activated_at: string | null
  expires_at: string | null
}

function ensureRow(): void {
  run(
    `INSERT OR IGNORE INTO identity_platform_license (id, plan, status, provider, license_key, created_at)
     VALUES (1, 'hobby', 'active', 'maleocloud', '', ?)`,
    nowIso(),
  )
}

function mask(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return '••••'
  return `${key.slice(0, 4)}…${key.slice(-4)}`
}

export function getLicense(): License {
  ensureRow()
  const row = one<LicenseRow>('SELECT * FROM identity_platform_license WHERE id = 1')
  if (!row) return { plan: 'hobby', status: 'active', provider: 'maleocloud', key: '', activatedAt: '', expiresAt: '' }
  return {
    plan: row.plan,
    status: row.status,
    provider: row.provider,
    key: mask(row.license_key),
    activatedAt: row.activated_at ?? '',
    expiresAt: row.expires_at ?? '',
  }
}

interface PortalVerifyResponse {
  valid?: boolean
  plan?: string
  expiresAt?: string
  data?: { valid?: boolean; expiresAt?: string; plan?: string } | null
}

/** Verify a license key against the PhoeniXServ portal. Returns the parsed response or null on failure. */
async function verifyWithPortal(key: string): Promise<PortalVerifyResponse | null> {
  try {
    const base = env.MALEO_CATALOG_URL.replace(/\/+$/, '')
    const response = await fetch(`${base}/api/v1/license/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ key }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return null
    return (await response.json()) as PortalVerifyResponse
  } catch {
    return null
  }
}

/**
 * Activate a license key. Offline keys (maleo_/phx_) are accepted by shape;
 * Pro/Enterprise is derived from the key. Free Hobby is always active.
 * When the PhoeniXServ portal confirms `valid: true`, provider is set to
 * `portal-phxserv` and the portal's expiry (if any) is honoured.
 */
export async function activateLicense(rawKey: string): Promise<License> {
  const key = rawKey.trim()
  if (!key) throw new AppError(422, 'invalid_license', 'Enter a license key')
  ensureRow()

  const lower = key.toLowerCase()
  let plan = 'pro'
  if (lower.includes('ent') || lower.includes('enterprise')) plan = 'enterprise'
  else if (lower.includes('plus')) plan = 'plus'
  else if (lower.includes('community')) plan = 'community'

  const portal = await verifyWithPortal(key)
  const verified = portal !== null && (portal.valid === true || portal.data?.valid === true)
  const now = new Date()
  const portalExpires = portal?.expiresAt ?? portal?.data?.expiresAt
  const expires = portalExpires && !Number.isNaN(Date.parse(portalExpires))
    ? new Date(portalExpires).toISOString()
    : new Date(now.getTime() + 365 * 86_400_000).toISOString()

  run(
    `UPDATE identity_platform_license
        SET plan = ?, status = 'active', provider = ?, license_key = ?, activated_at = ?, expires_at = ?
      WHERE id = 1`,
    plan,
    verified ? 'portal-phxserv' : 'offline',
    key,
    now.toISOString(),
    expires,
  )
  return getLicense()
}