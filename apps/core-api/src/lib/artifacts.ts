import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, normalize, resolve, sep } from 'node:path'
import { env } from '../env.ts'
import { AppError } from './errors.ts'

export interface IncomingFile {
  path: string
  sha256: string
  content?: string
}

export interface StoredTree {
  treeHash: string
  dir: string
  sizeBytes: number
  fileCount: number
  missing: string[]
}

const root = resolve(process.cwd(), env.MALEO_ARTIFACT_ROOT)
const blobsDir = join(root, 'blobs')
const treesDir = join(root, 'trees')
const manifestsDir = join(root, 'manifests')
const logsDir = join(root, 'logs')

for (const dir of [blobsDir, treesDir, manifestsDir, logsDir]) mkdirSync(dir, { recursive: true })

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')

/** Rejects traversal, absolute paths and NUL bytes before anything touches disk. */
export function safeRelativePath(input: string): string {
  const cleaned = normalize(input).replaceAll('\\', '/')
  if (
    cleaned.startsWith('/') ||
    cleaned.startsWith('..') ||
    cleaned.includes('../') ||
    cleaned.includes('\0')
  ) {
    throw new AppError(400, 'unsafe_path', `Unsafe artifact path: ${input}`)
  }
  return cleaned
}

function assertInside(base: string, target: string): string {
  const resolved = resolve(base, target)
  if (resolved !== base && !resolved.startsWith(base + sep)) {
    throw new AppError(400, 'unsafe_path', 'Path escapes the artifact root')
  }
  return resolved
}

export function storeTree(files: IncomingFile[]): StoredTree {
  if (!files.length) throw new AppError(400, 'empty_artifact', 'A deployment needs at least one file')

  const manifest: { path: string; sha256: string; size: number }[] = []
  const missing: string[] = []

  for (const file of files) {
    const relative = safeRelativePath(file.path)
    if (file.content !== undefined) {
      const buffer = Buffer.from(file.content, 'utf8')
      const digest = sha256(buffer)
      if (digest !== file.sha256) {
        throw new AppError(422, 'hash_mismatch', `Content hash mismatch for ${relative}`)
      }
      const blobPath = join(blobsDir, digest)
      if (!existsSync(blobPath)) writeFileSync(blobPath, buffer)
      manifest.push({ path: relative, sha256: digest, size: buffer.byteLength })
      continue
    }
    const blobPath = join(blobsDir, file.sha256)
    if (!existsSync(blobPath)) {
      missing.push(relative)
      continue
    }
    manifest.push({ path: relative, sha256: file.sha256, size: statSync(blobPath).size })
  }

  if (missing.length) {
    throw new AppError(400, 'missing_blobs', 'Some files were not uploaded in this or a previous deployment', {
      missing: missing.slice(0, 50),
    })
  }

  manifest.sort((a, b) => a.path.localeCompare(b.path))
  const treeHash = sha256(manifest.map((entry) => `${entry.path}:${entry.sha256}`).join('\n')).slice(0, 32)
  const dir = join(treesDir, treeHash)

  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
    for (const entry of manifest) {
      const target = assertInside(dir, entry.path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, readFileSync(join(blobsDir, entry.sha256)))
    }
    writeFileSync(join(manifestsDir, `${treeHash}.json`), JSON.stringify(manifest, null, 2))
  }

  return {
    treeHash,
    dir,
    sizeBytes: manifest.reduce((sum, entry) => sum + entry.size, 0),
    fileCount: manifest.length,
    missing,
  }
}

export function treeDir(hash: string): string {
  if (!/^[a-f0-9]{16,64}$/.test(hash)) throw new AppError(400, 'bad_artifact', 'Malformed artifact hash')
  return join(treesDir, hash)
}

export function treeExists(hash: string): boolean {
  try {
    return existsSync(treeDir(hash))
  } catch {
    return false
  }
}

export function readManifest(hash: string): { path: string; sha256: string; size: number }[] {
  try {
    return JSON.parse(readFileSync(join(manifestsDir, `${hash}.json`), 'utf8')) as {
      path: string
      sha256: string
      size: number
    }[]
  } catch {
    return []
  }
}

export function listTreeFiles(hash: string): string[] {
  const base = treeDir(hash)
  const out: string[] = []
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), relative)
      else out.push(relative)
    }
  }
  if (existsSync(base)) walk(base, '')
  return out
}

export function writeBuildLog(deploymentId: string, line: string): void {
  const stamp = new Date().toISOString()
  appendFileSync(join(logsDir, `${deploymentId}.log`), `${stamp} ${line}\n`, 'utf8')
}

export function readBuildLog(deploymentId: string): string {
  const file = join(logsDir, `${deploymentId}.log`)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

export function logPath(deploymentId: string): string {
  return join(logsDir, `${deploymentId}.log`)
}

export const artifactRoot = root
