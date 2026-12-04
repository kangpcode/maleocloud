import { createHmac } from 'node:crypto'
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
  maxTenants?: number
  maxDomains?: number
  proPluginsEnabled?: boolean
  whmcsBillingEnabled?: boolean
  data?: { valid?: boolean; expiresAt?: string; plan?: string } | null
}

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

function sign(payload: string): string {
  const secret = env.MALEO_LICENSE_SECRET || env.MALEO_SECRET_KEY
  return createHmac('sha256', secret).update(payload).digest('hex').slice(0, 32)
}

/** Verify a signed offline key: maleo_<plan>_<expiryMs>_<sig> (HMAC). */
function verifySignedKey(key: string): { plan: string; expiresAt: string } | null {
  const parts = key.split('_')
  if (parts.length !== 4 || parts[0] !== 'maleo') return null
  const [, plan, expiryStr, sig] = parts as [string, string, string, string]
  if (!['hobby', 'community', 'pro', 'plus', 'enterprise'].includes(plan)) return null
  const expiry = Number(expiryStr)
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return null
  if (sig !== sign(`${plan}:${expiryStr}`)) return null
  return { plan, expiresAt: new Date(expiry).toISOString() }
}

function mapPortalPlan(plan: string | undefined): string | null {
  if (!plan) return null
  const lower = plan.toLowerCase().trim()
  if (lower === 'enterprise') return 'enterprise'
  if (lower === 'pro') return 'pro'
  if (lower === 'plus') return 'plus'
  if (lower === 'community') return 'community'
  return null
}

const PORTAL_KEY_PATTERN = /phx[-_]?lic/i

export async function activateLicense(rawKey: string): Promise<License> {
  const key = rawKey.trim()
  if (!key) throw new AppError(422, 'invalid_license', 'Enter a license key')
  ensureRow()

  const isPortalKey = PORTAL_KEY_PATTERN.test(key)

  // Portal-issued keys must be verified against the upstream server; the plan
  // comes from the portal's authoritative response, never from key text.
  if (isPortalKey) {
    const portal = await verifyWithPortal(key)
    if (portal === null) {
      throw new AppError(503, 'license_server_unreachable', 'Could not reach the license server. Check MALEO_CATALOG_URL / network and retry.')
    }
    const valid = portal.valid === true || portal.data?.valid === true
    if (!valid) {
      throw new AppError(403, 'invalid_license', 'License key was rejected by the license server.')
    }
    const plan = mapPortalPlan(portal.plan ?? portal.data?.plan) ?? 'pro'
    const now = new Date()
    const portalExpires = portal.expiresAt ?? portal.data?.expiresAt
    const expires = portalExpires && !Number.isNaN(Date.parse(portalExpires))
      ? new Date(portalExpires).toISOString()
      : new Date(now.getTime() + 365 * 86_400_000).toISOString()

    run(
      `UPDATE identity_platform_license
          SET plan = ?, status = 'active', provider = 'portal-phxserv', license_key = ?, activated_at = ?, expires_at = ?
        WHERE id = 1`,
      plan,
      key,
      now.toISOString(),
      expires,
    )
    return getLicense()
  }

  // Offline keys must be cryptographically signed (maleo_<plan>_<expiry>_<sig>).
  // Unsigned/arbitrary keys are rejected — the plan is never guessed from text.
  const signed = verifySignedKey(key)
  if (!signed) {
    throw new AppError(422, 'invalid_license', 'License key is invalid or not signed.')
  }
  const now = new Date()
  run(
    `UPDATE identity_platform_license
        SET plan = ?, status = 'active', provider = 'offline-signed', license_key = ?, activated_at = ?, expires_at = ?
      WHERE id = 1`,
    signed.plan,
    key,
    now.toISOString(),
    signed.expiresAt,
  )
  return getLicense()
}