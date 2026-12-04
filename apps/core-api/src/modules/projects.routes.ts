import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  createProjectSchema,
  cronJobSchema,
  envVarSchema,
  slugSchema,
} from '@maleo/shared-types'
import { all, json, nowIso, one, run, tx } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { AppError, conflict, notFound, parse } from '../lib/errors.ts'
import { newId, slugify } from '../lib/ids.ts'
import { encryptSecret, decryptSecret, maskSecret } from '../lib/crypto.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import { writeGungnirfile } from '../lib/gungnirfile.ts'
import { getSettings } from '../lib/settings.ts'
import { logger } from '../logger.ts'
import { importGitToProject } from '../lib/git-import.ts'

export interface PlanRow {
  code: string
  name: string
  max_projects: number
  max_domains: number
  max_databases: number
  vcpu: number
  ram_mb: number
  disk_gb: number
  build_priority: string
}

export function planForOrg(orgId: string): PlanRow {
  const row = one<PlanRow>(
    `SELECT p.code, p.name, p.max_projects, p.max_domains, p.max_databases, p.vcpu, p.ram_mb, p.disk_gb, p.build_priority
       FROM identity_orgs o
       JOIN billing_plans p ON p.code = o.plan_code
      WHERE o.id = ?`,
    orgId,
  )
  if (row) return row
  return {
    code: 'hobby',
    name: 'Hobby',
    max_projects: 2,
    max_domains: 0,
    max_databases: 1,
    vcpu: 0.5,
    ram_mb: 512,
    disk_gb: 2,
    build_priority: 'standard',
  }
}

export function orgUsage(orgId: string): { projects: number; domains: number; databases: number } {
  return {
    projects:
      one<{ total: number }>('SELECT COUNT(*) AS total FROM hosting_projects WHERE org_id = ?', orgId)
        ?.total ?? 0,
    domains:
      one<{ total: number }>(
        `SELECT COUNT(*) AS total FROM hosting_dns_zones z
           JOIN hosting_projects p ON p.id = z.project_id WHERE p.org_id = ?`,
        orgId,
      )?.total ?? 0,
    databases:
      one<{ total: number }>(
        `SELECT COUNT(*) AS total FROM hosting_databases d
           JOIN hosting_projects p ON p.id = d.project_id WHERE p.org_id = ?`,
        orgId,
      )?.total ?? 0,
  }
}

export interface ProjectRow {
  id: string
  org_id: string
  name: string
  slug: string
  framework: string
  repository: string | null
  status: string
  node_id: string | null
  active_deployment_id: string | null
  desired_state: string
  always_on: number
  created_by: string
  created_at: string
  updated_at: string
}

export function projectForOrg(projectId: string, orgId: string): ProjectRow {
  const project = one<ProjectRow>('SELECT * FROM hosting_projects WHERE id = ? AND org_id = ?', projectId, orgId)
  if (!project) throw notFound('Project')
  return project
}

/**
 * Resolve the framework value the create form submitted into what we persist.
 * - `autodetect` (or nothing) stays as the `autodetect` sentinel and is resolved
 *   from the first artifact on the first deployment.
 * - `other` becomes a normalised custom runtime slug (e.g. "My Cool App" -> "my-cool-app").
 * - any known framework is stored verbatim.
 */
export function resolveProjectFramework(input: {
  framework?: string
  customFramework?: string
}): string {
  if (input.framework === 'other') {
    const custom = (input.customFramework ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/^-+|-+$/g, '')
    return custom || 'custom'
  }
  if (!input.framework || input.framework === 'autodetect') return 'autodetect'
  return input.framework
}

/**
 * Mint a globally-unique automatic subdomain for a project under the
 * Superadmin-configured project domain (Vercel-style), e.g. `my-app.maleo.app`.
 * Falls back to `my-app-2.maleo.app`, `-3`, … on collision.
 */
export function uniqueProjectHostname(slug: string, projectDomain: string): string {
  const base = `${slug}.${projectDomain}`
  let host = base
  let suffix = 1
  while (one('SELECT 1 FROM hosting_routes WHERE hostname = ?', host)) {
    suffix += 1
    host = `${slug}-${suffix}.${projectDomain}`
  }
  return host
}

export function registerProjectRoutes(app: FastifyInstance): void {
  app.get('/api/v1/projects', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const orgId = context.viewer.organizationId
    if (!orgId) return { projects: [] }

    const projects = all<ProjectRow & { deployment_status: string | null; framework_active: string | null }>(
      `SELECT p.*, d.status AS deployment_status, d.framework AS framework_active
         FROM hosting_projects p
         LEFT JOIN hosting_deployments d ON d.id = p.active_deployment_id
        WHERE p.org_id = ?
        ORDER BY p.created_at DESC`,
      orgId,
    )

    const plan = planForOrg(orgId)
    return {
      projects: projects.map((project) => {
        const route = one<{ hostname: string }>(
          'SELECT hostname FROM hosting_routes WHERE project_id = ? ORDER BY created_at LIMIT 1',
          project.id,
        )
        const deployment = one<{ id: string; status: string; created_at: string; environment: string }>(
          'SELECT id, status, created_at, environment FROM hosting_deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
          project.id,
        )
        return {
          ...project,
          primaryHostname: route?.hostname ?? null,
          latestDeployment: deployment ?? null,
        }
      }),
      plan,
      usage: orgUsage(orgId),
    }
  })

  app.post('/api/v1/projects', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const payload = parse(createProjectSchema, request.body)
    const orgId = context.viewer.organizationId
    if (!orgId) throw new AppError(409, 'no_organization', 'No organization attached to this account')

    const plan = planForOrg(orgId)
    const usage = orgUsage(orgId)
    if (plan.max_projects > 0 && usage.projects >= plan.max_projects) {
      throw new AppError(402, 'plan_limit', `The ${plan.name} plan allows ${plan.max_projects} active projects. Upgrade to add more.`, {
        limit: plan.max_projects,
        usage: usage.projects,
      })
    }

    const baseSlug = payload.slug ?? slugify(payload.name)
    let slug = baseSlug
    let suffix = 1
    while (one('SELECT 1 FROM hosting_projects WHERE org_id = ? AND slug = ?', orgId, slug)) {
      suffix += 1
      slug = `${baseSlug}-${suffix}`
    }

    const id = newId('prj')
    const now = nowIso()
    const framework = resolveProjectFramework({ framework: payload.framework, customFramework: payload.customFramework })
    const projectDomain = getSettings().projectDomain || 'maleo.app'
    const hostname = uniqueProjectHostname(slug, projectDomain)
    const node = one<{ id: string }>("SELECT id FROM hosting_nodes WHERE status = 'online' ORDER BY name LIMIT 1")

    tx(() => {
      run(
        `INSERT INTO hosting_projects (id, org_id, name, slug, framework, repository, status, node_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        id,
        orgId,
        payload.name,
        slug,
        framework,
        payload.repository ?? null,
        node?.id ?? null,
        context.user.id,
        now,
        now,
      )
      run(
        `INSERT INTO hosting_routes (id, project_id, hostname, path_prefix, tls, created_at, updated_at)
         VALUES (?, ?, ?, '/', 1, ?, ?)`,
        newId('rte'),
        id,
        hostname,
        now,
        now,
      )
    })

    writeGungnirfile()
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'project.create',
      targetType: 'project',
      targetId: id,
      meta: { name: payload.name, slug, framework },
      ip: request.ip,
    })
    emit('hosting.project.created', { projectId: id, orgId })

    const created = one<ProjectRow>('SELECT * FROM hosting_projects WHERE id = ?', id)!

    // Auto-import files from the Git repository when one was supplied, so the
    // project has real files immediately (Vercel/aaPanel-style).
    if (payload.repository) {
      void importGitToProject(created, payload.repository, context.user.id).catch((error: unknown) => {
        logger.error('git import failed', { err: String(error), projectId: id, repository: payload.repository })
      })
    }

    reply.status(201)
    return { project: created, importing: Boolean(payload.repository) }
  })

  app.post('/api/v1/projects/:projectId/import-git', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    const project = projectForOrg(projectId, orgId)
    const body = (request.body ?? {}) as { repository?: string }
    const repository = (body.repository ?? project.repository ?? '').trim()
    if (!repository) throw new AppError(422, 'no_repository', 'No Git repository is configured for this project')

    const deployment = await importGitToProject(project, repository, context.user.id)
    reply.status(201)
    return { deployment, repository }
  })

  app.get('/api/v1/projects/:projectId', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    const project = projectForOrg(projectId, orgId)

    const deployments = all<Record<string, unknown>>(
      `SELECT id, environment, status, framework, commit_ref, commit_message, artifact_hash,
              file_count, size_bytes, created_at, finished_at
         FROM hosting_deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT 25`,
      projectId,
    )
    const routes = all<Record<string, unknown>>(
      `SELECT r.*, d.status AS deployment_status
         FROM hosting_routes r
         LEFT JOIN hosting_deployments d ON d.id = r.deployment_id
        WHERE r.project_id = ? ORDER BY r.created_at`,
      projectId,
    )
    const envVars = all<{ id: string; environment: string; key: string; value_enc: string; updated_at: string }>(
      'SELECT id, environment, key, value_enc, updated_at FROM hosting_env_vars WHERE project_id = ? ORDER BY key',
      projectId,
    ).map((row) => ({
      id: row.id,
      environment: row.environment,
      key: row.key,
      value: maskSecret(decryptSecret(row.value_enc)),
      updatedAt: row.updated_at,
    }))
    const databases = all<Record<string, unknown>>(
      'SELECT id, engine, name, status, size_bytes, created_at FROM hosting_databases WHERE project_id = ?',
      projectId,
    )
    const cron = all<Record<string, unknown>>(
      'SELECT * FROM hosting_cron_jobs WHERE project_id = ? ORDER BY created_at',
      projectId,
    )
    const zones = all<{ id: string; domain: string }>(
      'SELECT id, domain FROM hosting_dns_zones WHERE project_id = ?',
      projectId,
    )
    const dnsRecords = zones.flatMap((zone) =>
      all<Record<string, unknown>>('SELECT * FROM hosting_dns_records WHERE zone_id = ? ORDER BY type, name', zone.id).map(
        (record) => ({ ...record, domain: zone.domain }),
      ),
    )

    return {
      project,
      deployments,
      routes,
      envVars,
      databases,
      cron,
      dns: { zones, records: dnsRecords },
      plan: planForOrg(orgId),
      usage: orgUsage(orgId),
    }
  })

  app.patch('/api/v1/projects/:projectId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    const project = projectForOrg(projectId, orgId)
    const payload = parse(
      z.object({
        name: z.string().trim().min(2).max(60).optional(),
        repository: z.string().trim().max(200).nullable().optional(),
        framework: z.string().trim().max(30).optional(),
      }),
      request.body,
    )

    run(
      'UPDATE hosting_projects SET name = ?, repository = ?, framework = ?, updated_at = ? WHERE id = ?',
      payload.name ?? project.name,
      payload.repository === undefined ? project.repository : payload.repository,
      payload.framework ?? project.framework,
      nowIso(),
      projectId,
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'project.update',
      targetType: 'project',
      targetId: projectId,
      meta: payload,
      ip: request.ip,
    })
    return { project: one<ProjectRow>('SELECT * FROM hosting_projects WHERE id = ?', projectId) }
  })

  app.delete('/api/v1/projects/:projectId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:delete')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    const project = projectForOrg(projectId, orgId)
    run('DELETE FROM hosting_projects WHERE id = ?', projectId)
    writeGungnirfile()
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'project.delete',
      targetType: 'project',
      targetId: projectId,
      meta: { name: project.name, slug: project.slug },
      ip: request.ip,
    })
    return { ok: true }
  })

  /* ---------------------------------------------------------------------- */
  /* Environment variables                                                  */
  /* ---------------------------------------------------------------------- */

  app.put('/api/v1/projects/:projectId/env', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'env:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    const payload = parse(envVarSchema, request.body)
    const now = nowIso()
    const existing = one<{ id: string }>(
      'SELECT id FROM hosting_env_vars WHERE project_id = ? AND environment = ? AND key = ?',
      projectId,
      payload.environment,
      payload.key,
    )
    if (existing) {
      run(
        'UPDATE hosting_env_vars SET value_enc = ?, updated_at = ? WHERE id = ?',
        encryptSecret(payload.value),
        now,
        existing.id,
      )
    } else {
      run(
        `INSERT INTO hosting_env_vars (id, project_id, environment, key, value_enc, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        newId('env'),
        projectId,
        payload.environment,
        payload.key,
        encryptSecret(payload.value),
        now,
        now,
      )
    }
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'env.upsert',
      targetType: 'project',
      targetId: projectId,
      meta: { key: payload.key, environment: payload.environment },
      ip: request.ip,
    })
    return { ok: true }
  })

  app.delete('/api/v1/projects/:projectId/env/:key', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'env:write')
    const { projectId, key } = request.params as { projectId: string; key: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    const environment = (request.query as { environment?: string })?.environment ?? 'production'
    const result = run(
      'DELETE FROM hosting_env_vars WHERE project_id = ? AND environment = ? AND key = ?',
      projectId,
      environment,
      key,
    )
    if (!result.changes) throw notFound('Environment variable')
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'env.delete',
      targetType: 'project',
      targetId: projectId,
      meta: { key },
      ip: request.ip,
    })
    return { ok: true }
  })

  /* ---------------------------------------------------------------------- */
  /* Cron jobs                                                              */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/projects/:projectId/cron', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'runtime:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    const payload = parse(cronJobSchema, request.body)
    const id = newId('crn')
    run(
      `INSERT INTO hosting_cron_jobs (id, project_id, name, schedule, command, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      id,
      projectId,
      payload.name,
      payload.schedule,
      payload.command,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'cron.create',
      targetType: 'project',
      targetId: projectId,
      meta: { name: payload.name },
      ip: request.ip,
    })
    reply.status(201)
    return { job: one('SELECT * FROM hosting_cron_jobs WHERE id = ?', id) }
  })

  app.delete('/api/v1/projects/:projectId/cron/:jobId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'runtime:write')
    const { projectId, jobId } = request.params as { projectId: string; jobId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    run('DELETE FROM hosting_cron_jobs WHERE id = ? AND project_id = ?', jobId, projectId)
    audit({
      actorId: context.user.id,
      action: 'cron.delete',
      targetType: 'project',
      targetId: projectId,
      meta: { jobId },
      ip: request.ip,
    })
    return { ok: true }
  })

  /* ---------------------------------------------------------------------- */
  /* Domain availability helper used by the panel                           */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/domains/check', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'domain:read')
    const hostname = String((request.query as { hostname?: string })?.hostname ?? '')
      .trim()
      .toLowerCase()
    if (!hostname || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hostname)) {
      throw new AppError(422, 'invalid_hostname', 'Provide a valid hostname')
    }
    const taken = one<{ project_id: string }>(
      'SELECT project_id FROM hosting_routes WHERE hostname = ?',
      hostname,
    )
    return {
      hostname,
      available: !taken,
      ownedByOrganization: taken
        ? Boolean(
            one(
              `SELECT 1 FROM hosting_projects p WHERE p.id = ? AND p.org_id = ?`,
              taken.project_id,
              context.viewer.organizationId,
            ),
          )
        : false,
    }
  })

  app.post('/api/v1/projects/:projectId/slug-check', async (request) => {
    authenticate(request)
    const payload = parse(z.object({ slug: slugSchema }), request.body)
    const taken = one('SELECT 1 FROM hosting_projects WHERE slug = ?', payload.slug)
    if (taken) throw conflict('That slug is already in use')
    return { slug: payload.slug, available: true }
  })
}

export function projectJson(value: string | null, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  return json<Record<string, unknown>>(value, fallback)
}
