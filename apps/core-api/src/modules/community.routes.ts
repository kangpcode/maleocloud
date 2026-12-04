import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { communitySubmitSchema } from '@maleo/shared-types'
import { all, nowIso, one, run } from '../db/index.ts'
import { authenticate, assertCsrf, requireInternal, requirePermission } from '../auth/context.ts'
import { AppError, notFound, parse } from '../lib/errors.ts'
import { newId } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import { logger } from '../logger.ts'

interface AutoCheck {
  passed: boolean
  detail: string
  evidence: Record<string, unknown>
}

async function checkOpenSource(repositoryUrl: string): Promise<AutoCheck> {
  const match = /github\.com\/([^/]+)\/([^/?#]+)/i.exec(repositoryUrl)
  if (!match) {
    return { passed: false, detail: 'Only public GitHub repositories can be verified automatically', evidence: {} }
  }
  const [, owner, repoRaw] = match
  const repo = repoRaw!.replace(/\.git$/, '')
  try {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'maleocloud-community-check' },
      signal: AbortSignal.timeout(9000),
    })
    if (response.status === 404) {
      return { passed: false, detail: 'Repository not found or not public', evidence: { owner, repo } }
    }
    if (!response.ok) {
      return {
        passed: false,
        detail: `GitHub API returned ${response.status}; a human reviewer will check the repository`,
        evidence: { owner, repo },
      }
    }
    const data = (await response.json()) as {
      private: boolean
      archived: boolean
      license: { spdx_id?: string } | null
      pushed_at?: string
      stargazers_count?: number
      size?: number
    }
    const pushedDays = data.pushed_at
      ? Math.floor((Date.now() - new Date(data.pushed_at).getTime()) / 86_400_000)
      : null
    const hasLicense = Boolean(data.license?.spdx_id && data.license.spdx_id !== 'NOASSERTION')
    const active = pushedDays !== null && pushedDays <= 365
    const passed = !data.private && !data.archived && hasLicense && active && (data.size ?? 0) > 0
    return {
      passed,
      detail: passed
        ? `Public repository with ${data.license?.spdx_id} license, last push ${pushedDays} day(s) ago`
        : [
            data.private ? 'repository is private' : null,
            data.archived ? 'repository is archived' : null,
            !hasLicense ? 'no OSI license detected' : null,
            !active ? 'no commits in the last 12 months' : null,
          ]
            .filter(Boolean)
            .join('; ') || 'Repository did not meet the open-source criteria',
      evidence: {
        license: data.license?.spdx_id ?? null,
        pushedAt: data.pushed_at ?? null,
        stars: data.stargazers_count ?? 0,
        sizeKb: data.size ?? 0,
      },
    }
  } catch (error) {
    logger.warn('community auto-check unavailable', { error: String(error) })
    return {
      passed: false,
      detail: 'GitHub could not be reached from the control plane; queued for manual review',
      evidence: { owner, repo, unavailable: true },
    }
  }
}

export function registerCommunityRoutes(app: FastifyInstance): void {
  app.get('/api/v1/community/status', async (request) => {
    const context = authenticate(request)
    const orgId = context.viewer.organizationId
    const current = orgId
      ? one<Record<string, unknown>>(
          'SELECT * FROM billing_community_verifications WHERE org_id = ? ORDER BY created_at DESC LIMIT 1',
          orgId,
        )
      : undefined
    return {
      current: current ?? null,
      history: orgId
        ? all<Record<string, unknown>>(
            'SELECT id, path, status, created_at, renew_at, review_note FROM billing_community_verifications WHERE org_id = ? ORDER BY created_at DESC LIMIT 10',
            orgId,
          )
        : [],
      criteria: [
        {
          path: 'open_source',
          title: 'Open source',
          detail: 'Public OSI-licensed repository deployed on MaleoCloud with an organic commit history.',
        },
        {
          path: 'academic',
          title: 'Academic / student / community',
          detail: 'Student ID or institutional email (.ac.id / .edu), or a registered tech community profile.',
        },
        {
          path: 'ecosystem',
          title: 'RuFast / Papastro ecosystem',
          detail: 'An active project built with RuFast or Papastro, published openly or for education.',
        },
      ],
    }
  })

  app.post('/api/v1/community/submit', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'community:submit')
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Organization')
    const payload = parse(communitySubmitSchema, request.body)

    const pending = one<{ id: string }>(
      "SELECT id FROM billing_community_verifications WHERE org_id = ? AND status = 'pending'",
      orgId,
    )
    if (pending) throw new AppError(409, 'already_pending', 'A Community application is already awaiting review')

    let check: AutoCheck
    if (payload.path === 'open_source') {
      if (!payload.repositoryUrl) throw new AppError(422, 'repository_required', 'Add the public repository URL')
      check = await checkOpenSource(payload.repositoryUrl)
    } else if (payload.path === 'academic') {
      const email = payload.institutionEmail ?? context.user.email
      const domain = email.split('@')[1] ?? ''
      const academic = /\.(ac|edu)(\.[a-z]{2,})?$/.test(domain) || domain.endsWith('.ac.id')
      check = {
        passed: academic,
        detail: academic
          ? `Institutional domain verified: ${domain}`
          : 'Use an institutional email (.ac.id / .edu) or attach a student/community document for manual review',
        evidence: { domain },
      }
    } else {
      const project = one<{ id: string; framework: string }>(
        "SELECT id, framework FROM hosting_projects WHERE org_id = ? AND framework IN ('rufast', 'papastro') LIMIT 1",
        orgId,
      )
      check = {
        passed: Boolean(project),
        detail: project
          ? `Detected ${project.framework} project ${project.id.slice(-6)} in this organization`
          : 'No RuFast or Papastro project found in this organization yet',
        evidence: { projectId: project?.id ?? null, framework: project?.framework ?? null },
      }
    }

    if (payload.path === 'open_source' && !check.passed && !check.evidence.unavailable) {
      throw new AppError(422, 'auto_check_failed', check.detail, check.evidence)
    }

    const id = newId('cmv')
    run(
      `INSERT INTO billing_community_verifications
         (id, user_id, org_id, path, repository_url, institution_email, statement, auto_check,
          auto_check_detail, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      id,
      context.user.id,
      orgId,
      payload.path,
      payload.repositoryUrl ?? null,
      payload.institutionEmail ?? null,
      payload.statement,
      check.passed ? 'passed' : 'needs_review',
      check.detail,
      nowIso(),
    )

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'community.submit',
      targetType: 'community_verification',
      targetId: id,
      meta: { path: payload.path, autoCheck: check.passed },
      ip: request.ip,
    })
    emit('community.submitted', { verificationId: id, orgId }, {
      notification: {
        userId: context.user.id,
        kind: 'community.submitted',
        title: 'Community application submitted',
        body: check.detail,
        link: '/app/community',
      },
    })

    return { verification: one('SELECT * FROM billing_community_verifications WHERE id = ?', id), autoCheck: check }
  })

  app.get('/api/v1/community/queue', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'community:review')
    requireInternal(context)
    return {
      queue: all<Record<string, unknown>>(
        `SELECT v.*, u.email AS user_email, u.name AS user_name, o.name AS org_name, o.plan_code
           FROM billing_community_verifications v
           JOIN identity_users u ON u.id = v.user_id
           JOIN identity_orgs o ON o.id = v.org_id
          WHERE v.status = 'pending'
          ORDER BY v.created_at ASC`,
      ),
    }
  })

  app.post('/api/v1/community/:verificationId/review', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'community:review')
    requireInternal(context)
    const { verificationId } = request.params as { verificationId: string }
    const payload = parse(
      z.object({
        decision: z.enum(['approve', 'reject']),
        note: z.string().trim().max(400).optional(),
      }),
      request.body,
    )
    const verification = one<{ id: string; org_id: string; user_id: string; status: string }>(
      'SELECT id, org_id, user_id, status FROM billing_community_verifications WHERE id = ?',
      verificationId,
    )
    if (!verification) throw notFound('Community application')
    if (verification.status !== 'pending') throw new AppError(409, 'already_reviewed', 'Already reviewed')

    const renewAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 182).toISOString()
    run(
      'UPDATE billing_community_verifications SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, renew_at = ? WHERE id = ?',
      payload.decision === 'approve' ? 'approved' : 'rejected',
      payload.note ?? null,
      context.user.id,
      nowIso(),
      payload.decision === 'approve' ? renewAt : null,
      verificationId,
    )

    if (payload.decision === 'approve') {
      emit('community.approved', { verificationId, orgId: verification.org_id }, {
        notification: {
          userId: verification.user_id,
          kind: 'community.approved',
          title: 'Community plan approved',
          body: '2 vCPU / 2 GB / 15 GB with priority build cache is being applied to your organization.',
          link: '/app/billing',
        },
      })
      run('UPDATE identity_orgs SET plan_code = ? WHERE id = ?', 'community', verification.org_id)
      const existing = one<{ id: string }>(
        'SELECT id FROM billing_subscriptions WHERE org_id = ? ORDER BY created_at DESC LIMIT 1',
        verification.org_id,
      )
      if (existing) {
        run(
          "UPDATE billing_subscriptions SET plan_code = 'community', status = 'active', period_end = ?, updated_at = ? WHERE id = ?",
          renewAt,
          nowIso(),
          existing.id,
        )
      }
    }

    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: `community.${payload.decision}`,
      targetType: 'community_verification',
      targetId: verificationId,
      meta: { note: payload.note },
      ip: request.ip,
    })
    return { ok: true, status: payload.decision === 'approve' ? 'approved' : 'rejected' }
  })
}
