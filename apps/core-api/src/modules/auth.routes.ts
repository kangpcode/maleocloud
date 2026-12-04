import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { loginSchema, registerSchema, totpVerifySchema, deviceApproveSchema } from '@maleo/shared-types'
import {
  authenticate,
  createSession,
  createUserAsync,
  destroyAllSessions,
  destroySession,
  findUserById,
  publicUser,
} from '../auth/service.ts'
import { authenticate as authContext, assertCsrf, SESSION_COOKIE, CSRF_COOKIE } from '../auth/context.ts'
import { AppError, notFound, parse, unauthorized } from '../lib/errors.ts'
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../auth/totp.ts'
import { run, one, all, nowIso } from '../db/index.ts'
import { audit } from '../lib/audit.ts'
import { newId } from '../lib/ids.ts'
import { env, isProduction } from '../env.ts'
import { randomToken } from '../lib/crypto.ts'
import { createApiToken } from '../auth/service.ts'
import { permissionsForRoles, type Role } from '@maleo/shared-types'

const deviceCodeSchema = z.object({ client: z.string().trim().min(2).max(60).default('maleo-cli') })
const deviceTokenSchema = z.object({ deviceCode: z.string().trim().min(10).max(120) })

export function registerAuthRoutes(app: FastifyInstance): void {
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: isProduction,
    path: '/',
  }

  app.post('/api/v1/auth/register', async (request, reply) => {
    const payload = parse(registerSchema, request.body)
    const user = await createUserAsync(payload)
    const session = createSession(user.id, {
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip,
    })
    audit({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: 'org_owner',
      action: 'auth.register',
      targetType: 'user',
      targetId: user.id,
      ip: request.ip,
    })
    reply.setCookie(SESSION_COOKIE, session.token, cookieOptions)
    reply.setCookie(CSRF_COOKIE, session.csrf, { ...cookieOptions, httpOnly: false })
    return { user: publicUser(user), csrf: session.csrf }
  })

  app.post('/api/v1/auth/login', async (request, reply) => {
    const payload = parse(loginSchema, request.body)
    const user = await authenticate(payload.email, payload.password)

    if (user.totp_enabled) {
      if (!payload.totp) {
        throw new AppError(401, 'totp_required', 'Enter your authenticator code to continue')
      }
      if (!user.totp_secret || !verifyTotp(user.totp_secret, payload.totp)) {
        throw unauthorized('Invalid authenticator code')
      }
    }

    const session = createSession(user.id, {
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip,
    })
    audit({
      actorId: user.id,
      actorEmail: user.email,
      action: 'auth.login',
      targetType: 'session',
      targetId: session.sessionId,
      ip: request.ip,
      meta: { totp: Boolean(user.totp_enabled) },
    })
    reply.setCookie(SESSION_COOKIE, session.token, cookieOptions)
    reply.setCookie(CSRF_COOKIE, session.csrf, { ...cookieOptions, httpOnly: false })
    return { user: publicUser(user), csrf: session.csrf }
  })

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const context = authContext(request)
    assertCsrf(request, context)
    if (context.sessionId) destroySession(context.sessionId)
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    reply.clearCookie(CSRF_COOKIE, { path: '/' })
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'auth.logout',
      ip: request.ip,
    })
    return { ok: true }
  })

  app.get('/api/v1/auth/me', async (request) => {
    const context = authContext(request)
    return {
      user: context.viewer,
      via: context.via,
      sessions: all<{ id: string; created_at: string; ip: string | null; user_agent: string | null }>(
        'SELECT id, created_at, ip, user_agent FROM identity_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
        context.user.id,
      ),
    }
  })

  app.post('/api/v1/auth/2fa/setup', async (request) => {
    const context = authContext(request)
    assertCsrf(request, context)
    const secret = generateTotpSecret()
    run('UPDATE identity_users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?', secret, context.user.id)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'auth.2fa.setup',
      ip: request.ip,
    })
    return { secret, otpauth: otpauthUrl(secret, context.user.email) }
  })

  app.post('/api/v1/auth/2fa/enable', async (request) => {
    const context = authContext(request)
    assertCsrf(request, context)
    const { code } = parse(totpVerifySchema, request.body)
    const user = findUserById(context.user.id)
    if (!user?.totp_secret) throw new AppError(409, 'totp_not_initialised', 'Start the 2FA setup first')
    if (!verifyTotp(user.totp_secret, code)) throw unauthorized('Invalid authenticator code')
    run('UPDATE identity_users SET totp_enabled = 1 WHERE id = ?', user.id)
    audit({
      actorId: user.id,
      actorEmail: user.email,
      action: 'auth.2fa.enabled',
      ip: request.ip,
    })
    return { enabled: true }
  })

  app.post('/api/v1/auth/2fa/disable', async (request) => {
    const context = authContext(request)
    assertCsrf(request, context)
    const { code } = parse(totpVerifySchema, request.body)
    const user = findUserById(context.user.id)
    if (!user?.totp_secret || !user.totp_enabled) {
      throw new AppError(409, 'totp_not_enabled', 'Two-factor authentication is not enabled')
    }
    if (!verifyTotp(user.totp_secret, code)) throw unauthorized('Invalid authenticator code')
    run('UPDATE identity_users SET totp_enabled = 0, totp_secret = NULL WHERE id = ?', user.id)
    audit({ actorId: user.id, actorEmail: user.email, action: 'auth.2fa.disabled', ip: request.ip })
    return { enabled: false }
  })

  app.post('/api/v1/auth/sessions/revoke', async (request) => {
    const context = authContext(request)
    assertCsrf(request, context)
    destroyAllSessions(context.user.id, context.sessionId ?? undefined)
    audit({ actorId: context.user.id, action: 'auth.sessions.revoke_all', ip: request.ip })
    return { ok: true }
  })

  /* ---------------------------------------------------------------------- */
  /* Device flow for the CLI and IDE extension                              */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/auth/device/code', async (request) => {
    const { client } = parse(deviceCodeSchema, request.body ?? {})
    const deviceCode = randomToken(32)
    const userCode = newId('dev').slice(4, 12).toUpperCase()
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()
    run(
      'INSERT INTO identity_device_codes (device_code, user_code, status, client, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      deviceCode,
      userCode,
      'pending',
      client,
      nowIso(),
      expiresAt,
    )
    return {
      deviceCode,
      userCode,
      verificationUri: `${env.MALEO_PUBLIC_ORIGIN}/app/device`,
      expiresIn: 600,
      interval: 5,
    }
  })

  app.post('/api/v1/auth/device/approve', async (request) => {
    const context = authContext(request)
    assertCsrf(request, context)
    const { userCode } = parse(deviceApproveSchema, request.body)
    const row = one<{ device_code: string; status: string; expires_at: string }>(
      'SELECT device_code, status, expires_at FROM identity_device_codes WHERE user_code = ?',
      userCode,
    )
    if (!row) throw notFound('Device code')
    if (new Date(row.expires_at).getTime() < Date.now()) {
      throw new AppError(410, 'device_code_expired', 'That code has expired, run `maleo login` again')
    }
    run(
      "UPDATE identity_device_codes SET status = 'approved', user_id = ?, approved_at = ? WHERE device_code = ?",
      context.user.id,
      nowIso(),
      row.device_code,
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'auth.device.approve',
      targetId: userCode,
      ip: request.ip,
    })
    return { approved: true }
  })

  app.post('/api/v1/auth/device/token', async (request) => {
    const { deviceCode } = parse(deviceTokenSchema, request.body)
    const row = one<{ status: string; user_id: string | null; expires_at: string }>(
      'SELECT status, user_id, expires_at FROM identity_device_codes WHERE device_code = ?',
      deviceCode,
    )
    if (!row) throw notFound('Device code')
    if (new Date(row.expires_at).getTime() < Date.now()) {
      run("UPDATE identity_device_codes SET status = 'expired' WHERE device_code = ?", deviceCode)
      throw new AppError(410, 'device_code_expired', 'Device code expired')
    }
    if (row.status === 'pending') {
      return { status: 'pending' as const }
    }
    if (row.status !== 'approved' || !row.user_id) {
      throw new AppError(409, 'device_code_consumed', 'Device code already used')
    }
    const user = findUserById(row.user_id)
    if (!user) throw unauthorized('Account no longer available')
    const roles = publicUser(user).roles as Role[]
    const permissions = permissionsForRoles(roles)
    const { token } = createApiToken(user.id, {
      name: `CLI device (${new Date().toISOString().slice(0, 16)})`,
      scopes: permissions,
      expiresInDays: 30,
    })
    run("UPDATE identity_device_codes SET status = 'consumed' WHERE device_code = ?", deviceCode)
    return { status: 'approved' as const, token, user: publicUser(user) }
  })
}
