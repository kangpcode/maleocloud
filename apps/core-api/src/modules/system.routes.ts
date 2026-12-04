import type { FastifyInstance } from 'fastify'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { createHash, createHmac } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { all, one, run, nowIso } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { AppError, badRequest, notFound, parse } from '../lib/errors.ts'
import { hostHistory, sampleHost, subscribeHost } from '../lib/metrics.ts'
import { artifactRoot, treeDir } from '../lib/artifacts.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import { duitkuStatus } from '../lib/duitku.ts'
import { writeGungnirfile } from '../lib/gungnirfile.ts'
import { env, isProduction } from '../env.ts'
import { PLATFORM, FRAMEWORK_LABELS, SUPPORTED_FRAMEWORKS, platformSettingsSchema } from '@maleo/shared-types'
import { getSettings, updateSettings } from '../lib/settings.ts'
import { maleodStatus } from '../lib/maleod.ts'
import { gungnirVersion, GUNGNIR_VERSION } from '../lib/gungnir-version.ts'
import { fetchCatalog, fetchPortalMarketplace } from '../lib/catalog.ts'
import { getLicense, activateLicense } from '../lib/license.ts'

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
}

function resolvePreviewPath(deploymentId: string, relative: string): { file: string; tree: string } | null {
  const deployment = one<{ id: string; status: string; artifact_hash: string | null }>(
    'SELECT id, status, artifact_hash FROM hosting_deployments WHERE id = ?',
    deploymentId,
  )
  if (!deployment || !deployment.artifact_hash || deployment.status !== 'ready') return null
  const tree = treeDir(deployment.artifact_hash)
  if (!existsSync(tree)) return null

  const clean = relative.replace(/^\/+/, '')
  if (clean.includes('..') || clean.includes('\0')) return null
  const candidate = resolve(tree, clean)
  if (candidate !== tree && !candidate.startsWith(tree + '/')) return null
  if (existsSync(candidate) && statSync(candidate).isFile()) return { file: candidate, tree }
  return { file: join(tree, 'index.html'), tree }
}

function canonicalRepo(input: string | null | undefined): string | null {
  if (!input) return null
  let value = input.trim()
  if (value.includes('://')) {
    try {
      value = new URL(value).pathname
    } catch {
      /* fall through: treat the whole string as a path */
    }
  }
  value = value.replace(/^\/+/, '').replace(/\.git$/i, '').toLowerCase()
  return value || null
}

const execFileAsync = promisify(execFile)

export function registerSystemRoutes(app: FastifyInstance): void {
  app.get('/healthz', async () => {
    const dbOk = Boolean(one('SELECT 1 AS ok'))
    const maleod = await maleodStatus()
    const gungnir = await gungnirVersion()
    return {
      status: dbOk ? 'ok' : 'degraded',
      service: PLATFORM.name,
      version: PLATFORM.version,
      region: env.MALEO_REGION,
      checks: {
        database: dbOk,
        artifactRoot: existsSync(artifactRoot),
        maleod: maleod.connected,
        gungnir: gungnir.upToDate,
        duitku: duitkuStatus().enabled,
      },
      maleod,
      gungnir,
      uptimeSec: Math.round(process.uptime()),
      timestamp: nowIso(),
    }
  })

  app.get('/api/v1/meta', async () => ({
    platform: {
      ...PLATFORM,
      region: env.MALEO_REGION,
      engine: PLATFORM.engine,
      environment: env.NODE_ENV,
    },
    frameworks: SUPPORTED_FRAMEWORKS.map((framework) => ({
      code: framework,
      label: FRAMEWORK_LABELS[framework],
      firstClass: framework === 'rufast' || framework === 'papastro',
    })),
    capabilities: {
      maleod: await maleodStatus(),
      gungnir: { configured: true, reload: 'SIGHUP', upstream: `${env.MALEO_REGION}` },
      duitku: duitkuStatus(),
      manualPayments: { enabled: true },
      objectStorage: { driver: 'content-addressed-fs' },
    },
    fingerprints: {
      server: `Gungnir/${GUNGNIR_VERSION} (MaleoCloud)`,
      poweredBy: 'MaleoCloud',
      region: env.MALEO_REGION,
    },
  }))

  app.get('/api/v1/system/gungnir/version', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'gungnir:read')
    return gungnirVersion()
  })

  app.post('/api/v1/system/gungnir/validate', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'gungnir:write')
    const rendered = writeGungnirfile()
    try {
      const { stdout } = await execFileAsync('gungnir', ['validate', '-c', rendered.path], { timeout: 6000 })
      return { ok: true, output: (stdout || 'valid').trim(), hash: rendered.hash, routeCount: rendered.routeCount }
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string; message?: string }
      return { ok: false, output: (err.stderr || err.stdout || err.message || 'validation failed').trim(), hash: rendered.hash }
    }
  })

  app.get('/api/v1/system/catalog', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:read')
    const query = request.query as { force?: string }
    return fetchCatalog(query.force === '1' || query.force === 'true')
  })

  app.get('/api/v1/system/marketplace', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:read')
    const query = request.query as { force?: string }
    return fetchPortalMarketplace(query.force === '1' || query.force === 'true')
  })

  app.get('/api/v1/system/license', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'platform:admin')
    return getLicense()
  })

  app.post('/api/v1/system/license', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'platform:admin')
    const payload = parse(z.object({ key: z.string().trim().min(3).max(200) }), request.body)
    const license = await activateLicense(payload.key)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'platform.license.activate',
      targetType: 'platform',
      targetId: 'license',
      meta: { plan: license.plan, provider: license.provider },
      ip: request.ip,
    })
    emit('platform.license.activated', { plan: license.plan })
    return { license }
  })

  app.get('/api/v1/observability/metrics', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    const latest = hostHistory().slice(-1)[0] ?? sampleHost()
    const projectCount = one<{ total: number }>('SELECT COUNT(*) AS total FROM hosting_projects')?.total ?? 0
    const deploymentStats = all<{ status: string; total: number }>(
      'SELECT status, COUNT(*) AS total FROM hosting_deployments GROUP BY status',
    )
    const databases = all<{ engine: string; total: number; bytes: number }>(
      'SELECT engine, COUNT(*) AS total, COALESCE(SUM(size_bytes), 0) AS bytes FROM hosting_databases GROUP BY engine',
    )
    const gungnir = writeGungnirfile()
    return {
      latest,
      history: hostHistory(),
      platform: {
        projects: projectCount,
        deployments: deploymentStats,
        databases,
        gungnirRoutes: gungnir.routeCount,
        gungnirfileHash: gungnir.hash,
        region: env.MALEO_REGION,
      },
    }
  })

  app.get('/api/v1/observability/stream', async (request, reply) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    reply.raw.write(`data: ${JSON.stringify(sampleHost())}\n\n`)
    const unsubscribe = subscribeHost((sample) => {
      reply.raw.write(`data: ${JSON.stringify(sample)}\n\n`)
    })
    const keepAlive = setInterval(() => reply.raw.write(': ping\n\n'), 15_000)
    request.raw.on('close', () => {
      clearInterval(keepAlive)
      unsubscribe()
    })
  })

  /* ---------------------------------------------------------------------- */
  /* Artifact preview serving (stands in for Gungnir on this host)           */
  /* ---------------------------------------------------------------------- */

  const servePreview = async (request: { params: unknown }, reply: import('fastify').FastifyReply) => {
    const { deploymentId, '*': wildcard } = request.params as { deploymentId: string; '*': string }
    const resolved = resolvePreviewPath(deploymentId, wildcard ?? '')
    if (!resolved) throw notFound('Preview')
    const ext = extname(resolved.file).toLowerCase()
    const body = readFileSync(resolved.file)
    reply
      .header('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream')
      .header('cache-control', 'no-store')
      .header('x-robots-tag', 'noindex')
      .header('x-maleo-preview', deploymentId)
    return reply.send(body)
  }

  app.get('/preview/:deploymentId', async (request, reply) => {
    reply.redirect(`/preview/${(request.params as { deploymentId: string }).deploymentId}/`)
  })
  app.get('/preview/:deploymentId/*', servePreview)

  /* ---------------------------------------------------------------------- */
  /* Git webhooks                                                           */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/webhooks/git/:provider', async (request, reply) => {
    const provider = (request.params as { provider: string }).provider
    if (!['github', 'gitlab', 'gitea'].includes(provider)) throw notFound('Provider')
    if (!env.MALEO_GIT_WEBHOOK_SECRET) {
      throw new AppError(
        503,
        'webhook_not_configured',
        'Set MALEO_GIT_WEBHOOK_SECRET to accept git webhooks on this deployment',
      )
    }

    const rawBody = request.rawBody
    const headers = request.headers
    const signatureOk =
      provider === 'gitlab'
        ? headers['x-gitlab-token'] === env.MALEO_GIT_WEBHOOK_SECRET
        : (() => {
            const header = String(
              provider === 'github' ? headers['x-hub-signature-256'] : headers['x-gitea-signature'],
            )
            if (!rawBody) return false
            const digest = createHmac('sha256', env.MALEO_GIT_WEBHOOK_SECRET!).update(rawBody).digest('hex')
            return header === `sha256=${digest}` || header === digest
          })()

    if (!signatureOk) {
      audit({ action: 'webhook.signature_failed', targetType: 'git', targetId: provider, ip: request.ip })
      throw new AppError(401, 'invalid_signature', 'Webhook signature verification failed')
    }

    const payload = request.body as Record<string, unknown>
    const repoField =
      (payload.repository as { html_url?: string; full_name?: string } | undefined)?.html_url ??
      (payload.repository as { full_name?: string } | undefined)?.full_name ??
      (payload.project as { web_url?: string; path_with_namespace?: string } | undefined)?.web_url ??
      (payload.project as { path_with_namespace?: string } | undefined)?.path_with_namespace ??
      null
    const repository = canonicalRepo(repoField)
    const project = repository
      ? one<{ id: string; org_id: string; name: string }>(
          'SELECT id, org_id, name FROM hosting_projects WHERE repository = ?',
          repository,
        )
      : undefined

    emit('git.webhook.received', { provider, repository, projectId: project?.id ?? null })
    audit({
      action: `webhook.${provider}`,
      targetType: 'project',
      targetId: project?.id ?? null,
      meta: { repository },
      ip: request.ip,
    })
    run(
      "INSERT INTO ops_tasks (id, title, description, status, priority, source_type, source_id, created_by, created_at, updated_at) VALUES (?, ?, ?, 'backlog', 'medium', 'manual', ?, NULL, ?, ?)",
      `tsk_${createHash('sha256').update(`${provider}${repository}${Date.now()}`).digest('hex').slice(0, 16)}`,
      `Git push received from ${provider}`,
      `Repository ${repository ?? 'unknown'} pushed. Connect maleod to run the build runner for server-side builds.`,
      project?.id ?? null,
      nowIso(),
      nowIso(),
    )

    reply.status(202)
    return {
      accepted: true,
      provider,
      repository,
      projectId: project?.id ?? null,
      note: 'Push accepted and audited. Server-side build requires the maleod git runner (not connected to this control plane).',
    }
  })

  /* ---------------------------------------------------------------------- */
  /* CSP / security report sink                                             */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/security/report', async (request, reply) => {
    const body = request.body as Record<string, unknown>
    audit({
      action: 'security.report',
      targetType: 'csp',
      meta: { type: body['csp-report'] ? 'csp' : 'generic' },
      ip: request.ip,
    })
    reply.status(204)
    return null
  })

  /* ---------------------------------------------------------------------- */
  /* Platform settings (Superadmin) — main domain, domains, fallback, region */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/system/settings', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'platform:admin')
    return getSettings()
  })

  app.put('/api/v1/system/settings', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'platform:admin')
    const payload = parse(platformSettingsSchema, request.body)
    const settings = updateSettings(payload)
    const rendered = writeGungnirfile()
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'platform.settings.update',
      targetType: 'platform',
      targetId: 'settings',
      meta: payload,
      ip: request.ip,
    })
    emit('platform.settings.updated', { mainDomain: settings.mainDomain, region: settings.region })
    return { settings, gungnirfileHash: rendered.hash, routeCount: rendered.routeCount }
  })

  app.get('/api/v1/system/gungnirfile', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'gungnir:write')
    const rendered = writeGungnirfile()
    return { path: rendered.path, hash: rendered.hash, content: rendered.content, routeCount: rendered.routeCount }
  })

  app.get('/api/v1/system/artifacts', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'runtime:read')
    const rows = all<{ environment: string; status: string; total: number; bytes: number }>(
      'SELECT environment, status, COUNT(*) AS total, COALESCE(SUM(size_bytes), 0) AS bytes FROM hosting_deployments GROUP BY environment, status',
    )
    return { artifactRoot, storage: rows, secureCookies: isProduction }
  })
}
