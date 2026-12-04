import type { FastifyInstance } from 'fastify'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { dnsRecordSchema, routeSchema } from '@maleo/shared-types'
import { all, nowIso, one, run } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { AppError, conflict, notFound, parse, unavailable } from '../lib/errors.ts'
import { newId } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { writeGungnirfile, readRouteTable, upstreamPort } from '../lib/gungnirfile.ts'
import { env } from '../env.ts'
import { orgUsage, planForOrg, projectForOrg } from './projects.routes.ts'

const createDatabaseSchema = z.object({
  engine: z.enum(['sqlite', 'postgresql', 'mariadb', 'redis', 'mongodb']),
  name: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z][a-z0-9_]*$/, 'Use lowercase letters, digits and underscores'),
  projectId: z.string().trim().min(4),
})

const querySchema = z.object({
  sql: z.string().trim().min(1).max(4000),
})

const DATA_ROOT = resolve(process.cwd(), '.maleo/data')

export function registerEdgeRoutes(app: FastifyInstance): void {
  /* ---------------------------------------------------------------------- */
  /* Gungnir                                                                */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/gungnir', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'gungnir:read')
    const orgId = context.viewer.organizationId
    if (!orgId) return { routes: [], gungnirfile: { content: '', hash: '', path: '' }, capabilities: {} }

    const routes = all<Record<string, unknown>>(
      `SELECT r.id, r.hostname, r.path_prefix, r.tls, r.deployment_id, r.created_at,
              p.id AS project_id, p.name AS project_name, p.slug AS project_slug, p.framework,
              d.status AS deployment_status, d.artifact_hash
         FROM hosting_routes r
         JOIN hosting_projects p ON p.id = r.project_id
         LEFT JOIN hosting_deployments d ON d.id = r.deployment_id
        WHERE p.org_id = ?
        ORDER BY r.created_at DESC`,
      orgId,
    )
    const rendered = writeGungnirfile()
    const globalRoutes = readRouteTable()

    return {
      routes: routes.map((route) => ({
        ...route,
        upstreamPort: route.deployment_id ? upstreamPort(String(route.deployment_id)) : null,
      })),
      gungnirfile: {
        content: rendered.content,
        hash: rendered.hash,
        path: rendered.path,
        routeCount: rendered.routeCount,
      },
      capabilities: {
        globalRouteCount: globalRoutes.length,
        region: env.MALEO_REGION,
        signatures: {
          server: 'Gungnir/0.9 (MaleoCloud)',
          servedBy: 'Gungnir',
          poweredBy: 'MaleoCloud',
        },
      },
    }
  })

  app.post('/api/v1/gungnir/reload', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'gungnir:write')
    const rendered = writeGungnirfile()
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'gungnir.reload',
      targetType: 'gungnir',
      targetId: rendered.hash,
      ip: request.ip,
    })
    return {
      ok: true,
      hash: rendered.hash,
      routeCount: rendered.routeCount,
      path: rendered.path,
      appliedAt: nowIso(),
      note: rendered.reloaded
        ? 'Gungnirfile rendered and Gungnir reloaded via SIGHUP (zero-downtime router swap).'
        : 'Gungnirfile rendered; Gungnir not running on this host, so no SIGHUP was sent.',
    }
  })

  app.post('/api/v1/projects/:projectId/routes', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'gungnir:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    const payload = parse(routeSchema, request.body)

    const plan = planForOrg(orgId)
    const usage = orgUsage(orgId)
    if (plan.max_domains > 0 && usage.domains >= plan.max_domains) {
      throw new AppError(402, 'plan_limit', `The ${plan.name} plan allows ${plan.max_domains} custom domains`, {
        limit: plan.max_domains,
      })
    }
    if (one('SELECT 1 FROM hosting_routes WHERE hostname = ? AND path_prefix = ?', payload.hostname, payload.pathPrefix)) {
      throw conflict('That hostname is already attached to a route')
    }

    const id = newId('rte')
    run(
      `INSERT INTO hosting_routes (id, project_id, hostname, path_prefix, deployment_id, tls, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      projectId,
      payload.hostname,
      payload.pathPrefix,
      payload.deploymentId ?? null,
      payload.tls ? 1 : 0,
      nowIso(),
      nowIso(),
    )
    const rendered = writeGungnirfile()
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'gungnir.route.create',
      targetType: 'project',
      targetId: projectId,
      meta: { hostname: payload.hostname },
      ip: request.ip,
    })
    reply.status(201)
    return { route: one('SELECT * FROM hosting_routes WHERE id = ?', id), gungnir: rendered.hash }
  })

  app.patch('/api/v1/routes/:routeId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'gungnir:write')
    const { routeId } = request.params as { routeId: string }
    const orgId = context.viewer.organizationId
    const existing = one<{ id: string; project_id: string; hostname: string; path_prefix: string; tls: number; deployment_id: string | null }>(
      `SELECT r.* FROM hosting_routes r
         JOIN hosting_projects p ON p.id = r.project_id
        WHERE r.id = ? AND p.org_id = ?`,
      routeId,
      orgId,
    )
    if (!existing) throw notFound('Route')

    const payload = parse(
      z.object({ hostname: z.string().trim().min(3).max(253).optional(), tls: z.boolean().optional(), deploymentId: z.string().nullable().optional() }),
      request.body,
    )
    run(
      'UPDATE hosting_routes SET hostname = ?, tls = ?, deployment_id = ?, updated_at = ? WHERE id = ?',
      payload.hostname ?? existing.hostname,
      payload.tls === undefined ? existing.tls : payload.tls ? 1 : 0,
      payload.deploymentId === undefined ? existing.deployment_id : payload.deploymentId,
      nowIso(),
      routeId,
    )
    const rendered = writeGungnirfile()
    audit({
      actorId: context.user.id,
      action: 'gungnir.route.update',
      targetType: 'route',
      targetId: routeId,
      meta: payload,
      ip: request.ip,
    })
    return { ok: true, gungnir: rendered.hash }
  })

  app.delete('/api/v1/routes/:routeId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'gungnir:write')
    const { routeId } = request.params as { routeId: string }
    const orgId = context.viewer.organizationId
    const existing = one<{ id: string }>(
      `SELECT r.id FROM hosting_routes r JOIN hosting_projects p ON p.id = r.project_id
        WHERE r.id = ? AND p.org_id = ?`,
      routeId,
      orgId,
    )
    if (!existing) throw notFound('Route')
    run('DELETE FROM hosting_routes WHERE id = ?', routeId)
    const rendered = writeGungnirfile()
    audit({ actorId: context.user.id, action: 'gungnir.route.delete', targetId: routeId, ip: request.ip })
    return { ok: true, gungnir: rendered.hash }
  })

  /* ---------------------------------------------------------------------- */
  /* DNS                                                                    */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/projects/:projectId/dns', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    const payload = parse(
      z.object({ domain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/) }),
      request.body,
    )
    if (one('SELECT 1 FROM hosting_dns_zones WHERE domain = ?', payload.domain)) {
      throw conflict('That DNS zone already exists')
    }
    const id = newId('dns')
    run('INSERT INTO hosting_dns_zones (id, project_id, domain, created_at) VALUES (?, ?, ?, ?)', id, projectId, payload.domain, nowIso())
    run(
      `INSERT INTO hosting_dns_records (id, zone_id, type, name, value, ttl, created_at)
       VALUES (?, ?, 'A', '@', '203.0.113.10', 3600, ?)`,
      newId('rec'),
      id,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      action: 'dns.zone.create',
      targetType: 'project',
      targetId: projectId,
      meta: { domain: payload.domain },
      ip: request.ip,
    })
    reply.status(201)
    return { zone: one('SELECT * FROM hosting_dns_zones WHERE id = ?', id) }
  })

  app.post('/api/v1/dns/:zoneId/records', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { zoneId } = request.params as { zoneId: string }
    const orgId = context.viewer.organizationId
    const zone = one<{ id: string; project_id: string }>(
      `SELECT z.id, z.project_id FROM hosting_dns_zones z
         JOIN hosting_projects p ON p.id = z.project_id
        WHERE z.id = ? AND p.org_id = ?`,
      zoneId,
      orgId,
    )
    if (!zone) throw notFound('DNS zone')
    const payload = parse(dnsRecordSchema, request.body)
    const id = newId('rec')
    run(
      `INSERT INTO hosting_dns_records (id, zone_id, type, name, value, ttl, priority, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      zoneId,
      payload.type,
      payload.name,
      payload.value,
      payload.ttl,
      payload.priority ?? null,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      action: 'dns.record.create',
      targetType: 'dns_zone',
      targetId: zoneId,
      meta: { type: payload.type, name: payload.name },
      ip: request.ip,
    })
    reply.status(201)
    return { record: one('SELECT * FROM hosting_dns_records WHERE id = ?', id) }
  })

  app.delete('/api/v1/dns/records/:recordId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { recordId } = request.params as { recordId: string }
    const orgId = context.viewer.organizationId
    const record = one<{ id: string; zone_id: string }>(
      `SELECT r.id, r.zone_id FROM hosting_dns_records r
         JOIN hosting_dns_zones z ON z.id = r.zone_id
         JOIN hosting_projects p ON p.id = z.project_id
        WHERE r.id = ? AND p.org_id = ?`,
      recordId,
      orgId,
    )
    if (!record) throw notFound('DNS record')
    run('DELETE FROM hosting_dns_records WHERE id = ?', recordId)
    audit({ actorId: context.user.id, action: 'dns.record.delete', targetId: recordId, ip: request.ip })
    return { ok: true }
  })

  app.get('/api/v1/dns/:zoneId/export', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'domain:read')
    const { zoneId } = request.params as { zoneId: string }
    const orgId = context.viewer.organizationId
    const zone = one<{ id: string; domain: string; project_id: string }>(
      `SELECT z.id, z.domain, z.project_id FROM hosting_dns_zones z
         JOIN hosting_projects p ON p.id = z.project_id
        WHERE z.id = ? AND p.org_id = ?`,
      zoneId,
      orgId,
    )
    if (!zone) throw notFound('DNS zone')
    const records = all<{ type: string; name: string; value: string; ttl: number; priority: number | null }>(
      'SELECT type, name, value, ttl, priority FROM hosting_dns_records WHERE zone_id = ? ORDER BY type, name',
      zoneId,
    )
    const lines = [
      `; MaleoCloud zone export — ${zone.domain}`,
      `; generated ${new Date().toISOString()}`,
      `$ORIGIN ${zone.domain}.`,
      '$TTL 3600',
      '',
      ...records.map((record) =>
        record.priority !== null
          ? `${record.name}\t${record.ttl}\tIN\t${record.type}\t${record.priority} ${record.value}`
          : `${record.name}\t${record.ttl}\tIN\t${record.type}\t${record.value}`,
      ),
      '',
    ]
    return { domain: zone.domain, zoneFile: lines.join('\n') }
  })

  /* ---------------------------------------------------------------------- */
  /* Databases                                                              */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/databases', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'database:write')
    const payload = parse(createDatabaseSchema, request.body)
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(payload.projectId, orgId)

    const plan = planForOrg(orgId)
    const usage = orgUsage(orgId)
    if (plan.max_databases > 0 && usage.databases >= plan.max_databases) {
      throw new AppError(402, 'plan_limit', `The ${plan.name} plan allows ${plan.max_databases} managed databases`, {
        limit: plan.max_databases,
      })
    }

    if (payload.engine !== 'sqlite') {
      throw unavailable(
        `${payload.engine} instances are provisioned by maleod on a runtime node. This control-plane host has no maleod connected, so only SQLite can be provisioned here.`,
        { engine: payload.engine, requires: 'maleod' },
      )
    }

    const dir = join(DATA_ROOT, payload.projectId)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${payload.name}.sqlite`)
    if (existsSync(file)) throw conflict('A database with that name already exists')

    const database = new DatabaseSync(file)
    database.exec('PRAGMA journal_mode = WAL;')
    database.exec('CREATE TABLE IF NOT EXISTS _maleo_meta (key TEXT PRIMARY KEY, value TEXT);')
    database.exec(`INSERT OR REPLACE INTO _maleo_meta (key, value) VALUES ('created_at', '${nowIso()}');`)
    database.close()

    const id = newId('db')
    run(
      `INSERT INTO hosting_databases (id, project_id, engine, name, status, size_bytes, connection_enc, created_at)
       VALUES (?, ?, 'sqlite', ?, 'ready', ?, ?, ?)`,
      id,
      payload.projectId,
      payload.name,
      statSync(file).size,
      `${file}`,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'database.create',
      targetType: 'project',
      targetId: payload.projectId,
      meta: { engine: 'sqlite', name: payload.name },
      ip: request.ip,
    })
    reply.status(201)
    return { database: one('SELECT id, project_id, engine, name, status, size_bytes, created_at FROM hosting_databases WHERE id = ?', id) }
  })

  app.post('/api/v1/databases/:databaseId/query', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'database:read')
    const { databaseId } = request.params as { databaseId: string }
    const orgId = context.viewer.organizationId
    const row = one<{ id: string; engine: string; connection_enc: string | null }>(
      `SELECT d.id, d.engine, d.connection_enc FROM hosting_databases d
         JOIN hosting_projects p ON p.id = d.project_id
        WHERE d.id = ? AND p.org_id = ?`,
      databaseId,
      orgId,
    )
    if (!row || !row.connection_enc) throw notFound('Database')
    if (row.engine !== 'sqlite') {
      throw unavailable('Query browser is available for SQLite instances only on this host')
    }
    const payload = parse(querySchema, request.body)
    if (!/^\s*(select|pragma|with)\b/i.test(payload.sql)) {
      throw new AppError(422, 'read_only', 'The browser only runs read-only SELECT / PRAGMA statements')
    }
    if (/;\s*\S/.test(payload.sql.trim().replace(/;\s*$/, ''))) {
      throw new AppError(422, 'single_statement', 'Run one statement at a time')
    }

    const database = new DatabaseSync(row.connection_enc, { readOnly: true })
    try {
      const statement = database.prepare(payload.sql)
      const rows = statement.all() as Record<string, unknown>[]
      return {
        columns: rows.length ? Object.keys(rows[0]!) : [],
        rows: rows.slice(0, 200),
        rowCount: rows.length,
      }
    } catch (error) {
      throw new AppError(422, 'sql_error', error instanceof Error ? error.message : 'Query failed')
    } finally {
      database.close()
    }
  })

  app.delete('/api/v1/databases/:databaseId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'database:write')
    const { databaseId } = request.params as { databaseId: string }
    const orgId = context.viewer.organizationId
    const row = one<{ id: string; connection_enc: string | null }>(
      `SELECT d.id, d.connection_enc FROM hosting_databases d
         JOIN hosting_projects p ON p.id = d.project_id
        WHERE d.id = ? AND p.org_id = ?`,
      databaseId,
      orgId,
    )
    if (!row) throw notFound('Database')
    if (row.connection_enc && existsSync(row.connection_enc)) rmSync(row.connection_enc, { force: true })
    run('DELETE FROM hosting_databases WHERE id = ?', databaseId)
    audit({ actorId: context.user.id, action: 'database.delete', targetId: databaseId, ip: request.ip })
    return { ok: true }
  })
}
