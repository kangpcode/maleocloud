import { createHash } from 'node:crypto'
import * as vscode from 'vscode'
import type { DeploymentFile } from './types.ts'

/**
 * Files are uploaded as UTF-8 text: the control-plane deployment API accepts
 * text artifacts, and the CLI/artifact store handles binary blobs. Anything
 * binary is reported rather than silently mangled.
 */
const MAX_FILE_BYTES = 1_500_000
const MAX_TOTAL_BYTES = 12_000_000
const MAX_FILES = 4000

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.astro',
  '.output',
  'vendor',
  '.maleo',
  '.venv',
  '__pycache__',
  'coverage',
])

export interface SkippedFile {
  path: string
  reason: string
}

export interface CollectedFiles {
  files: DeploymentFile[]
  skipped: SkippedFile[]
  totalBytes: number
}

const sha256 = (value: Buffer): string => createHash('sha256').update(value).digest('hex')

export async function collectDeploymentFiles(root: vscode.Uri): Promise<CollectedFiles> {
  const files: DeploymentFile[] = []
  const skipped: SkippedFile[] = []
  let totalBytes = 0

  const walk = async (directory: vscode.Uri, prefix: string): Promise<void> => {
    const entries = await vscode.workspace.fs.readDirectory(directory)
    entries.sort(([left], [right]) => left.localeCompare(right))

    for (const [name, type] of entries) {
      if (name === '.' || name === '..') continue
      const relative = prefix ? `${prefix}/${name}` : name

      if (type & vscode.FileType.Directory) {
        if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
        await walk(vscode.Uri.joinPath(directory, name), relative)
        continue
      }
      if (type & vscode.FileType.SymbolicLink) {
        skipped.push({ path: relative, reason: 'symlink' })
        continue
      }
      if (!(type & vscode.FileType.File)) continue
      if (name.startsWith('.')) {
        skipped.push({ path: relative, reason: 'dotfile' })
        continue
      }
      if (files.length >= MAX_FILES) {
        skipped.push({ path: relative, reason: `over ${MAX_FILES} files` })
        continue
      }

      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(directory, name))
      if (bytes.byteLength > MAX_FILE_BYTES) {
        skipped.push({ path: relative, reason: `larger than ${(MAX_FILE_BYTES / 1_000_000).toFixed(1)} MB` })
        continue
      }
      if (totalBytes + bytes.byteLength > MAX_TOTAL_BYTES) {
        skipped.push({ path: relative, reason: 'deployment size budget exceeded' })
        continue
      }
      if (bytes.includes(0)) {
        skipped.push({ path: relative, reason: 'binary file — upload it with the maleo CLI artifact store' })
        continue
      }

      totalBytes += bytes.byteLength
      files.push({
        path: relative,
        sha256: sha256(Buffer.from(bytes)),
        content: Buffer.from(bytes).toString('utf8'),
      })
    }
  }

  await walk(root, '')

  if (!files.length) {
    throw new Error('No deployable text files found in the selected folder.')
  }
  return { files, skipped, totalBytes }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
