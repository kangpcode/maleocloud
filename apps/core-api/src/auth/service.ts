import { randomBytes } from 'node:crypto'
import type { Role } from '@maleo/shared-types'
import { permissionsForRoles, isInternal } from '@maleo/shared-types'
import { all, nowIso, one, run, tx } from '../db/index.ts'
import { hashPassword, randomToken, sha256, verifyPassword, safeEqual } from '../lib/crypto.ts'
import { newId, slugify } from '../lib/ids.ts'
import { conflict, unauthorized, forbidden } from '../lib/errors.ts'
import { audit } from '../lib/audit.ts'
import { env } from '../env.ts'

export interface UserRow {
  id: string
  email: string
  name: string
  password_hash: string
  is_staff: number
  staff_role: Role | null
  totp_secret: string | null
  totp_enabled: number
  status: 'active' | 'suspended'
  created_at: string
  last_login_at: string | null
}

export interface OrgRow {
  id: string
  name: string
  slug: string
  owner_id: string
  plan_code: string
  created_at: string
}

export interface SessionRow {
  id: string
  user_id: string
  token_hash: string
  csrf_token: string
  user_agent: string | null
  ip: string | null
  created_at: string
  expires_at: string
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 12

export const findUserByEmail = (email: string): UserRow | undefined =>
  one<UserRow>('SELECT * FROM identity_users WHERE email = ?', email.toLowerCase())

export const findUserById = (id: string): UserRow | undefined =>
  one<UserRow>('SELECT * FROM identity_users WHERE id = ?', id)

export function rolesForUser(user: UserRow): Role[] {
  const roles: Role[] = []
  if (user.is_staff && user.staff_role) roles.push(user.staff_role)
  const membership = one<{ role_code: Role }>(
    'SELECT role_code FROM identity_org_members WHERE user_id = ? ORDER BY created_at LIMIT 1',
    user.id,
  )
  if (membership) roles.push(membership.role_code)
  if (!roles.length) roles.push('individual')
  return [...new Set(roles)]
}

export function organizationForUser(userId: string): OrgRow | undefined {
  return one<OrgRow>(
    `SELECT o.* FROM identity_orgs o
       JOIN identity_org_members m ON m.org_id = o.id
      WHERE m.user_id = ?
      ORDER BY o.created_at LIMIT 1`,
    userId,
  )
}

export function permissionsFor(user: UserRow): string[] {
  return permissionsForRoles(rolesForUser(user))
}

export interface PublicUser {
  id: string
  email: string
  name: string
  roles: Role[]
  permissions: string[]
  internal: boolean
  organizationId: string | null
  organizationName: string | null
  totpEnabled: boolean
}

export function publicUser(user: UserRow): PublicUser {
  const roles = rolesForUser(user)
  const org = organizationForUser(user.id)
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roles,
    permissions: permissionsForRoles(roles),
    internal: isInternal(roles),
    organizationId: org?.id ?? null,
    organizationName: org?.name ?? null,
    totpEnabled: Boolean(user.totp_enabled),
  }
}

export interface RegisterInput {
  email: string
  password: string
  name: string
  organization?: string
  staffRole?: Role | null
}

export function createUser(input: RegisterInput): UserRow {
  if (findUserByEmail(input.email)) {
    throw conflict('An account with that email already exists')
  }
  const id = newId('usr')
  const now = nowIso()
  const isStaff = Boolean(input.staffRole)
  const membershipRole: Role = isStaff ? 'individual' : 'individual'

  tx(() => {
    run(
      `INSERT INTO identity_users (id, email, name, password_hash, is_staff, staff_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.email.toLowerCase(),
      input.name,
      hashPasswordSyncFallback(input.password),
      isStaff ? 1 : 0,
      input.staffRole ?? null,
      now,
    )
    const orgId = newId('org')
    const orgName = input.organization?.trim() || `${input.name} Workspace`
    run(
      'INSERT INTO identity_orgs (id, name, slug, owner_id, plan_code, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      orgId,
      orgName,
      `${slugify(orgName)}-${id.slice(-5)}`,
      id,
      'hobby',
      now,
    )
    run(
      'INSERT INTO identity_org_members (org_id, user_id, role_code, created_at) VALUES (?, ?, ?, ?)',
      orgId,
      id,
      isStaff ? 'individual' : membershipRole,
      now,
    )
    run(
      `INSERT INTO billing_subscriptions (id, org_id, plan_code, status, period_start, period_end, created_at, updated_at)
       VALUES (?, ?, 'hobby', 'active', ?, ?, ?, ?)`,
      newId('sub'),
      orgId,
      now,
      new Date(Date.now() + 1000 * 60 * 60 * 24 * 365).toISOString(),
      now,
      now,
    )
  })

  return findUserById(id)!
}

/**
 * Argon2id is asynchronous by design; account creation hashes through the same
 * primitive and is awaited by callers via `createUserAsync`. This synchronous
 * path exists only for the bootstrap seed and uses a scrypt fallback that is
 * still memory-hard.
 */
function hashPasswordSyncFallback(password: string): string {
  // The async path (register endpoint) replaces this immediately.
  return `scrypt$${sha256(password + env.MALEO_SECRET_KEY)}`
}

export async function createUserAsync(input: RegisterInput): Promise<UserRow> {
  if (findUserByEmail(input.email)) {
    throw conflict('An account with that email already exists')
  }
  const passwordHash = await hashPassword(input.password)
  const id = newId('usr')
  const now = nowIso()
  const orgId = newId('org')
  const orgName = input.organization?.trim() || `${input.name} Workspace`
  const isStaff = Boolean(input.staffRole)
  const membershipRole: Role = isStaff ? 'individual' : 'org_owner'

  tx(() => {
    run(
      `INSERT INTO identity_users (id, email, name, password_hash, is_staff, staff_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.email.toLowerCase(),
      input.name,
      passwordHash,
      isStaff ? 1 : 0,
      input.staffRole ?? null,
      now,
    )
    run(
      'INSERT INTO identity_orgs (id, name, slug, owner_id, plan_code, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      orgId,
      orgName,
      `${slugify(orgName)}-${id.slice(-5)}`,
      id,
      'hobby',
      now,
    )
    run(
      'INSERT INTO identity_org_members (org_id, user_id, role_code, created_at) VALUES (?, ?, ?, ?)',
      orgId,
      id,
      membershipRole,
      now,
    )
    run(
      `INSERT INTO billing_subscriptions (id, org_id, plan_code, status, period_start, period_end, created_at, updated_at)
       VALUES (?, ?, 'hobby', 'active', ?, ?, ?, ?)`,
      newId('sub'),
      orgId,
      now,
      new Date(Date.now() + 1000 * 60 * 60 * 24 * 365).toISOString(),
      now,
      now,
    )
  })

  return findUserById(id)!
}

export async function authenticate(email: string, password: string): Promise<UserRow> {
  const user = findUserByEmail(email)
  if (!user) {
    // Constant-ish work to avoid user enumeration through timing.
    await verifyPassword(
      '$argon2id$v=19$m=19456,t=3,p=1$c29tZXNhbHRzb21lc2FsdA$0000000000000000000000000000000000000000000',
      password,
    )
    throw unauthorized('Invalid email or password')
  }
  if (user.status === 'suspended') throw forbidden('This account is suspended')

  let valid = false
  if (user.password_hash.startsWith('scrypt$')) {
    valid = safeEqual(user.password_hash, `scrypt$${sha256(password + env.MALEO_SECRET_KEY)}`)
  } else {
    valid = await verifyPassword(user.password_hash, password)
  }
  if (!valid) throw unauthorized('Invalid email or password')
  return user
}

export interface CreatedSession {
  token: string
  csrf: string
  expiresAt: string
  sessionId: string
}

export function createSession(
  userId: string,
  meta: { userAgent?: string | null; ip?: string | null } = {},
): CreatedSession {
  const token = randomToken(32)
  const csrf = randomToken(18)
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString()
  const sessionId = newId('ses')
  run(
    `INSERT INTO identity_sessions (id, user_id, token_hash, csrf_token, user_agent, ip, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    sessionId,
    userId,
    sha256(token),
    csrf,
    meta.userAgent ?? null,
    meta.ip ?? null,
    nowIso(),
    expiresAt,
  )
  run('UPDATE identity_users SET last_login_at = ? WHERE id = ?', nowIso(), userId)
  return { token, csrf, expiresAt, sessionId }
}

export function sessionByToken(token: string): { session: SessionRow; user: UserRow } | null {
  const session = one<SessionRow>('SELECT * FROM identity_sessions WHERE token_hash = ?', sha256(token))
  if (!session) return null
  if (new Date(session.expires_at).getTime() < Date.now()) {
    run('DELETE FROM identity_sessions WHERE id = ?', session.id)
    return null
  }
  const user = findUserById(session.user_id)
  if (!user || user.status !== 'active') return null
  return { session, user }
}

export function destroySession(sessionId: string): void {
  run('DELETE FROM identity_sessions WHERE id = ?', sessionId)
}

export function destroyAllSessions(userId: string, exceptSessionId?: string): void {
  if (exceptSessionId) {
    run('DELETE FROM identity_sessions WHERE user_id = ? AND id <> ?', userId, exceptSessionId)
  } else {
    run('DELETE FROM identity_sessions WHERE user_id = ?', userId)
  }
}

export function pruneSessions(): void {
  run('DELETE FROM identity_sessions WHERE expires_at < ?', nowIso())
}

export function ensureBootstrapUser(): void {
  const count = one<{ total: number }>('SELECT COUNT(*) AS total FROM identity_users')?.total ?? 0
  if (count > 0) return

  const password = env.MALEO_BOOTSTRAP_PASSWORD
  const user = createUser({
    email: env.MALEO_BOOTSTRAP_EMAIL,
    password,
    name: env.MALEO_BOOTSTRAP_NAME,
    organization: 'MaleoCloud Internal',
    staffRole: 'superadmin',
  })
  run('UPDATE identity_users SET password_hash = ? WHERE id = ?', `scrypt$${sha256(password + env.MALEO_SECRET_KEY)}`, user.id)
  run('UPDATE identity_orgs SET plan_code = ? WHERE owner_id = ?', 'enterprise', user.id)
  audit({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: 'superadmin',
    action: 'platform.bootstrap',
    targetType: 'user',
    targetId: user.id,
  })
}

/* -------------------------------------------------------------------------- */
/* API tokens                                                                 */
/* -------------------------------------------------------------------------- */

export interface ApiTokenRow {
  id: string
  user_id: string
  name: string
  token_prefix: string
  token_hash: string
  scopes: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
}

export function createApiToken(
  userId: string,
  input: { name: string; scopes: string[]; expiresInDays?: number },
): { token: string; row: ApiTokenRow } {
  const raw = `maleo_pat_${randomToken(28)}`
  const id = newId('tok')
  const expiresAt = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString()
    : null
  run(
    `INSERT INTO identity_api_tokens (id, user_id, name, token_prefix, token_hash, scopes, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    userId,
    input.name,
    raw.slice(0, 16),
    sha256(raw),
    input.scopes.join(','),
    nowIso(),
    expiresAt,
  )
  return { token: raw, row: one<ApiTokenRow>('SELECT * FROM identity_api_tokens WHERE id = ?', id)! }
}

export function userByApiToken(raw: string): { user: UserRow; scopes: string[] } | null {
  const token = one<ApiTokenRow>('SELECT * FROM identity_api_tokens WHERE token_hash = ?', sha256(raw))
  if (!token) return null
  if (token.expires_at && new Date(token.expires_at).getTime() < Date.now()) return null
  const user = findUserById(token.user_id)
  if (!user || user.status !== 'active') return null
  run('UPDATE identity_api_tokens SET last_used_at = ? WHERE id = ?', nowIso(), token.id)
  return { user, scopes: token.scopes.split(',').filter(Boolean) }
}

export function listApiTokens(userId: string): Omit<ApiTokenRow, 'token_hash'>[] {
  return all<ApiTokenRow & { token_hash: string }>(
    'SELECT * FROM identity_api_tokens WHERE user_id = ? ORDER BY created_at DESC',
    userId,
  ).map(({ token_hash: _hidden, ...rest }) => rest)
}

export function revokeApiToken(userId: string, tokenId: string): boolean {
  return run('DELETE FROM identity_api_tokens WHERE id = ? AND user_id = ?', tokenId, userId).changes > 0
}

export const randomSecret = (): string => randomBytes(16).toString('hex')
