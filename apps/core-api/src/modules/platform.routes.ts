import type { FastifyInstance } from 'fastify'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { all, nowIso, one, run, tx } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { AppError, notFound, parse } from '../lib/errors.ts'
import { newId, slugify } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import { storeTree, treeDir, writeBuildLog } from '../lib/artifacts.ts'
import { writeGungnirfile } from '../lib/gungnirfile.ts'
import { starterByCode, STARTERS } from '../lib/starters.ts'
import { orgUsage, planForOrg, projectForOrg, type ProjectRow } from './projects.routes.ts'
import { effectiveServerIp } from '../lib/public-ip.ts'
import { maleodStatus, maleodCall } from '../lib/maleod.ts'
import { fetchCatalog } from '../lib/catalog.ts'

/* -------------------------------------------------------------------------- */
/* Runtime catalog                                                            */
/* -------------------------------------------------------------------------- */

interface RuntimeFamily {
  language: string
  label: string
  versions: string[]
  defaultStartCommand: string | null
  defaultPort: number | null
  note: string
}

/**
 * Versions the buildpacks know how to build. The control plane records the
 * requested version; applying it (and starting the unit) is maleod's job.
 */
export const RUNTIME_CATALOG: RuntimeFamily[] = [
  { language: 'rufast', label: 'RuFast (Rust)', versions: ['stable', 'nightly'], defaultStartCommand: './target/release/app', defaultPort: 8080, note: 'First-class: persistent target/ cache and Gungnir keep-alive tuning.' },
  { language: 'papastro', label: 'Papastro (PHP)', versions: ['8.1', '8.2', '8.3', '8.4'], defaultStartCommand: 'php-fpm -F', defaultPort: 9000, note: 'First-class: OPcache profile applied per deployment, .env injected from encrypted vars.' },
  { language: 'php', label: 'PHP-FPM', versions: ['7.4', '8.1', '8.2', '8.3', '8.4'], defaultStartCommand: 'php-fpm -F', defaultPort: 9000, note: 'Classic PHP-FPM with per-project pool.' },
  { language: 'node', label: 'Node.js', versions: ['18', '20', '22'], defaultStartCommand: 'node server.js', defaultPort: 3000, note: 'npm ci then a supervised node process.' },
  { language: 'bun', label: 'Bun', versions: ['1.1', '1.2'], defaultStartCommand: 'bun run start', defaultPort: 3000, note: 'Bun runtime, lockfile-based install.' },
  { language: 'deno', label: 'Deno', versions: ['1.46', '2.0'], defaultStartCommand: 'deno run -A main.ts', defaultPort: 8000, note: 'Permissioned Deno task.' },
  { language: 'python', label: 'Python', versions: ['3.10', '3.11', '3.12', '3.13'], defaultStartCommand: 'gunicorn app:app', defaultPort: 8000, note: 'WSGI/ASGI server, virtualenv per project.' },
  { language: 'go', label: 'Go', versions: ['1.22', '1.23'], defaultStartCommand: './app', defaultPort: 8080, note: 'Static binary, module cache reused between builds.' },
  { language: 'rust', label: 'Rust', versions: ['stable', 'nightly'], defaultStartCommand: './target/release/app', defaultPort: 8080, note: 'Plain Cargo release build with target/ cache.' },
  { language: 'java', label: 'Java', versions: ['17', '21'], defaultStartCommand: 'java -jar app.jar', defaultPort: 8080, note: 'Maven or Gradle build, JVM flags from the profile.' },
  { language: 'ruby', label: 'Ruby', versions: ['3.2', '3.3'], defaultStartCommand: 'bundle exec puma', defaultPort: 3000, note: 'Bundler install with vendored gems.' },
  { language: 'dotnet', label: '.NET', versions: ['8', '9'], defaultStartCommand: 'dotnet app.dll', defaultPort: 8080, note: 'ASP.NET Core published output.' },
]

const MALEO_SOCKET = process.env.MALEO_SOCKET ?? '/run/maleocloud/maleod.sock'

function maleodState(): { connected: boolean; transport: string; socket: string } {
  return { connected: existsSync(MALEO_SOCKET), transport: 'unix-jsonrpc', socket: MALEO_SOCKET }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function requireOrg(context: ReturnType<typeof authenticate>): string {
  const orgId = context.viewer.organizationId
  if (!orgId) throw new AppError(409, 'no_organization', 'No organization attached to this account')
  return orgId
}

function uniqueSlug(orgId: string, name: string): string {
  const base = slugify(name) || 'app'
  let slug = base
  let suffix = 1
  while (one('SELECT 1 FROM hosting_projects WHERE org_id = ? AND slug = ?', orgId, slug)) {
    suffix += 1
    slug = `${base}-${suffix}`
  }
  return slug
}

const consoleCommands = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'du',
  'stat',
  'file',
  'grep',
  'find',
])

function assertSafeArgument(value: string): string {
  if (!value) throw new AppError(422, 'invalid_argument', 'Empty argument')
  if (value.length > 200) throw new AppError(422, 'invalid_argument', 'Argument is too long')
  if (!/^[A-Za-z0-9_.*=/-]+$/.test(value)) {
    throw new AppError(422, 'invalid_argument', `Unsupported characters in argument: ${value}`)
  }
  if (value.startsWith('/') || value.includes('..')) {
    throw new AppError(422, 'invalid_argument', 'Absolute paths and parent traversal are not allowed')
  }
  return value
}

function runConsole(cwd: string, binary: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
  const started = Date.now()
  return new Promise((resolve) => {
    execFile(
      binary,
      args,
      { cwd, timeout: 6000, maxBuffer: 512 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? Number((error as unknown as { code: number }).code)
            : error
              ? 1
              : 0
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode,
          durationMs: Date.now() - started,
        })
      },
    )
  })
}

function activeArtifactDir(project: ProjectRow): string | null {
  if (!project.active_deployment_id) return null
  const deployment = one<{ artifact_hash: string | null; status: string }>(
    'SELECT artifact_hash, status FROM hosting_deployments WHERE id = ?',
    project.active_deployment_id,
  )
  if (!deployment?.artifact_hash || deployment.status !== 'ready') return null
  return treeDir(deployment.artifact_hash)
}

/* -------------------------------------------------------------------------- */
/* Routes                                                                     */
/* -------------------------------------------------------------------------- */

export function registerPlatformRoutes(app: FastifyInstance): void {
  /* ---------------------------------------------------------------------- */
  /* Runtimes                                                               */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/runtimes', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    const orgId = requireOrg(context)

    const projects = all<{
      id: string
      name: string
      slug: string
      framework: string
      status: string
      active_deployment_id: string | null
      language: string | null
      version: string | null
      worker_count: number | null
      profile: string | null
      start_command: string | null
      health_path: string | null
      updated_at: string | null
    }>(
      `SELECT p.id, p.name, p.slug, p.framework, p.status, p.active_deployment_id,
              r.language, r.version, r.worker_count, r.profile, r.start_command, r.health_path, r.updated_at
         FROM hosting_projects p
         LEFT JOIN hosting_runtime_configs r ON r.project_id = p.id
        WHERE p.org_id = ?
        ORDER BY p.created_at DESC`,
      orgId,
    )

    const workers = all<{ project_id: string; total: number }>(
      `SELECT r.project_id, COUNT(*) AS total
         FROM hosting_runtime_configs r
         JOIN hosting_projects p ON p.id = r.project_id
        WHERE p.org_id = ?
        GROUP BY r.project_id`,
      orgId,
    )
    const workerCount = new Map(workers.map((row) => [row.project_id, row.total]))

    const external = await fetchCatalog()
    const known = new Set(RUNTIME_CATALOG.map((family) => family.language))
    const mergedCatalog = [
      ...RUNTIME_CATALOG,
      ...external.families
        .filter((family) => !known.has(family.language))
        .map(({ source: _source, ...family }) => family),
    ]

    return {
      projects: projects.map((project) => ({
        ...project,
        configured: Boolean(project.language),
        hasWorkers: (workerCount.get(project.id) ?? 0) > 0,
      })),
      catalog: mergedCatalog,
      catalogSource: external.source,
      plan: planForOrg(orgId),
      maleod: maleodState(),
    }
  })

  app.put('/api/v1/projects/:projectId/runtime', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'runtime:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = requireOrg(context)
    const project = projectForOrg(projectId, orgId)

    const payload = parse(
      z.object({
        language: z.string().trim().min(2).max(20),
        version: z.string().trim().min(1).max(20),
        workerCount: z.number().int().min(1).max(16).default(1),
        profile: z.enum(['dev', 'production', 'high_concurrency']).default('production'),
        startCommand: z.string().trim().max(200).optional(),
        healthPath: z.string().trim().max(120).default('/healthz'),
      }),
      request.body,
    )

    const family = RUNTIME_CATALOG.find((entry) => entry.language === payload.language)
    if (!family) {
      throw new AppError(422, 'unknown_runtime', `Runtime "${payload.language}" is not supported by the buildpacks`)
    }
    if (!family.versions.includes(payload.version)) {
      throw new AppError(422, 'unknown_version', `${family.label} ${payload.version} is not available`, {
        versions: family.versions,
      })
    }

    const now = nowIso()
    run(
      `INSERT INTO hosting_runtime_configs
         (project_id, language, version, worker_count, profile, start_command, health_path, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         language = excluded.language, version = excluded.version,
         worker_count = excluded.worker_count, profile = excluded.profile,
         start_command = excluded.start_command, health_path = excluded.health_path,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      projectId,
      payload.language,
      payload.version,
      payload.workerCount,
      payload.profile,
      payload.startCommand ?? family.defaultStartCommand,
      payload.healthPath,
      context.user.id,
      now,
    )

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'runtime.configure',
      targetType: 'project',
      targetId: projectId,
      meta: { language: payload.language, version: payload.version, workers: payload.workerCount, profile: payload.profile },
      ip: request.ip,
    })
    emit('hosting.runtime.configured', { projectId, language: payload.language, version: payload.version })

    return {
      runtime: one('SELECT * FROM hosting_runtime_configs WHERE project_id = ?', projectId),
      applied: maleodState().connected,
      note: maleodState().connected
        ? 'Configuration stored; maleod will roll the unit on its next reconcile.'
        : 'Configuration stored. The unit starts when maleod is reachable — this control-plane host has no daemon attached.',
      project: { id: project.id, name: project.name },
    }
  })

  /* ---------------------------------------------------------------------- */
  /* 24/7 runtime control — start / stop / restart (desired state)          */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/projects/:projectId/runtime/status', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = requireOrg(context)
    projectForOrg(projectId, orgId)
    const daemon = await maleodStatus()
    let unit: unknown = null
    if (daemon.connected) {
      try {
        const list = (await maleodCall<{ unit: string }[]>('unit.list')) ?? []
        unit = list.find((entry) => entry.unit === projectId) ?? null
      } catch {
        /* ignore */
      }
    }
    return { daemon, unit, desiredState: projectForOrg(projectId, orgId).desired_state, alwaysOn: Boolean(projectForOrg(projectId, orgId).always_on) }
  })

  app.post('/api/v1/projects/:projectId/runtime/:action', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'runtime:write')
    const { projectId, action } = request.params as { projectId: string; action: string }
    if (!['start', 'stop', 'restart'].includes(action)) throw notFound('Action')
    const orgId = requireOrg(context)
    const project = projectForOrg(projectId, orgId)
    const daemon = await maleodStatus()

    const desired = action === 'stop' ? 'stopped' : 'running'
    run('UPDATE hosting_projects SET desired_state = ?, updated_at = ? WHERE id = ?', desired, nowIso(), projectId)

    let applied = false
    let detail = ''
    if (daemon.connected) {
      try {
        if (action === 'stop' || action === 'restart') {
          await maleodCall('unit.stop', { unit: projectId })
        }
        if (action === 'start' || action === 'restart') {
          const runtime = one<{ start_command: string | null }>('SELECT start_command FROM hosting_runtime_configs WHERE project_id = ?', projectId)
          await maleodCall('unit.start', {
            unit: projectId,
            command: runtime?.start_command ?? 'npm start',
            args: [],
            port: 3000,
            env: [],
            workdir: `/var/lib/maleo/projects/${projectId}`,
          })
        }
        applied = true
        detail = 'maleod applied the action.'
      } catch (error) {
        detail = `queued: ${error instanceof Error ? error.message : 'maleod error'}`
      }
    } else {
      detail = 'queued: maleod offline; applied when the daemon connects.'
    }

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: `runtime.${action}`,
      targetType: 'project',
      targetId: projectId,
      meta: { applied, desiredState: desired },
      ip: request.ip,
    })
    emit('hosting.runtime.action', { projectId, action, applied, desiredState: desired })
    reply.status(202)
    return { ok: true, applied, desiredState: desired, alwaysOn: Boolean(project.always_on), detail, daemon }
  })

  /* ---------------------------------------------------------------------- */
  /* Managed databases (organisation-wide view)                             */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/databases', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'database:read')
    const orgId = requireOrg(context)

    const databases = all<{
      id: string
      project_id: string
      project_name: string
      engine: string
      name: string
      status: string
      size_bytes: number
      created_at: string
    }>(
      `SELECT d.id, d.project_id, p.name AS project_name, d.engine, d.name, d.status, d.size_bytes, d.created_at
         FROM hosting_databases d
         JOIN hosting_projects p ON p.id = d.project_id
        WHERE p.org_id = ?
        ORDER BY d.created_at DESC`,
      orgId,
    )

    const engines = [
      { engine: 'sqlite', label: 'SQLite', ready: true, note: 'Provisioned on the control plane, queryable from the panel.' },
      { engine: 'postgresql', label: 'PostgreSQL', ready: false, note: 'Provisioned by maleod on a runtime node.' },
      { engine: 'mariadb', label: 'MariaDB / MySQL', ready: false, note: 'Provisioned by maleod on a runtime node.' },
      { engine: 'redis', label: 'Redis', ready: false, note: 'Provisioned by maleod on a runtime node.' },
      { engine: 'mongodb', label: 'MongoDB', ready: false, note: 'Provisioned by maleod on a runtime node.' },
    ]

    return {
      databases,
      engines,
      plan: planForOrg(orgId),
      usage: orgUsage(orgId),
    }
  })

  /* ---------------------------------------------------------------------- */
  /* Domains, DNS and certificates                                          */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/domains', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'domain:read')
    const orgId = requireOrg(context)

    const routes = all<Record<string, unknown>>(
      `SELECT r.id, r.hostname, r.path_prefix, r.tls, r.project_id, r.created_at,
              p.name AS project_name, d.status AS deployment_status
         FROM hosting_routes r
         JOIN hosting_projects p ON p.id = r.project_id
         LEFT JOIN hosting_deployments d ON d.id = r.deployment_id
        WHERE p.org_id = ?
        ORDER BY r.created_at DESC`,
      orgId,
    )
    const zones = all<{ id: string; project_id: string; project_name: string; domain: string; created_at: string }>(
      `SELECT z.id, z.project_id, p.name AS project_name, z.domain, z.created_at
         FROM hosting_dns_zones z
         JOIN hosting_projects p ON p.id = z.project_id
        WHERE p.org_id = ?
        ORDER BY z.domain`,
      orgId,
    )
    const records = zones.length
      ? all<Record<string, unknown>>(
          `SELECT r.* FROM hosting_dns_records r
             JOIN hosting_dns_zones z ON z.id = r.zone_id
             JOIN hosting_projects p ON p.id = z.project_id
            WHERE p.org_id = ?
            ORDER BY r.type, r.name`,
          orgId,
        )
      : []
    const certificates = routes.length
      ? all<Record<string, unknown>>(
          `SELECT c.* FROM hosting_ssl_certificates c
            WHERE c.hostname IN (${routes.map(() => '?').join(',')})`,
          ...routes.map((route) => String(route.hostname)),
        )
      : []

    const ip = await effectiveServerIp()

    return {
      routes,
      zones,
      records,
      certificates,
      plan: planForOrg(orgId),
      usage: orgUsage(orgId),
      gives: {
        acme: 'HTTP-01 challenge is served by Gungnir on port 80 before redirect',
        nameservers: ['ns1.maleocloud.id', 'ns2.maleocloud.id'],
        serverIp: ip.ip,
        serverIpSource: ip.source,
        instructions: ip.ip
          ? `Create an A record at your DNS provider: Name @ (or "www"), Value ${ip.ip}, TTL 3600. For a subdomain use its name with the same value.`
          : 'Server IP is not configured yet. Ask the platform administrator to set it in Platform Settings, or add MALEO_SERVER_IP.',
      },
    }
  })

  /* ---------------------------------------------------------------------- */
  /* Cron and automations                                                   */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/cron', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    const orgId = requireOrg(context)

    const jobs = all<Record<string, unknown>>(
      `SELECT c.id, c.project_id, p.name AS project_name, c.name, c.schedule, c.command, c.status, c.last_run_at, c.created_at
         FROM hosting_cron_jobs c
         JOIN hosting_projects p ON p.id = c.project_id
        WHERE p.org_id = ?
        ORDER BY c.created_at DESC`,
      orgId,
    )

    return {
      jobs,
      projects: all<{ id: string; name: string }>(
        'SELECT id, name FROM hosting_projects WHERE org_id = ? ORDER BY name',
        orgId,
      ),
      scheduler: {
        connected: maleodState().connected,
        note: 'Cron units are executed by maleod as one-shot systemd-style units inside the project cgroup.',
      },
    }
  })

  app.patch('/api/v1/projects/:projectId/cron/:jobId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'runtime:write')
    const { projectId, jobId } = request.params as { projectId: string; jobId: string }
    const orgId = requireOrg(context)
    projectForOrg(projectId, orgId)

    const payload = parse(z.object({ status: z.enum(['active', 'paused']) }), request.body)
    const result = run(
      'UPDATE hosting_cron_jobs SET status = ? WHERE id = ? AND project_id = ?',
      payload.status,
      jobId,
      projectId,
    )
    if (!result.changes) throw notFound('Cron job')
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'cron.update',
      targetType: 'project',
      targetId: projectId,
      meta: { jobId, status: payload.status },
      ip: request.ip,
    })
    return { job: one('SELECT * FROM hosting_cron_jobs WHERE id = ?', jobId) }
  })

  /* ---------------------------------------------------------------------- */
  /* Artifact console (read-only inspection of the live deployment)          */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/projects/:projectId/console', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = requireOrg(context)
    const project = projectForOrg(projectId, orgId)
    const dir = activeArtifactDir(project)
    return {
      projectId,
      projectName: project.name,
      ready: Boolean(dir),
      commands: [...consoleCommands],
      maleod: maleodState(),
      note: dir
        ? 'Read-only commands run against the active deployment artifact tree on the control plane. An interactive PTY runs on runtime nodes under maleod.'
        : 'No ready production deployment yet — promote one before opening the console.',
    }
  })

  app.post('/api/v1/projects/:projectId/console', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'runtime:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = requireOrg(context)
    const project = projectForOrg(projectId, orgId)

    const payload = parse(
      z.object({
        command: z.string().trim().min(1).max(20),
        args: z.array(z.string()).max(12).default([]),
      }),
      request.body,
    )

    if (payload.command === 'help') {
      return {
        output: `Allowed read-only commands: ${[...consoleCommands].join(', ')}\nExamples: ls -la, cat maleo.json, head -n 40 index.html, find . -name "*.json"`,
        exitCode: 0,
        durationMs: 0,
      }
    }

    if (!consoleCommands.has(payload.command)) {
      throw new AppError(422, 'command_not_allowed', `"${payload.command}" is not an allowed console command`)
    }

    const dir = activeArtifactDir(project)
    if (!dir) throw new AppError(409, 'no_active_deployment', 'Promote a ready deployment before using the console')
    if (!existsSync(dir)) throw new AppError(409, 'artifact_missing', 'The artifact tree for the active deployment is missing')

    const args = payload.args.map(assertSafeArgument)
    const result = await runConsole(dir, payload.command, args)

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'console.exec',
      targetType: 'project',
      targetId: projectId,
      meta: { command: payload.command, args, exitCode: result.exitCode },
      ip: request.ip,
    })

    return {
      output: result.stdout,
      error: result.stderr,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      cwd: dir,
    }
  })

  /* ---------------------------------------------------------------------- */
  /* Marketplace                                                            */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/marketplace', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const orgId = requireOrg(context)

    const rows = all<{
      code: string
      name: string
      framework: string
      tagline: string
      description: string
      category: string
      first_class: number
      sort_order: number
    }>('SELECT * FROM hosting_starters ORDER BY sort_order, name')

    const installed = all<{ id: string; framework: string; created_at: string }>(
      'SELECT id, framework, created_at FROM hosting_projects WHERE org_id = ?',
      orgId,
    )

    return {
      starters: rows.map((row) => {
        const definition = starterByCode(row.code)
        return {
          code: row.code,
          name: row.name,
          framework: row.framework,
          tagline: row.tagline,
          description: row.description,
          category: row.category,
          firstClass: row.first_class === 1,
          runtime: definition?.runtime ?? null,
          fileCount: definition?.files.length ?? 0,
          installedInOrganization: installed.filter((project) => project.framework === row.framework).length,
        }
      }),
      plan: planForOrg(orgId),
      usage: orgUsage(orgId),
      maleod: maleodState(),
    }
  })

  app.post('/api/v1/marketplace/:code/deploy', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const orgId = requireOrg(context)
    const { code } = request.params as { code: string }
    const starter = starterByCode(code)
    if (!starter) throw notFound('Starter')
    if (!one('SELECT 1 FROM hosting_starters WHERE code = ?', code)) throw notFound('Starter')

    const payload = parse(
      z.object({ name: z.string().trim().min(2).max(60).optional() }).default({}),
      request.body ?? {},
    )

    const plan = planForOrg(orgId)
    const usage = orgUsage(orgId)
    if (plan.max_projects > 0 && usage.projects >= plan.max_projects) {
      throw new AppError(402, 'plan_limit', `The ${plan.name} plan allows ${plan.max_projects} projects. Upgrade to install more starters.`, {
        limit: plan.max_projects,
        usage: usage.projects,
      })
    }

    const projectName = payload.name ?? starter.name
    const slug = uniqueSlug(orgId, projectName)
    const projectId = newId('prj')
    const deploymentId = newId('dpl')
    const now = nowIso()
    const node = one<{ id: string }>("SELECT id FROM hosting_nodes WHERE status = 'online' ORDER BY name LIMIT 1")

    const files = starter.files.map((file) => ({
      path: file.path,
      content: file.content,
      sha256: createHash('sha256').update(Buffer.from(file.content, 'utf8')).digest('hex'),
    }))
    const tree = storeTree(files)

    tx(() => {
      run(
        `INSERT INTO hosting_projects (id, org_id, name, slug, framework, repository, status, node_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, 'active', ?, ?, ?, ?)`,
        projectId,
        orgId,
        projectName,
        slug,
        starter.framework,
        node?.id ?? null,
        context.user.id,
        now,
        now,
      )
      run(
        `INSERT INTO hosting_routes (id, project_id, hostname, path_prefix, tls, created_at, updated_at)
         VALUES (?, ?, ?, '/', 1, ?, ?)`,
        newId('rte'),
        projectId,
        `${slug}-${orgId.slice(-4)}.maleo.app`,
        now,
        now,
      )
      run(
        `INSERT INTO hosting_deployments
           (id, project_id, environment, status, framework, commit_ref, commit_message,
            artifact_hash, artifact_path, file_count, size_bytes, log_path, created_by, created_at, finished_at, meta)
         VALUES (?, ?, 'production', 'ready', ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        deploymentId,
        projectId,
        starter.framework,
        `Marketplace starter ${starter.code}`,
        tree.treeHash,
        tree.dir,
        tree.fileCount,
        tree.sizeBytes,
        context.user.id,
        now,
        now,
        JSON.stringify({ starter: starter.code, files: tree.fileCount }),
      )
      run('UPDATE hosting_projects SET active_deployment_id = ? WHERE id = ?', deploymentId, projectId)
      run('UPDATE hosting_routes SET deployment_id = ? WHERE project_id = ?', deploymentId, projectId)
    })

    writeBuildLog(deploymentId, `marketplace starter ${starter.code} installed: ${tree.fileCount} files, ${(tree.sizeBytes / 1024).toFixed(1)} KiB`)
    writeBuildLog(deploymentId, `artifact tree ${tree.treeHash} stored at content-addressed root`)
    writeBuildLog(
      deploymentId,
      starter.runtime.startCommand
        ? `runtime ${starter.runtime.language} ${starter.runtime.version} recorded; unit start is handled by maleod (${maleodState().connected ? 'connected' : 'not connected'})`
        : 'static artifact: served directly by Gungnir from the artifact store',
    )
    writeBuildLog(deploymentId, 'atomic cutover complete (production)')

    const rendered = writeGungnirfile()

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'marketplace.install',
      targetType: 'project',
      targetId: projectId,
      meta: { starter: starter.code, deploymentId },
      ip: request.ip,
    })
    emit('hosting.project.created', { projectId, orgId, starter: starter.code })

    reply.status(201)
    return {
      project: one<ProjectRow>('SELECT * FROM hosting_projects WHERE id = ?', projectId),
      deployment: one<Record<string, unknown>>('SELECT * FROM hosting_deployments WHERE id = ?', deploymentId),
      starter: { code: starter.code, name: starter.name, framework: starter.framework, runtime: starter.runtime },
      previewPath: `/preview/${deploymentId}/`,
      gungnir: { hash: rendered.hash, routeCount: rendered.routeCount },
    }
  })

  app.get('/api/v1/marketplace/catalog', async () => ({
    starters: STARTERS.map((starter) => ({
      code: starter.code,
      name: starter.name,
      framework: starter.framework,
      fileCount: starter.files.length,
      files: starter.files.map((file) => file.path),
    })),
  }))
}
