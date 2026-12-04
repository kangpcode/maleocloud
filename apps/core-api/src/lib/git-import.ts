import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { all, nowIso, one, run } from '../db/index.ts'
import { AppError } from './errors.ts'
import { newId } from './ids.ts'
import { audit } from './audit.ts'
import { emit } from './events.ts'
import { logPath, readManifest, storeTree, treeDir, writeBuildLog, type IncomingFile } from './artifacts.ts'
import { detectFramework, detectionSummary } from './framework-detect.ts'
import { writeGungnirfile, upstreamPort } from './gungnirfile.ts'
import { maleodCall } from './maleod.ts'
import { serveCommand, probeUpstream } from './serve.ts'
import { env } from '../env.ts'
import type { ProjectRow } from '../modules/projects.routes.ts'
import type { DeploymentRow } from '../modules/deployments.routes.ts'

const execFileAsync = promisify(execFile)

/** Hosts we are willing to clone from (prevents SSRF against internal hosts). */
const ALLOWED_HOSTS = ['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'gitea.com']
const MAX_FILES = 4000
const MAX_FILE_BYTES = 2 * 1024 * 1024

export interface NormalizedRepo {
  url: string
  host: string
  path: string
}

/** Parse `owner/name`, a full URL, or `git@host:owner/name` into a safe https URL. */
export function normalizeRepo(input: string): NormalizedRepo | null {
  let value = input.trim()
  if (!value) return null
  if (value.includes('://')) {
    try {
      const url = new URL(value)
      value = `${url.host}${url.pathname}`
    } catch {
      return null
    }
  }
  value = value.replace(/^git@([^:]+):/, '$1/').replace(/^\/+/, '').replace(/\.git$/i, '')
  let host: string
  let path: string
  const withHost = value.match(/^([a-z0-9.-]+\.[a-z]{2,})\/(.+)$/i)
  if (withHost) {
    host = withHost[1]!.toLowerCase()
    path = withHost[2]!
  } else {
    // Bare `owner/name` defaults to GitHub.
    if (!/^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)*$/.test(value)) return null
    host = 'github.com'
    path = value
  }
  path = path.replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '')
  if (!ALLOWED_HOSTS.includes(host)) return null
  if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(path)) return null
  return { url: `https://${host}/${path}.git`, host, path }
}

async function walk(dir: string, base = dir): Promise<IncomingFile[]> {
  const out: IncomingFile[] = []
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'target') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await walk(full, base)))
    } else if (entry.isFile()) {
      const info = await stat(full)
      if (info.size > MAX_FILE_BYTES) continue
      const raw = await readFile(full)
      if (raw.includes(0)) continue // skip binary
      const path = full.slice(base.length + 1).split('\\').join('/')
      out.push({ path, sha256: createHash('sha256').update(raw).digest('hex'), content: raw.toString('utf8') })
    }
    if (out.length >= MAX_FILES) break
  }
  return out
}

export interface GitImportResult {
  files: IncomingFile[]
  commit: string
  fileCount: number
  sizeBytes: number
}

/** Shallow-clone a repository's default branch and read its text files. */
export async function importRepository(input: string): Promise<GitImportResult> {
  const repo = normalizeRepo(input)
  if (!repo) throw new AppError(422, 'invalid_repository', 'Unsupported or invalid Git repository')
  const dir = await mkdtemp(join(tmpdir(), 'maleo-git-'))
  try {
    await execFileAsync('git', ['clone', '--depth', '1', '--quiet', repo.url, dir], {
      timeout: 90_000,
      maxBuffer: 10 * 1024 * 1024,
    })
    let commit = ''
    try {
      commit = (await execFileAsync('git', ['-C', dir, 'rev-parse', 'HEAD'])).stdout.trim()
    } catch {
      /* empty repo */
    }
    const files = await walk(dir)
    if (!files.length) throw new AppError(422, 'empty_repository', 'The repository has no importable files')
    return {
      files,
      commit,
      fileCount: files.length,
      sizeBytes: files.reduce((sum, file) => sum + Buffer.byteLength(file.content ?? ''), 0),
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError(502, 'git_clone_failed', 'Could not clone the repository. Check the URL and that it is public.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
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
        /* ignore */
      }
    }
  }
  return contents
}

async function probePreview(deploymentId: string): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  const started = Date.now()
  try {
    const response = await fetch(`http://127.0.0.1:${env.MALEO_API_PORT}/preview/${deploymentId}/`, {
      headers: { 'user-agent': 'maleod-health-probe/1.0' },
      signal: AbortSignal.timeout(6000),
    })
    await response.arrayBuffer()
    return { ok: response.status < 500, status: response.status, latencyMs: Date.now() - started }
  } catch {
    return { ok: false, status: 0, latencyMs: Date.now() - started }
  }
}

/**
 * Clone the project's repository and turn it into a real deployment (artifact
 * tree + framework detection + preview). Used when a project is created with a
 * Git repository and by the explicit "Import from Git" action.
 */
export async function importGitToProject(
  project: ProjectRow,
  repository: string,
  userId: string,
  environment: 'production' | 'preview' = 'preview',
): Promise<DeploymentRow> {
  const imported = await importRepository(repository)
  const tree = storeTree(imported.files)
  const manifest = readManifest(tree.treeHash)
  const detection = detectFramework({ paths: manifest.map((entry) => entry.path), contents: readDetectionFiles(tree.treeHash) })

  const id = newId('dpl')
  const createdAt = nowIso()
  const logFile = logPath(id)
  run(
    `INSERT INTO hosting_deployments
       (id, project_id, environment, status, framework, commit_ref, commit_message,
        artifact_hash, artifact_path, file_count, size_bytes, log_path, created_by, created_at)
     VALUES (?, ?, ?, 'building', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    project.id,
    environment,
    detection.framework,
    imported.commit || null,
    `Imported from ${repository}`,
    tree.treeHash,
    tree.dir,
    tree.fileCount,
    tree.sizeBytes,
    logFile,
    userId,
    createdAt,
  )
  if (project.framework === 'autodetect' || !project.framework) {
    run('UPDATE hosting_projects SET framework = ?, updated_at = ? WHERE id = ?', detection.framework, createdAt, project.id)
  }

  writeBuildLog(id, `git import accepted: ${imported.fileCount} files from ${repository}`)
  writeBuildLog(id, `commit ${imported.commit.slice(0, 12) || 'unknown'}`)
  writeBuildLog(id, detectionSummary(detection))

  const entryIndex = ['index.html', 'public/index.html'].find((candidate) => manifest.some((file) => file.path === candidate))
  let status: DeploymentRow['status'] = 'ready'
  const notes: string[] = []
  if (!entryIndex) {
    writeBuildLog(id, `no index.html at the artifact root — a native build is required for framework "${detection.framework}"`)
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
      const probe = await probeUpstream(id)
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
    const probe = await probePreview(id)
    writeBuildLog(id, `health probe GET /preview/${id}/ -> ${probe.status} in ${probe.latencyMs}ms ${probe.ok ? 'OK' : 'FAILED'}`)
    if (!probe.ok) {
      status = 'failed'
      notes.push('health_probe_failed')
    }
  }

  run(
    'UPDATE hosting_deployments SET status = ?, finished_at = ?, meta = ? WHERE id = ?',
    status,
    nowIso(),
    JSON.stringify({ detection, notes, source: 'git', repository }),
    id,
  )

  const deployment = one<DeploymentRow>('SELECT * FROM hosting_deployments WHERE id = ?', id)!
  if (status === 'ready' && environment === 'production') {
    run('UPDATE hosting_projects SET active_deployment_id = ?, updated_at = ? WHERE id = ?', id, nowIso(), project.id)
    run('UPDATE hosting_routes SET deployment_id = ?, updated_at = ? WHERE project_id = ?', id, nowIso(), project.id)
  }
  writeGungnirfile()

  audit({
    actorId: userId,
    action: 'deployment.git_import',
    targetType: 'deployment',
    targetId: id,
    meta: { projectId: project.id, repository, status, framework: detection.framework, files: imported.fileCount },
    ip: 'system',
  })
  emit(`deployment.${status === 'ready' ? 'ready' : 'failed'}`, {
    deploymentId: id,
    projectId: project.id,
    environment,
    framework: detection.framework,
  })
  return deployment
}