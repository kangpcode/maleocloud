import type { FastifyInstance, FastifyRequest } from 'fastify'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDeploymentSchema, promoteSchema } from '@maleo/shared-types'
import { all, nowIso, one, run, tx } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { AppError, notFound, parse } from '../lib/errors.ts'
import { newId } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import {
  logPath,
  readBuildLog,
  readManifest,
  storeTree,
  treeDir,
  writeBuildLog,
} from '../lib/artifacts.ts'
import { detectFramework, detectionSummary } from '../lib/framework-detect.ts'
import { writeGungnirfile, upstreamPort } from '../lib/gungnirfile.ts'
import { maleodCall } from '../lib/maleod.ts'
import { env } from '../env.ts'
import { projectForOrg } from './projects.routes.ts'

export interface DeploymentRow {
  id: string
  project_id: string
  environment: 'production' | 'preview'
  status: 'queued' | 'building' | 'ready' | 'failed' | 'cancelled'
  framework: string
  commit_ref: string | null
  commit_message: string | null
  artifact_hash: string | null
  artifact_path: string | null
  file_count: number
  size_bytes: number
  log_path: string | null
  created_by: string
  created_at: string
  finished_at: string | null
  meta: string | null
}

function deploymentForOrg(deploymentId: string, orgId: string): DeploymentRow {
  const row = one<DeploymentRow>(
    `SELECT d.* FROM hosting_deployments d
       JOIN hosting_projects p ON p.id = d.project_id
      WHERE d.id = ? AND p.org_id = ?`,
    deploymentId,
    orgId,
  )
  if (!row) throw notFound('Deployment')
  return row
}

function readDetectionFiles(hash: string): Record<string, string> {
  const contents: Record<string, string> = {}
  const dir = treeDir(hash)
  for (const name of ['package.json', 'Cargo.toml', 'composer.json', 'deno.json', 'go.mod', 'Dockerfile']) {
    const path = join(dir, name)
    if (existsSync(path)) {
      try {
        contents[name] = readFileSync(path, 'utf8').slice(0, 200_000)
      } catch {
        /* unreadable file: detection falls back to path-only rules */
      }
    }
  }
  return contents
}

function cutover(projectId: string, deployment: DeploymentRow): void {
  const now = nowIso()
  tx(() => {
    run('UPDATE hosting_projects SET active_deployment_id = ?, updated_at = ? WHERE id = ?', deployment.id, now, projectId)
    run(
      'UPDATE hosting_routes SET deployment_id = ?, updated_at = ? WHERE project_id = ?',
      deployment.id,
      now,
      projectId,
    )
  })
}

async function probeUrl(url: string): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  const started = Date.now()
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': 'maleod-health-probe/1.0' },
      signal: AbortSignal.timeout(6000),
    })
    await response.arrayBuffer()
    return { ok: response.status < 500, status: response.status, latencyMs: Date.now() - started }
  } catch {
    return { ok: false, status: 0, latencyMs: Date.now() - started }
  }
}

async function probePreview(deploymentId: string, upstream = false): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  const url = upstream
    ? `http://127.0.0.1:${upstreamPort(deploymentId)}/healthz`
    : `http://127.0.0.1:${env.MALEO_API_PORT}/preview/${deploymentId}/`
  return probeUrl(url)
}

/** Build a shell command that installs dependencies then serves the app. */
function serveCommand(framework: string, documentRoot: string | null, port: number): string {
  const root = documentRoot && documentRoot !== '.' ? documentRoot : 'public'
  switch (framework) {
    case 'papastro':
    case 'php':
      return `composer install --no-dev --optimize-autoloader 2>/dev/null; php -S 0.0.0.0:${port} -t ${root}`
    case 'node':
    case 'bun':
    case 'deno':
    case 'nextjs':
    case 'nuxt':
    case 'sveltekit':
    case 'astro':
    case 'vue':
    case 'react':
      return `npm install --omit=dev 2>/dev/null; npm start`
    case 'python':
      return `pip install -r requirements.txt 2>/dev/null; python -m uvicorn main:app --host 0.0.0.0 --port ${port}`
    case 'go':
      return `go build -o app . 2>/dev/null; ./app`
    case 'rust':
    case 'rufast':
      return `cargo build --release 2>/dev/null; ./target/release/app`
    default:
      return `npm install --omit=dev 2>/dev/null; npm start`
  }
}

export function registerDeploymentRoutes(app: FastifyInstance): void {
  app.post('/api/v1/projects/:projectId/deployments', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'deploy:create')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    const project = projectForOrg(projectId, orgId)
    const payload = parse(createDeploymentSchema, request.body)

    const tree = storeTree(payload.files.map((file) => ({ path: file.path, sha256: file.sha256, content: file.content })))
    const manifest = readManifest(tree.treeHash)
    const contents = readDetectionFiles(tree.treeHash)
    const detection = detectFramework({ paths: manifest.map((entry) => entry.path), contents })

    const id = newId('dpl')
    const createdAt = nowIso()
    const logFile = logPath(id)
    run(
      `INSERT INTO hosting_deployments
         (id, project_id, environment, status, framework, commit_ref, commit_message,
          artifact_hash, artifact_path, file_count, size_bytes, log_path, created_by, created_at)
       VALUES (?, ?, ?, 'building', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      projectId,
      payload.environment,
      detection.framework,
      payload.commitRef ?? null,
      payload.message ?? null,
      tree.treeHash,
      tree.dir,
      tree.fileCount,
      tree.sizeBytes,
      logFile,
      context.user.id,
      createdAt,
    )
    // Resolve an `autodetect` project to the detected framework on first deploy.
    // An explicit choice (including a custom "other" runtime) is preserved.
    if (project.framework === 'autodetect' || !project.framework) {
      run('UPDATE hosting_projects SET framework = ?, updated_at = ? WHERE id = ?', detection.framework, createdAt, projectId)
    }

    writeBuildLog(id, `maleo deploy accepted: ${tree.fileCount} files, ${(tree.sizeBytes / 1024).toFixed(1)} KiB`)
    writeBuildLog(id, `artifact tree ${tree.treeHash} stored at content-addressed root`)
    writeBuildLog(id, detectionSummary(detection))

    const envVars = all<{ key: string }>(
      'SELECT key FROM hosting_env_vars WHERE project_id = ? AND environment = ?',
      projectId,
      payload.environment,
    )
    writeBuildLog(id, `environment: ${envVars.length} variable(s) available (values never logged)`)

    const entryIndex = ['index.html', 'public/index.html'].find((candidate) =>
      manifest.some((file) => file.path === candidate),
    )
    const isPrebuilt = Boolean(entryIndex)
    let status: DeploymentRow['status'] = 'ready'
    const notes: string[] = []

    if (!isPrebuilt) {
      writeBuildLog(
        id,
        `no index.html at the artifact root — a native build is required for framework "${detection.framework}"`,
      )
      let unitStarted = false
      try {
        try {
          const plan = await maleodCall<{ command?: string }>('plan.build', { files: manifest.map((file) => file.path) })
          writeBuildLog(id, `maleod build plan: ${plan?.command ?? detection.buildCommand ?? 'n/a'}`)
        } catch (error) {
          writeBuildLog(id, `plan.build skipped: ${error instanceof Error ? error.message : String(error)}`)
        }
        const port = upstreamPort(id)
        const command = serveCommand(detection.framework, detection.documentRoot, port)
        writeBuildLog(id, `serve: ${command}`)
        await maleodCall('unit.start', {
          unit: id,
          command: 'sh',
          args: ['-c', command],
          port,
          env: [],
          workdir: treeDir(tree.treeHash),
        }, 120_000)
        unitStarted = true
        writeBuildLog(id, `maleod started unit ${id} on port ${port}`)
        const probe = await probePreview(id, true)
        writeBuildLog(id, `health probe GET /preview/${id}/ -> ${probe.status} in ${probe.latencyMs}ms ${probe.ok ? 'OK' : 'FAILED'}`)
        if (!probe.ok) {
          status = 'failed'
          notes.push('health_probe_failed')
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        writeBuildLog(id, `maleod build failed: ${message}`)
        if (unitStarted) {
          status = 'failed'
          notes.push('maleod_build_failed')
        } else {
          writeBuildLog(id, 'connect it with: sudo bash infra/install/connect-maleod.sh')
          status = 'queued'
          notes.push('maleod_required')
        }
      }
    } else {
      writeBuildLog(id, `static entry resolved: ${entryIndex}`)
      const probe = await probePreview(id)
      writeBuildLog(
        id,
        `health probe GET /preview/${id}/ -> ${probe.status} in ${probe.latencyMs}ms ${probe.ok ? 'OK' : 'FAILED'}`,
      )
      if (!probe.ok) {
        status = 'failed'
        notes.push('health_probe_failed')
      }
    }

    const finishedAt = nowIso()
    run(
      'UPDATE hosting_deployments SET status = ?, finished_at = ?, meta = ? WHERE id = ?',
      status,
      finishedAt,
      JSON.stringify({ detection, notes, healthPath: payload.healthPath ?? null }),
      id,
    )

    if (status === 'ready' && payload.environment === 'production') {
      cutover(projectId, (one<DeploymentRow>('SELECT * FROM hosting_deployments WHERE id = ?', id)!))
      const rendered = writeGungnirfile()
      writeBuildLog(id, `atomic cutover complete; Gungnirfile ${rendered.hash.slice(0, 12)} hot-reloaded (${rendered.routeCount} routes)`)
    } else if (status === 'ready') {
      const rendered = writeGungnirfile()
      writeBuildLog(id, `preview deployment ready at /preview/${id}/ (${rendered.routeCount} routes in Gungnirfile)`)
    }

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'deployment.create',
      targetType: 'deployment',
      targetId: id,
      meta: { projectId, environment: payload.environment, status, framework: detection.framework },
      ip: request.ip,
    })
    emit(
      `deployment.${status === 'ready' ? 'ready' : 'failed'}`,
      { deploymentId: id, projectId, environment: payload.environment, framework: detection.framework },
      {
        notification: {
          userId: context.user.id,
          kind: status === 'ready' ? 'deployment.ready' : 'deployment.failed',
          title: status === 'ready' ? `${project?.name ?? 'Project'} deployment ready` : 'Deployment failed',
          body:
            status === 'ready'
              ? `${payload.environment} · ${detection.framework} · ${tree.fileCount} files`
              : `See build log for ${project?.name ?? 'project'}`,
          link: `/app/projects/${projectId}`,
        },
      },
    )

    reply.status(201)
    return {
      deployment: one<DeploymentRow>('SELECT * FROM hosting_deployments WHERE id = ?', id),
      detection,
      log: readBuildLog(id),
      previewPath: `/preview/${id}/`,
    }
  })

  app.get('/api/v1/projects/:projectId/deployments', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'deploy:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)
    return {
      deployments: all<DeploymentRow>(
        'SELECT * FROM hosting_deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT 50',
        projectId,
      ),
    }
  })

  app.get('/api/v1/deployments/:deploymentId/logs', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'deploy:read')
    const { deploymentId } = request.params as { deploymentId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Deployment')
    const deployment = deploymentForOrg(deploymentId, orgId)
    const log = readBuildLog(deploymentId)
    return {
      deploymentId,
      status: deployment.status,
      lines: log.split('\n').filter(Boolean),
      text: log,
    }
  })

  app.get('/api/v1/deployments/:deploymentId/logs/stream', async (request, reply) => {
    const context = authenticate(request)
    requirePermission(context, 'deploy:read')
    const { deploymentId } = request.params as { deploymentId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Deployment')
    deploymentForOrg(deploymentId, orgId)

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    let sent = 0
    const tick = (): void => {
      const text = readBuildLog(deploymentId)
      const lines = text.split('\n').filter(Boolean)
      for (const line of lines.slice(sent)) {
        reply.raw.write(`data: ${JSON.stringify({ line })}\n\n`)
      }
      sent = lines.length
      const status = one<{ status: string }>('SELECT status FROM hosting_deployments WHERE id = ?', deploymentId)
      if (status && ['ready', 'failed', 'cancelled'].includes(status.status)) {
        reply.raw.write(`event: done\ndata: ${JSON.stringify({ status: status.status })}\n\n`)
        clearInterval(timer)
        reply.raw.end()
      }
    }
    const timer = setInterval(tick, 900)
    tick()
    request.raw.on('close', () => clearInterval(timer))
  })

  const promote = async (request: FastifyRequest) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'deploy:promote')
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    const { projectId } = request.params as { projectId: string }
    projectForOrg(projectId, orgId)
    const payload = parse(promoteSchema, request.body)
    const deployment = deploymentForOrg(payload.deploymentId, orgId)
    if (deployment.project_id !== projectId) {
      throw new AppError(422, 'wrong_project', 'That deployment belongs to another project')
    }
    if (deployment.status !== 'ready') throw new AppError(409, 'not_ready', 'Only ready deployments can be promoted')

    cutover(projectId, deployment)
    const rendered = writeGungnirfile()
    writeBuildLog(deployment.id, `promoted to production; Gungnirfile ${rendered.hash.slice(0, 12)} reloaded`)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'deployment.promote',
      targetType: 'deployment',
      targetId: deployment.id,
      meta: { projectId },
      ip: request.ip,
    })
    emit('deployment.promoted', { deploymentId: deployment.id, projectId }, {
      notification: {
        userId: context.user.id,
        kind: 'deployment.promoted',
        title: 'Traffic switched',
        body: `Deployment ${deployment.id.slice(-6)} is now serving production`,
        link: `/app/projects/${projectId}`,
      },
    })
    return {
      ok: true,
      deployment,
      gungnir: { hash: rendered.hash, routeCount: rendered.routeCount, path: rendered.path },
    }
  }

  app.post('/api/v1/projects/:projectId/deployments/promote', promote)
  app.post('/api/v1/projects/:projectId/rollback', promote)
}
