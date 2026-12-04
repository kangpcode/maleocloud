import type { FastifyRequest } from 'fastify'
import type { Permission } from '@maleo/shared-types'
import { can } from '@maleo/shared-types'
import { AppError, forbidden, unauthorized } from '../lib/errors.ts'
import { safeEqual } from '../lib/crypto.ts'
import {
  publicUser,
  sessionByToken,
  userByApiToken,
  type PublicUser,
  type UserRow,
} from './service.ts'

export const SESSION_COOKIE = 'maleo_panel_sid'
export const CSRF_COOKIE = 'maleo_csrf'
export const CSRF_HEADER = 'x-maleo-csrf'

export interface AuthContext {
  user: UserRow
  viewer: PublicUser
  via: 'session' | 'api_token'
  sessionId: string | null
  scopes: string[]
  ip: string
}

export function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization
  if (header?.startsWith('Bearer ')) return header.slice(7).trim()
  const tokenHeader = request.headers['x-maleo-token']
  if (typeof tokenHeader === 'string' && tokenHeader) return tokenHeader
  return null
}

export function authenticate(request: FastifyRequest): AuthContext {
  const ip = request.ip ?? '0.0.0.0'
  const bearer = bearerToken(request)

  if (bearer) {
    const result = userByApiToken(bearer)
    if (!result) throw unauthorized('Invalid or expired API token')
    return {
      user: result.user,
      viewer: publicUser(result.user),
      via: 'api_token',
      sessionId: null,
      scopes: result.scopes,
      ip,
    }
  }

  const cookieToken = request.cookies?.[SESSION_COOKIE]
  if (!cookieToken) throw unauthorized()

  const found = sessionByToken(cookieToken)
  if (!found) throw unauthorized('Session expired, sign in again')

  return {
    user: found.user,
    viewer: publicUser(found.user),
    via: 'session',
    sessionId: found.session.id,
    scopes: [],
    ip,
  }
}

/** Blocks cross-site state changes for cookie sessions (double-submit cookie). */
export function assertCsrf(request: FastifyRequest, context: AuthContext): void {
  if (context.via !== 'session') return
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return

  const headerValue = request.headers[CSRF_HEADER]
  const cookieValue = request.cookies?.[CSRF_COOKIE]
  if (typeof headerValue !== 'string' || !cookieValue) {
    throw new AppError(403, 'csrf_missing', 'Missing CSRF token')
  }
  if (!safeEqual(headerValue, cookieValue)) {
    throw new AppError(403, 'csrf_invalid', 'CSRF token mismatch')
  }
}

export function requirePermission(context: AuthContext, permission: Permission | Permission[]): void {
  const scoped = context.via === 'api_token'
  const held = context.viewer.permissions as Permission[]
  if (scoped) {
    const required = Array.isArray(permission) ? permission : [permission]
    if (!required.some((code) => context.scopes.includes(code))) {
      throw forbidden(`API token is missing the ${required.join(' or ')} scope`)
    }
  }
  if (!can(held, permission)) throw forbidden()
}

export function requireInternal(context: AuthContext): void {
  if (!context.viewer.internal) throw forbidden('Internal operations access required')
}
