import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  apiTokenCreateSchema,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  ROLES,
  type Role,
} from '@maleo/shared-types'
import { all, nowIso, one, run } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { AppError, conflict, notFound, parse } from '../lib/errors.ts'
import { audit } from '../lib/audit.ts'
import { createApiToken, listApiTokens, revokeApiToken, findUserByEmail } from '../auth/service.ts'

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(['org_owner', 'developer', 'billing_viewer']),
})

const roleSchema = z.object({ role: z.enum(['org_owner', 'developer', 'billing_viewer']) })

export function registerTeamRoutes(app: FastifyInstance): void {
  app.get('/api/v1/team', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'team:read')
    const orgId = context.viewer.organizationId
    if (!orgId) return { members: [], roles: [] }
    const members = all<Record<string, unknown>>(
      `SELECT m.user_id, m.role_code, m.created_at, u.name, u.email, u.totp_enabled, u.last_login_at
         FROM identity_org_members m JOIN identity_users u ON u.id = m.user_id
        WHERE m.org_id = ? ORDER BY m.created_at`,
      orgId,
    )
    return {
      members: members.map((member) => ({ ...member, isSelf: member.user_id === context.user.id })),
      roles: ROLES.map((role) => ({
        code: role,
        label: ROLE_LABELS[role],
        permissions: ROLE_PERMISSIONS[role],
      })),
    }
  })

  app.post('/api/v1/team/invite', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'team:manage')
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Organization')
    const payload = parse(inviteSchema, request.body)
    const invited = findUserByEmail(payload.email)
    if (!invited) {
      throw notFound(
        'No MaleoCloud account uses that email yet. Ask them to sign up first — invitations by email require an SMTP provider.',
      )
    }
    if (one('SELECT 1 FROM identity_org_members WHERE org_id = ? AND user_id = ?', orgId, invited.id)) {
      throw conflict('That person is already a member of this organization')
    }
    run(
      'INSERT INTO identity_org_members (org_id, user_id, role_code, created_at) VALUES (?, ?, ?, ?)',
      orgId,
      invited.id,
      payload.role,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'team.invite',
      targetType: 'user',
      targetId: invited.id,
      meta: { role: payload.role },
      ip: request.ip,
    })
    reply.status(201)
    return { ok: true, member: { userId: invited.id, email: invited.email, role: payload.role } }
  })

  app.patch('/api/v1/team/members/:userId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'team:manage')
    const orgId = context.viewer.organizationId
    const { userId } = request.params as { userId: string }
    const payload = parse(roleSchema, request.body)
    const org = one<{ owner_id: string }>('SELECT owner_id FROM identity_orgs WHERE id = ?', orgId)
    if (org?.owner_id === userId && payload.role !== 'org_owner') {
      throw new AppError(409, 'owner_protected', 'Transfer ownership before changing the owner role')
    }
    const result = run(
      'UPDATE identity_org_members SET role_code = ? WHERE org_id = ? AND user_id = ?',
      payload.role,
      orgId,
      userId,
    )
    if (!result.changes) throw notFound('Member')
    audit({
      actorId: context.user.id,
      action: 'team.role.update',
      targetType: 'user',
      targetId: userId,
      meta: { role: payload.role },
      ip: request.ip,
    })
    return { ok: true }
  })

  app.delete('/api/v1/team/members/:userId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'team:manage')
    const orgId = context.viewer.organizationId
    const { userId } = request.params as { userId: string }
    if (userId === context.user.id) throw new AppError(409, 'self_removal', 'Leave the organization from account settings')
    const result = run('DELETE FROM identity_org_members WHERE org_id = ? AND user_id = ?', orgId, userId)
    if (!result.changes) throw notFound('Member')
    audit({ actorId: context.user.id, action: 'team.member.remove', targetId: userId, ip: request.ip })
    return { ok: true }
  })

  app.get('/api/v1/tokens', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'token:manage')
    const tokens = listApiTokens(context.user.id).map((token) => ({
      ...token,
      scopes: token.scopes.split(',').filter(Boolean),
    }))
    return { tokens, scopes: [...new Set(ROLES.flatMap((role) => ROLE_PERMISSIONS[role as Role]))] }
  })

  app.post('/api/v1/tokens', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'token:manage')
    const payload = parse(apiTokenCreateSchema, request.body)
    const allowed = new Set(context.viewer.permissions)
    const scopes = payload.scopes.filter((scope) => allowed.has(scope))
    if (!scopes.length) throw new AppError(422, 'invalid_scopes', 'None of those scopes are held by your account')
    const { token, row } = createApiToken(context.user.id, {
      name: payload.name,
      scopes,
      expiresInDays: payload.expiresInDays,
    })
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'token.create',
      targetType: 'api_token',
      targetId: row.id,
      meta: { name: payload.name, scopes },
      ip: request.ip,
    })
    reply.status(201)
    return { token, id: row.id, name: row.name, scopes, expiresAt: row.expires_at }
  })

  app.delete('/api/v1/tokens/:tokenId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'token:manage')
    const { tokenId } = request.params as { tokenId: string }
    if (!revokeApiToken(context.user.id, tokenId)) throw notFound('API token')
    audit({ actorId: context.user.id, action: 'token.revoke', targetId: tokenId, ip: request.ip })
    return { ok: true }
  })

  app.get('/api/v1/audit', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'audit:read')
    const limit = Math.min(200, Number((request.query as { limit?: string })?.limit ?? 50))
    const rows = context.viewer.internal
      ? all<Record<string, unknown>>('SELECT * FROM identity_audit_logs ORDER BY created_at DESC LIMIT ?', limit)
      : all<Record<string, unknown>>(
          'SELECT * FROM identity_audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT ?',
          context.user.id,
          limit,
        )
    return {
      entries: rows.map((row) => ({ ...row, meta: row.meta ? JSON.parse(String(row.meta)) : null })),
    }
  })

  app.get('/api/v1/notifications', async (request) => {
    const context = authenticate(request)
    const rows = all<Record<string, unknown>>(
      'SELECT * FROM identity_notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
      context.user.id,
    )
    return {
      notifications: rows,
      unread: rows.filter((row) => !row.read_at).length,
    }
  })

  app.post('/api/v1/notifications/read', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    const payload = parse(z.object({ id: z.string().trim().max(64).optional() }), request.body ?? {})
    if (payload.id) {
      run('UPDATE identity_notifications SET read_at = ? WHERE id = ? AND user_id = ?', nowIso(), payload.id, context.user.id)
    } else {
      run('UPDATE identity_notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowIso(), context.user.id)
    }
    return { ok: true }
  })
}
