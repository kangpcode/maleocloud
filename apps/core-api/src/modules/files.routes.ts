import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { all, one, run, tx } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { badRequest, conflict, notFound, parse } from '../lib/errors.ts'
import { newId } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { safeRelativePath, artifactRoot, readManifest, treeDir } from '../lib/artifacts.ts'

const blobsDir = join(artifactRoot, 'blobs')
mkdirSync(blobsDir, { recursive: true })

const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex')

interface FileRow {
  id: string
  project_id: string
  path: string
  mime: string
  size_bytes: number
  sha256: string
  blob_ref: string
  created_by: string
  created_at: string
  updated_at: string
}

function projectGuard(projectId: string, orgId: string | null): void {
  if (!orgId) throw notFound('Project')
  const row = one('SELECT id FROM hosting_projects WHERE id = ? AND org_id = ?', projectId, orgId)
  if (!row) throw notFound('Project')
}

export function registerFileRoutes(app: FastifyInstance): void {
  // List
  app.get('/api/v1/projects/:projectId/files', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)

    const q = request.query as { prefix?: string; limit?: string }
    const limit = Math.min(Math.max(Number(q.limit ?? 200) || 200, 1), 1000)
    let sql = 'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE project_id = ?'
    const params: unknown[] = [projectId]
    if (q.prefix) {
      sql += ' AND path LIKE ?'
      params.push(`${q.prefix}%`)
    }
    sql += ' ORDER BY path LIMIT ?'
    params.push(limit)

    const rows = all<FileRow>(sql, ...params)
    return { files: rows }
  })

  // Content
  app.get('/api/v1/projects/:projectId/files/:fileId/content', async (request, reply) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const { projectId, fileId } = request.params as { projectId: string; fileId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)
    const row = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ? AND project_id = ?',
      fileId,
      projectId,
    )
    if (!row) throw notFound('File')

    const blobPath = join(blobsDir, row.blob_ref)
    if (!existsSync(blobPath)) throw notFound('File content')
    const buffer = readFileSync(blobPath)

    reply.header('content-type', row.mime)
    reply.header('content-length', String(buffer.byteLength))
    reply.header('content-disposition', `attachment; filename="${row.path.split('/').pop() ?? 'file'}"`)
    reply.header('etag', `"${row.sha256}"`)
    reply.header('cache-control', 'private, max-age=0, must-revalidate')
    return reply.send(buffer)
  })

  // Text read (for the editor)
  app.get('/api/v1/projects/:projectId/files/:fileId/text', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const { projectId, fileId } = request.params as { projectId: string; fileId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)
    const row = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ? AND project_id = ?',
      fileId,
      projectId,
    )
    if (!row) throw notFound('File')
    if (row.size_bytes > 5 * 1024 * 1024) throw badRequest('file too large to edit')
    const blobPath = join(blobsDir, row.blob_ref)
    if (!existsSync(blobPath)) throw notFound('File content')
    const content = readFileSync(blobPath).toString('utf8')
    return { file: row, content }
  })

  // Save text content (editor)
  app.put('/api/v1/projects/:projectId/files/:fileId/content', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId, fileId } = request.params as { projectId: string; fileId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)
    const payload = parse(z.object({ content: z.string().max(5 * 1024 * 1024) }), request.body)
    const row = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ? AND project_id = ?',
      fileId,
      projectId,
    )
    if (!row) throw notFound('File')

    const buffer = Buffer.from(payload.content, 'utf8')
    const digest = sha256(buffer)
    const blobPath = join(blobsDir, digest)
    if (!existsSync(blobPath)) writeFileSync(blobPath, buffer)
    const now = new Date().toISOString()
    run(
      'UPDATE hosting_project_files SET size_bytes = ?, sha256 = ?, blob_ref = ?, updated_at = ? WHERE id = ?',
      buffer.byteLength,
      digest,
      digest,
      now,
      fileId,
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'file.save',
      targetType: 'project',
      targetId: projectId,
      meta: { fileId, path: row.path, size: buffer.byteLength },
      ip: request.ip,
    })
    const updated = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ?',
      fileId,
    )
    return { file: updated }
  })

  // New file (editor / file manager)
  app.post('/api/v1/projects/:projectId/files/new', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)
    const payload = parse(
      z.object({ path: z.string().trim().min(1).max(500), content: z.string().max(5 * 1024 * 1024).optional() }),
      request.body,
    )
    const safePath = safeRelativePath(payload.path)
    const buffer = Buffer.from(payload.content ?? '', 'utf8')
    const digest = sha256(buffer)
    const blobPath = join(blobsDir, digest)
    if (!existsSync(blobPath)) writeFileSync(blobPath, buffer)
    const now = new Date().toISOString()
    const existing = one<{ id: string }>(
      'SELECT id FROM hosting_project_files WHERE project_id = ? AND path = ?',
      projectId,
      safePath,
    )
    let fileId: string
    if (existing) {
      run(
        'UPDATE hosting_project_files SET size_bytes = ?, sha256 = ?, blob_ref = ?, updated_at = ? WHERE id = ?',
        buffer.byteLength,
        digest,
        digest,
        now,
        existing.id,
      )
      fileId = existing.id
    } else {
      fileId = newId('fil')
      run(
        `INSERT INTO hosting_project_files (id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        fileId,
        projectId,
        safePath,
        'text/plain',
        buffer.byteLength,
        digest,
        digest,
        context.user.id,
        now,
        now,
      )
    }
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'file.create',
      targetType: 'project',
      targetId: projectId,
      meta: { path: safePath },
      ip: request.ip,
    })
    const row = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ?',
      fileId,
    )
    reply.status(existing ? 200 : 201)
    return { file: row }
  })

  // Upload
  app.post('/api/v1/projects/:projectId/files', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)

    const data = await request.file()
    if (!data) throw badRequest('file field is required')

    const buffer = await data.toBuffer()
    if (buffer.byteLength === 0) throw badRequest('empty file')
    if (buffer.byteLength > 5 * 1024 * 1024) throw badRequest('file exceeds 5 MB limit')

    const fieldPath = (data.fields?.path as { value?: string } | undefined)?.value
    const rawPath = (fieldPath && String(fieldPath).trim()) || data.filename || 'untitled'
    const safePath = safeRelativePath(rawPath)

    const digest = sha256(buffer)
    const blobPath = join(blobsDir, digest)
    if (!existsSync(blobPath)) writeFileSync(blobPath, buffer)

    const mime = data.mimetype || 'application/octet-stream'
    const now = new Date().toISOString()

    const existing = one<{ id: string }>(
      'SELECT id FROM hosting_project_files WHERE project_id = ? AND path = ?',
      projectId,
      safePath,
    )

    let fileId: string
    if (existing) {
      run(
        'UPDATE hosting_project_files SET mime = ?, size_bytes = ?, sha256 = ?, blob_ref = ?, updated_at = ? WHERE id = ?',
        mime,
        buffer.byteLength,
        digest,
        digest,
        now,
        existing.id,
      )
      fileId = existing.id
    } else {
      fileId = newId('fil')
      run(
        `INSERT INTO hosting_project_files (id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        fileId,
        projectId,
        safePath,
        mime,
        buffer.byteLength,
        digest,
        digest,
        context.user.id,
        now,
        now,
      )
    }

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'file.upload',
      targetType: 'project',
      targetId: projectId,
      meta: { path: safePath, size: buffer.byteLength },
      ip: request.ip,
    })

    const row = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ?',
      fileId,
    )
    reply.status(existing ? 200 : 201)
    return { file: row }
  })

  // Rename
  app.patch('/api/v1/projects/:projectId/files/:fileId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId, fileId } = request.params as { projectId: string; fileId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)

    const payload = parse(z.object({ path: z.string().trim().min(1).max(500) }), request.body)
    const safePath = safeRelativePath(payload.path)

    const row = one<{ id: string }>(
      'SELECT id FROM hosting_project_files WHERE id = ? AND project_id = ?',
      fileId,
      projectId,
    )
    if (!row) throw notFound('File')

    const clash = one<{ id: string }>(
      'SELECT id FROM hosting_project_files WHERE project_id = ? AND path = ? AND id <> ?',
      projectId,
      safePath,
      fileId,
    )
    if (clash) throw conflict('A file already exists at that path')

    const now = new Date().toISOString()
    run('UPDATE hosting_project_files SET path = ?, updated_at = ? WHERE id = ? AND project_id = ?', safePath, now, fileId, projectId)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'file.rename',
      targetType: 'project',
      targetId: projectId,
      meta: { fileId, path: safePath },
      ip: request.ip,
    })
    const updated = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ?',
      fileId,
    )
    return { file: updated }
  })

  // Delete
  app.delete('/api/v1/projects/:projectId/files/:fileId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'project:write')
    const { projectId, fileId } = request.params as { projectId: string; fileId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)

    const row = one<FileRow>(
      'SELECT id, project_id, path, mime, size_bytes, sha256, blob_ref, created_by, created_at, updated_at FROM hosting_project_files WHERE id = ? AND project_id = ?',
      fileId,
      projectId,
    )
    if (!row) throw notFound('File')
    run('DELETE FROM hosting_project_files WHERE id = ? AND project_id = ?', fileId, projectId)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'file.delete',
      targetType: 'project',
      targetId: projectId,
      meta: { path: row.path },
      ip: request.ip,
    })
    return { ok: true }
  })

  // Artifact files (read-only) — the files of the latest deployment, e.g. a
  // Git import. These come from the content-addressed artifact store.
  app.get('/api/v1/projects/:projectId/artifact-files', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)

    const deployment = one<{ id: string; artifact_hash: string | null; status: string; framework: string; commit_ref: string | null }>(
      `SELECT id, artifact_hash, status, framework, commit_ref
         FROM hosting_deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT 1`,
      projectId,
    )
    if (!deployment?.artifact_hash) {
      return { deploymentId: deployment?.id ?? null, status: deployment?.status ?? null, framework: deployment?.framework ?? null, files: [] }
    }
    const files = readManifest(deployment.artifact_hash)
    return {
      deploymentId: deployment.id,
      status: deployment.status,
      framework: deployment.framework,
      commitRef: deployment.commit_ref,
      files,
    }
  })

  app.get('/api/v1/projects/:projectId/artifact-files/*', async (request, reply) => {
    const context = authenticate(request)
    requirePermission(context, 'project:read')
    const { projectId, '*': rest } = request.params as { projectId: string; '*': string }
    const orgId = context.viewer.organizationId
    projectGuard(projectId, orgId)

    const deployment = one<{ artifact_hash: string | null }>(
      'SELECT artifact_hash FROM hosting_deployments WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
      projectId,
    )
    if (!deployment?.artifact_hash) throw notFound('Artifact file')
    const tree = treeDir(deployment.artifact_hash)
    const clean = (rest ?? '').replace(/^\/+/, '')
    if (clean.includes('..') || clean.includes('\0')) throw notFound('Artifact file')
    const target = join(tree, clean)
    if (target !== tree && !target.startsWith(tree + '/')) throw notFound('Artifact file')
    if (!existsSync(target)) throw notFound('Artifact file')
    const buffer = readFileSync(target)
    reply.header('content-type', 'application/octet-stream')
    reply.header('content-length', String(buffer.byteLength))
    reply.header('cache-control', 'private, max-age=0, must-revalidate')
    return reply.send(buffer)
  })
}