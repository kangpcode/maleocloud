import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  incidentSchema,
  incidentUpdateSchema,
  kpiDefinitionSchema,
  kpiRecordSchema,
  shiftCheckInSchema,
  shiftHandoverSchema,
  shiftSwapReviewSchema,
  shiftSwapSchema,
  taskCreateSchema,
  taskUpdateSchema,
  timelineSchema,
} from '@maleo/shared-types'
import { all, nowIso, one, run, tx } from '../db/index.ts'
import { authenticate, assertCsrf, requireInternal, requirePermission } from '../auth/context.ts'
import { AppError, notFound, parse } from '../lib/errors.ts'
import { newId } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import { hostHistory, sampleHost } from '../lib/metrics.ts'
import { maleodStatus, maleodCall } from '../lib/maleod.ts'
import { env } from '../env.ts'

function requireOps(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    if (!request.url.startsWith('/api/v1/ops')) return
    const context = authenticate(request)
    requireInternal(context)
  })
}

function computedMetrics(): Record<string, { value: number; unit: string; detail: string }> {
  const paid = one<{ total: number; count: number }>(
    "SELECT COALESCE(SUM(amount_idr + unique_code), 0) AS total, COUNT(*) AS count FROM billing_invoices WHERE status = 'paid'",
  ) ?? { total: 0, count: 0 }
  const deployments = one<{ ready: number; failed: number }>(
    `SELECT SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM hosting_deployments WHERE created_at >= ?`,
    new Date(Date.now() - 30 * 86_400_000).toISOString(),
  ) ?? { ready: 0, failed: 0 }
  const incidents = one<{ avg_ms: number | null; downtime_ms: number }>(
    `SELECT AVG(CASE WHEN resolved_at IS NOT NULL THEN
                (julianday(resolved_at) - julianday(started_at)) * 86400000 END) AS avg_ms,
            COALESCE(SUM(CASE WHEN resolved_at IS NOT NULL THEN
                (julianday(resolved_at) - julianday(started_at)) * 86400000 ELSE 0 END), 0) AS downtime_ms
       FROM ops_incidents WHERE severity IN ('major', 'critical') AND started_at >= ?`,
    new Date(Date.now() - 30 * 86_400_000).toISOString(),
  ) ?? { avg_ms: null, downtime_ms: 0 }
  const proofs = one<{ avg_ms: number | null }>(
    `SELECT AVG((julianday(reviewed_at) - julianday(created_at)) * 86400000) AS avg_ms
       FROM billing_manual_proofs WHERE reviewed_at IS NOT NULL`,
  ) ?? { avg_ms: null }
  const orgs = one<{ total: number; paid: number }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN plan_code NOT IN ('hobby') THEN 1 ELSE 0 END) AS paid
       FROM identity_orgs`,
  ) ?? { total: 0, paid: 0 }
  const subs = one<{ total: number; cancelled: number }>(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled FROM billing_subscriptions",
  ) ?? { total: 0, cancelled: 0 }

  const totalDeployments = (deployments.ready ?? 0) + (deployments.failed ?? 0)
  const windowMinutes = 30 * 24 * 60
  const downtimeMinutes = (incidents.downtime_ms ?? 0) / 60_000
  const latest = hostHistory().slice(-1)[0] ?? sampleHost()

  return {
    mrr: { value: paid.total, unit: 'idr', detail: `${paid.count} paid invoice(s)` },
    build_success_rate: {
      value: totalDeployments ? Number((((deployments.ready ?? 0) / totalDeployments) * 100).toFixed(1)) : 100,
      unit: 'percent',
      detail: `${deployments.ready ?? 0}/${totalDeployments} deployments in 30 days`,
    },
    mttr: {
      value: incidents.avg_ms ? Number(((incidents.avg_ms ?? 0) / 60_000).toFixed(1)) : 0,
      unit: 'ms',
      detail: 'Mean time to recovery for major incidents (minutes)',
    },
    uptime_sla: {
      value: Number((100 - (downtimeMinutes / windowMinutes) * 100).toFixed(2)),
      unit: 'percent',
      detail: `${downtimeMinutes.toFixed(0)} downtime minutes in the last 30 days`,
    },
    gungnir_p95: {
      value: latest.p95LatencyMs,
      unit: 'ms',
      detail: 'p95 latency of control-plane requests (rolling)',
    },
    manual_verify_time: {
      value: proofs.avg_ms ? Number(((proofs.avg_ms ?? 0) / 3_600_000).toFixed(1)) : 0,
      unit: 'count',
      detail: 'Average manual transfer verification (hours)',
    },
    conversion_rate: {
      value: orgs.total ? Number((((orgs.paid ?? 0) / orgs.total) * 100).toFixed(1)) : 0,
      unit: 'percent',
      detail: `${orgs.paid ?? 0}/${orgs.total} organizations on paid plans`,
    },
    churn_rate: {
      value: subs.total ? Number((((subs.cancelled ?? 0) / subs.total) * 100).toFixed(1)) : 0,
      unit: 'percent',
      detail: `${subs.cancelled ?? 0}/${subs.total} subscriptions cancelled`,
    },
  }
}

export function registerOpsRoutes(app: FastifyInstance): void {
  requireOps(app)

  app.get('/api/v1/ops/overview', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:read')
    const latest = hostHistory().slice(-1)[0] ?? sampleHost()
    const today = new Date().toISOString().slice(0, 10)

    return {
      host: latest,
      nodes: all<Record<string, unknown>>('SELECT * FROM hosting_nodes ORDER BY name'),
      counters: {
        tenants: one<{ total: number }>('SELECT COUNT(*) AS total FROM identity_orgs')?.total ?? 0,
        projects: one<{ total: number }>('SELECT COUNT(*) AS total FROM hosting_projects')?.total ?? 0,
        deployments24h:
          one<{ total: number }>(
            'SELECT COUNT(*) AS total FROM hosting_deployments WHERE created_at >= ?',
            new Date(Date.now() - 86_400_000).toISOString(),
          )?.total ?? 0,
        openIncidents:
          one<{ total: number }>("SELECT COUNT(*) AS total FROM ops_incidents WHERE status <> 'resolved'")?.total ?? 0,
        pendingManual:
          one<{ total: number }>("SELECT COUNT(*) AS total FROM billing_manual_proofs WHERE status = 'pending'")?.total ?? 0,
        pendingCommunity:
          one<{ total: number }>(
            "SELECT COUNT(*) AS total FROM billing_community_verifications WHERE status = 'pending'",
          )?.total ?? 0,
      },
      kpis: computedMetrics(),
      activeShift: all<Record<string, unknown>>(
        `SELECT s.id, s.date, s.status, t.name AS template_name, t.start_time, t.end_time, t.kind,
                u.name AS user_name, a.check_in_at
           FROM ops_shift_schedules s
           JOIN ops_shift_templates t ON t.id = s.template_id
           JOIN identity_users u ON u.id = s.user_id
           LEFT JOIN ops_shift_attendances a ON a.schedule_id = s.id AND a.check_out_at IS NULL
          WHERE s.date = ? ORDER BY t.start_time`,
        today,
      ),
      tasksByStatus: all<{ status: string; total: number }>(
        'SELECT status, COUNT(*) AS total FROM ops_tasks GROUP BY status',
      ),
      incidents: all<Record<string, unknown>>(
        "SELECT * FROM ops_incidents WHERE status <> 'resolved' ORDER BY started_at DESC LIMIT 5",
      ),
      queueSummary: {
        manual: all<Record<string, unknown>>(
          "SELECT p.id, p.sender_name, p.created_at, i.number, i.amount_idr, i.unique_code FROM billing_manual_proofs p JOIN billing_invoices i ON i.id = p.invoice_id WHERE p.status = 'pending' ORDER BY p.created_at LIMIT 5",
        ),
        community: all<Record<string, unknown>>(
          "SELECT v.id, v.path, v.auto_check_detail, v.created_at, o.name AS org_name FROM billing_community_verifications v JOIN identity_orgs o ON o.id = v.org_id WHERE v.status = 'pending' ORDER BY v.created_at LIMIT 5",
        ),
      },
    }
  })

  app.get('/api/v1/ops/nodes', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'node:read')
    const nodes = all<Record<string, unknown>>('SELECT * FROM hosting_nodes ORDER BY name')
    const latest = hostHistory().slice(-1)[0] ?? sampleHost()
    return {
      nodes: nodes.map((node) => ({
        ...node,
        live:
          String(node.address).startsWith('local') || String(node.region) === env.MALEO_REGION
            ? {
                cpuPercent: latest.cpuPercent,
                memUsedMb: latest.memUsedMb,
                memTotalMb: latest.memTotalMb,
                diskUsedGb: latest.diskUsedGb,
                diskTotalGb: latest.diskTotalGb,
                load1: latest.load1,
                uptimeSec: latest.nodeUptimeSec,
              }
            : null,
      })),
      maleod: await maleodStatus(),
    }
  })

  /* ---------------------------------------------------------------------- */
  /* Nodes & runtime daemon management                                      */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/ops/nodes', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'node:manage')
    const payload = parse(
      z.object({
        name: z.string().trim().min(2).max(60),
        region: z.string().trim().min(2).max(40),
        address: z.string().trim().min(3).max(120),
        role: z.enum(['runtime', 'build', 'edge', 'db']).default('runtime'),
        capacityVcpu: z.number().min(0).max(1024).default(0),
        capacityRamMb: z.number().int().min(0).default(0),
      }),
      request.body,
    )
    const id = newId('nod')
    run(
      `INSERT INTO hosting_nodes (id, name, region, address, status, role, capacity_vcpu, capacity_ram_mb)
       VALUES (?, ?, ?, ?, 'unknown', ?, ?, ?)`,
      id,
      payload.name,
      payload.region,
      payload.address,
      payload.role,
      payload.capacityVcpu,
      payload.capacityRamMb,
    )
    audit({ actorId: context.user.id, action: 'node.create', targetType: 'node', targetId: id, meta: payload, ip: request.ip })
    emit('node.created', { nodeId: id, name: payload.name })
    reply.status(201)
    return { node: one('SELECT * FROM hosting_nodes WHERE id = ?', id) }
  })

  app.patch('/api/v1/ops/nodes/:nodeId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'node:manage')
    const { nodeId } = request.params as { nodeId: string }
    const existing = one<Record<string, unknown>>('SELECT * FROM hosting_nodes WHERE id = ?', nodeId)
    if (!existing) throw notFound('Node')
    const payload = parse(
      z.object({
        name: z.string().trim().min(2).max(60).optional(),
        region: z.string().trim().min(2).max(40).optional(),
        address: z.string().trim().min(3).max(120).optional(),
        role: z.enum(['runtime', 'build', 'edge', 'db']).optional(),
        capacityVcpu: z.number().min(0).max(1024).optional(),
        capacityRamMb: z.number().int().min(0).optional(),
        status: z.enum(['online', 'degraded', 'offline', 'unknown']).optional(),
      }),
      request.body,
    )
    run(
      `UPDATE hosting_nodes
          SET name = ?, region = ?, address = ?, role = ?, capacity_vcpu = ?, capacity_ram_mb = ?, status = ?
        WHERE id = ?`,
      payload.name ?? existing.name,
      payload.region ?? existing.region,
      payload.address ?? existing.address,
      payload.role ?? existing.role,
      payload.capacityVcpu ?? existing.capacity_vcpu,
      payload.capacityRamMb ?? existing.capacity_ram_mb,
      payload.status ?? existing.status,
      nodeId,
    )
    audit({ actorId: context.user.id, action: 'node.update', targetType: 'node', targetId: nodeId, meta: payload, ip: request.ip })
    emit('node.updated', { nodeId })
    return { node: one('SELECT * FROM hosting_nodes WHERE id = ?', nodeId) }
  })

  app.delete('/api/v1/ops/nodes/:nodeId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'node:manage')
    const { nodeId } = request.params as { nodeId: string }
    const node = one<{ id: string }>('SELECT id FROM hosting_nodes WHERE id = ?', nodeId)
    if (!node) throw notFound('Node')
    run('UPDATE hosting_projects SET node_id = NULL, updated_at = ? WHERE node_id = ?', nowIso(), nodeId)
    run('DELETE FROM hosting_nodes WHERE id = ?', nodeId)
    audit({ actorId: context.user.id, action: 'node.delete', targetType: 'node', targetId: nodeId, ip: request.ip })
    emit('node.deleted', { nodeId })
    return { ok: true }
  })

  app.get('/api/v1/ops/daemon', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:read')
    const daemon = await maleodStatus()
    let units: unknown[] = []
    if (daemon.connected) {
      try {
        units = (await maleodCall<unknown[]>('unit.list')) ?? []
      } catch {
        units = []
      }
    }
    const nodes = all<Record<string, unknown>>('SELECT * FROM hosting_nodes ORDER BY name')
    return {
      daemon,
      units,
      nodes,
      nodeCount: nodes.length,
      onlineNodes: nodes.filter((node) => node.status === 'online').length,
    }
  })

  /* ---------------------------------------------------------------------- */
  /* Tasks                                                                  */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/ops/tasks', async (request) => {
    authenticate(request)
    const status = (request.query as { status?: string }).status
    const tasks = all<Record<string, unknown>>(
      `SELECT t.*, u.name AS assignee_name
         FROM ops_tasks t LEFT JOIN identity_users u ON u.id = t.assignee_id
        ${status ? 'WHERE t.status = ?' : ''}
        ORDER BY CASE t.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
                 t.created_at DESC`,
      ...(status ? [status] : []),
    )
    return {
      tasks,
      assignees: all<{ id: string; name: string; staff_role: string | null }>(
        "SELECT id, name, staff_role FROM identity_users WHERE is_staff = 1 ORDER BY name",
      ),
    }
  })

  app.post('/api/v1/ops/tasks', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:write')
    const payload = parse(taskCreateSchema, request.body)
    const id = newId('tsk')
    run(
      `INSERT INTO ops_tasks (id, title, description, status, priority, assignee_id, due_at, source_type, source_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      payload.title,
      payload.description ?? null,
      payload.status,
      payload.priority,
      payload.assigneeId ?? null,
      payload.dueAt ?? null,
      payload.sourceType,
      payload.sourceId ?? null,
      context.user.id,
      nowIso(),
      nowIso(),
    )
    audit({ actorId: context.user.id, action: 'ops.task.create', targetId: id, meta: { title: payload.title }, ip: request.ip })
    reply.status(201)
    return { task: one('SELECT * FROM ops_tasks WHERE id = ?', id) }
  })

  app.patch('/api/v1/ops/tasks/:taskId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:write')
    const { taskId } = request.params as { taskId: string }
    const existing = one<Record<string, unknown>>('SELECT * FROM ops_tasks WHERE id = ?', taskId)
    if (!existing) throw notFound('Task')
    const payload = parse(taskUpdateSchema, request.body)
    run(
      `UPDATE ops_tasks SET title = ?, description = ?, status = ?, priority = ?, assignee_id = ?,
              due_at = ?, updated_at = ? WHERE id = ?`,
      payload.title ?? existing.title,
      payload.description ?? existing.description,
      payload.status ?? existing.status,
      payload.priority ?? existing.priority,
      payload.assigneeId ?? existing.assignee_id,
      payload.dueAt ?? existing.due_at,
      nowIso(),
      taskId,
    )
    audit({ actorId: context.user.id, action: 'ops.task.update', targetId: taskId, meta: payload, ip: request.ip })
    return { task: one('SELECT * FROM ops_tasks WHERE id = ?', taskId) }
  })

  app.delete('/api/v1/ops/tasks/:taskId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:write')
    const { taskId } = request.params as { taskId: string }
    run('DELETE FROM ops_tasks WHERE id = ?', taskId)
    audit({ actorId: context.user.id, action: 'ops.task.delete', targetId: taskId, ip: request.ip })
    return { ok: true }
  })

  app.get('/api/v1/ops/tasks/:taskId/comments', async (request) => {
    authenticate(request)
    const { taskId } = request.params as { taskId: string }
    return {
      comments: all<Record<string, unknown>>(
        `SELECT c.*, u.name AS author_name FROM ops_task_comments c
           JOIN identity_users u ON u.id = c.author_id
          WHERE c.task_id = ? ORDER BY c.created_at`,
        taskId,
      ),
    }
  })

  app.post('/api/v1/ops/tasks/:taskId/comments', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:write')
    const { taskId } = request.params as { taskId: string }
    const payload = parse(z.object({ body: z.string().trim().min(1).max(2000) }), request.body)
    const id = newId('cmt')
    run(
      'INSERT INTO ops_task_comments (id, task_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      taskId,
      context.user.id,
      payload.body,
      nowIso(),
    )
    reply.status(201)
    return { comment: one('SELECT * FROM ops_task_comments WHERE id = ?', id) }
  })

  /* ---------------------------------------------------------------------- */
  /* Timelines & incidents                                                  */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/ops/timelines', async (request) => {
    authenticate(request)
    const timelines = all<Record<string, unknown>>('SELECT * FROM ops_timelines ORDER BY starts_at DESC LIMIT 60')
    return {
      timelines: timelines.map((timeline) => ({
        ...timeline,
        events: all('SELECT * FROM ops_timeline_events WHERE timeline_id = ? ORDER BY at', timeline.id),
      })),
      incidents: all<Record<string, unknown>>('SELECT * FROM ops_incidents ORDER BY started_at DESC LIMIT 40'),
    }
  })

  app.post('/api/v1/ops/timelines', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:timeline')
    const payload = parse(timelineSchema, request.body)
    const id = newId('tml')
    run(
      `INSERT INTO ops_timelines (id, title, kind, status, visibility, starts_at, ends_at, description, created_by, created_at)
       VALUES (?, ?, ?, 'planned', ?, ?, ?, ?, ?, ?)`,
      id,
      payload.title,
      payload.kind,
      payload.visibility,
      payload.startsAt,
      payload.endsAt ?? null,
      payload.description ?? null,
      context.user.id,
      nowIso(),
    )
    audit({ actorId: context.user.id, action: 'ops.timeline.create', targetId: id, ip: request.ip })
    reply.status(201)
    return { timeline: one('SELECT * FROM ops_timelines WHERE id = ?', id) }
  })

  app.post('/api/v1/ops/timelines/:timelineId/events', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:timeline')
    const { timelineId } = request.params as { timelineId: string }
    const payload = parse(
      z.object({
        at: z.string().trim().min(4).max(40),
        title: z.string().trim().min(2).max(140),
        detail: z.string().trim().max(2000).optional(),
      }),
      request.body,
    )
    const id = newId('tev')
    run(
      'INSERT INTO ops_timeline_events (id, timeline_id, at, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      timelineId,
      payload.at,
      payload.title,
      payload.detail ?? null,
      nowIso(),
    )
    reply.status(201)
    return { event: one('SELECT * FROM ops_timeline_events WHERE id = ?', id) }
  })

  app.post('/api/v1/ops/incidents', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:timeline')
    const payload = parse(incidentSchema, request.body)
    const id = newId('inc')
    const timelineId = newId('tml')
    const now = nowIso()
    run(
      `INSERT INTO ops_timelines (id, title, kind, status, visibility, starts_at, description, created_by, created_at)
       VALUES (?, ?, 'incident', 'in_progress', 'public', ?, ?, ?, ?)`,
      timelineId,
      payload.title,
      now,
      payload.summary ?? null,
      context.user.id,
      now,
    )
    run(
      `INSERT INTO ops_incidents (id, title, severity, status, summary, timeline_id, started_at, created_by)
       VALUES (?, ?, ?, 'investigating', ?, ?, ?, ?)`,
      id,
      payload.title,
      payload.severity,
      payload.summary ?? null,
      timelineId,
      now,
      context.user.id,
    )
    run(
      'INSERT INTO ops_timeline_events (id, timeline_id, at, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      newId('tev'),
      timelineId,
      now,
      'Incident opened',
      payload.summary ?? 'Investigating',
      now,
    )
    audit({ actorId: context.user.id, action: 'ops.incident.create', targetId: id, meta: { severity: payload.severity }, ip: request.ip })
    emit('ops.incident.opened', { incidentId: id, severity: payload.severity }, {
      notification: {
        userId: context.user.id,
        kind: 'ops.incident',
        title: `Incident: ${payload.title}`,
        body: `Severity ${payload.severity}`,
        link: '/app/ops/timelines',
      },
    })
    reply.status(201)
    return { incident: one('SELECT * FROM ops_incidents WHERE id = ?', id) }
  })

  app.post('/api/v1/ops/incidents/:incidentId/update', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:timeline')
    const { incidentId } = request.params as { incidentId: string }
    const payload = parse(incidentUpdateSchema, request.body)
    const incident = one<{ id: string; timeline_id: string | null; started_at: string }>(
      'SELECT id, timeline_id, started_at FROM ops_incidents WHERE id = ?',
      incidentId,
    )
    if (!incident) throw notFound('Incident')
    const resolved = payload.status === 'resolved'
    run(
      'UPDATE ops_incidents SET status = ?, resolved_at = ? WHERE id = ?',
      payload.status,
      resolved ? nowIso() : null,
      incidentId,
    )
    if (incident.timeline_id) {
      run(
        'INSERT INTO ops_timeline_events (id, timeline_id, at, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        newId('tev'),
        incident.timeline_id,
        nowIso(),
        resolved ? 'Resolved' : `Status: ${payload.status}`,
        payload.message,
        nowIso(),
      )
      if (resolved) {
        run("UPDATE ops_timelines SET status = 'completed', ends_at = ? WHERE id = ?", nowIso(), incident.timeline_id)
      }
    }
    audit({ actorId: context.user.id, action: 'ops.incident.update', targetId: incidentId, meta: payload, ip: request.ip })
    return { ok: true, status: payload.status }
  })

  /* ---------------------------------------------------------------------- */
  /* KPI                                                                    */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/ops/kpi', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:read')
    const definitions = all<Record<string, unknown>>('SELECT * FROM ops_kpi_definitions ORDER BY division, name')
    const records = all<Record<string, unknown>>('SELECT * FROM ops_kpi_records ORDER BY period DESC LIMIT 200')
    return {
      definitions,
      records,
      live: computedMetrics(),
      period: new Date().toISOString().slice(0, 7),
      division: all<{ division: string; total: number }>(
        'SELECT division, COUNT(*) AS total FROM ops_kpi_definitions GROUP BY division',
      ),
    }
  })

  app.post('/api/v1/ops/kpi/definitions', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:kpi')
    const payload = parse(kpiDefinitionSchema, request.body)
    run(
      `INSERT INTO ops_kpi_definitions (code, name, unit, target, division, direction)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET name = excluded.name, unit = excluded.unit,
         target = excluded.target, division = excluded.division`,
      payload.code,
      payload.name,
      payload.unit,
      payload.target,
      payload.division,
      payload.unit === 'ms' ? 'lower' : 'higher',
    )
    reply.status(201)
    return { ok: true }
  })

  app.post('/api/v1/ops/kpi/records', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:kpi')
    const payload = parse(kpiRecordSchema, request.body)
    const definition = one<{ code: string }>('SELECT code FROM ops_kpi_definitions WHERE code = ?', payload.definitionCode)
    if (!definition) throw notFound('KPI definition')
    run(
      `INSERT INTO ops_kpi_records (id, definition_code, period, value, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(definition_code, period) DO UPDATE SET value = excluded.value, recorded_by = excluded.recorded_by`,
      newId('kpr'),
      payload.definitionCode,
      payload.period,
      payload.value,
      context.user.id,
      nowIso(),
    )
    audit({ actorId: context.user.id, action: 'ops.kpi.record', meta: payload, ip: request.ip })
    return { ok: true }
  })

  /* ---------------------------------------------------------------------- */
  /* Shifts                                                                 */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/ops/shifts', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:read')
    const from = (request.query as { from?: string }).from ?? new Date().toISOString().slice(0, 10)
    const to = (request.query as { to?: string }).to ?? new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)

    const schedules = all<Record<string, unknown>>(
      `SELECT s.*, t.name AS template_name, t.start_time, t.end_time, t.kind, u.name AS user_name, u.email,
              a.check_in_at, a.check_out_at, a.note AS attendance_note
         FROM ops_shift_schedules s
         JOIN ops_shift_templates t ON t.id = s.template_id
         JOIN identity_users u ON u.id = s.user_id
         LEFT JOIN ops_shift_attendances a ON a.schedule_id = s.id
        WHERE s.date BETWEEN ? AND ?
        ORDER BY s.date, t.start_time`,
      from,
      to,
    )

    return {
      from,
      to,
      templates: all('SELECT * FROM ops_shift_templates ORDER BY start_time'),
      schedules,
      handovers: all<Record<string, unknown>>(
        `SELECT h.*, u.name AS author_name, s.date FROM ops_shift_handovers h
           JOIN identity_users u ON u.id = h.author_id
           JOIN ops_shift_schedules s ON s.id = h.schedule_id
          ORDER BY h.created_at DESC LIMIT 20`,
      ),
      swaps: all<Record<string, unknown>>(
        `SELECT w.*, f.name AS from_name, t.name AS to_name, s.date
           FROM ops_shift_swap_requests w
           JOIN identity_users f ON f.id = w.from_user_id
           JOIN identity_users t ON t.id = w.to_user_id
           JOIN ops_shift_schedules s ON s.id = w.schedule_id
          ORDER BY w.created_at DESC LIMIT 20`,
      ),
      staff: all<{ id: string; name: string; staff_role: string | null }>(
        'SELECT id, name, staff_role FROM identity_users WHERE is_staff = 1 ORDER BY name',
      ),
      me: { id: context.user.id, isStaff: context.viewer.internal },
    }
  })

  app.post('/api/v1/ops/shifts/assign', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:shift')
    const payload = parse(
      z.object({
        templateId: z.string().trim().min(3),
        userId: z.string().trim().min(3),
        date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
      request.body,
    )
    const duplicate = one(
      'SELECT 1 FROM ops_shift_schedules WHERE template_id = ? AND user_id = ? AND date = ?',
      payload.templateId,
      payload.userId,
      payload.date,
    )
    if (duplicate) throw new AppError(409, 'duplicate_shift', 'That person is already on this shift')
    const id = newId('shf')
    run(
      'INSERT INTO ops_shift_schedules (id, template_id, user_id, date, status) VALUES (?, ?, ?, ?, ?)',
      id,
      payload.templateId,
      payload.userId,
      payload.date,
      'scheduled',
    )
    audit({ actorId: context.user.id, action: 'ops.shift.assign', targetId: id, meta: payload, ip: request.ip })
    reply.status(201)
    return { schedule: one('SELECT * FROM ops_shift_schedules WHERE id = ?', id) }
  })

  app.post('/api/v1/ops/shifts/check-in', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:shift')
    const payload = parse(shiftCheckInSchema, request.body)
    const schedule = one<{ id: string; user_id: string }>(
      'SELECT id, user_id FROM ops_shift_schedules WHERE id = ?',
      payload.scheduleId,
    )
    if (!schedule) throw notFound('Shift')
    if (schedule.user_id !== context.user.id && !context.viewer.roles.includes('superadmin')) {
      throw new AppError(403, 'not_your_shift', 'Only the assigned engineer can check in')
    }
    if (one('SELECT 1 FROM ops_shift_attendances WHERE schedule_id = ? AND check_out_at IS NULL', payload.scheduleId)) {
      throw new AppError(409, 'already_checked_in', 'Already checked in to this shift')
    }
    run(
      'INSERT INTO ops_shift_attendances (id, schedule_id, user_id, check_in_at, note) VALUES (?, ?, ?, ?, ?)',
      newId('att'),
      payload.scheduleId,
      context.user.id,
      nowIso(),
      payload.note ?? null,
    )
    run("UPDATE ops_shift_schedules SET status = 'attending' WHERE id = ?", payload.scheduleId)
    audit({ actorId: context.user.id, action: 'ops.shift.check_in', targetId: payload.scheduleId, ip: request.ip })
    return { ok: true }
  })

  app.post('/api/v1/ops/shifts/check-out', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:shift')
    const payload = parse(z.object({ scheduleId: z.string().trim().min(3) }), request.body)
    const attendance = one<{ id: string }>(
      'SELECT id FROM ops_shift_attendances WHERE schedule_id = ? AND check_out_at IS NULL',
      payload.scheduleId,
    )
    if (!attendance) throw notFound('Open attendance')
    run('UPDATE ops_shift_attendances SET check_out_at = ? WHERE id = ?', nowIso(), attendance.id)
    run("UPDATE ops_shift_schedules SET status = 'completed' WHERE id = ?", payload.scheduleId)
    audit({ actorId: context.user.id, action: 'ops.shift.check_out', targetId: payload.scheduleId, ip: request.ip })
    return { ok: true }
  })

  app.delete('/api/v1/ops/shifts/:scheduleId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:write')
    const { scheduleId } = request.params as { scheduleId: string }
    const schedule = one<{ id: string }>('SELECT id FROM ops_shift_schedules WHERE id = ?', scheduleId)
    if (!schedule) throw notFound('Shift')
    tx(() => {
      run('DELETE FROM ops_shift_attendances WHERE schedule_id = ?', scheduleId)
      run('DELETE FROM ops_shift_handovers WHERE schedule_id = ?', scheduleId)
      run('DELETE FROM ops_shift_schedules WHERE id = ?', scheduleId)
    })
    audit({ actorId: context.user.id, action: 'ops.shift.delete', targetId: scheduleId, ip: request.ip })
    return { ok: true }
  })

  app.post('/api/v1/ops/shifts/handover', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:shift')
    const payload = parse(shiftHandoverSchema, request.body)
    const id = newId('hov')
    run(
      'INSERT INTO ops_shift_handovers (id, schedule_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      payload.scheduleId,
      context.user.id,
      payload.body,
      nowIso(),
    )
    audit({ actorId: context.user.id, action: 'ops.shift.handover', targetId: payload.scheduleId, ip: request.ip })
    reply.status(201)
    return { handover: one('SELECT * FROM ops_shift_handovers WHERE id = ?', id) }
  })

  app.post('/api/v1/ops/shifts/swap', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:shift')
    const payload = parse(shiftSwapSchema, request.body)
    const schedule = one<{ id: string; user_id: string }>(
      'SELECT id, user_id FROM ops_shift_schedules WHERE id = ?',
      payload.scheduleId,
    )
    if (!schedule) throw notFound('Shift')
    if (schedule.user_id !== context.user.id) {
      throw new AppError(403, 'not_your_shift', 'You can only request a swap for your own shift')
    }
    const id = newId('swp')
    run(
      `INSERT INTO ops_shift_swap_requests (id, schedule_id, from_user_id, to_user_id, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      id,
      payload.scheduleId,
      context.user.id,
      payload.toUserId,
      payload.reason,
      nowIso(),
    )
    audit({ actorId: context.user.id, action: 'ops.shift.swap.request', targetId: id, ip: request.ip })
    reply.status(201)
    return { swap: one('SELECT * FROM ops_shift_swap_requests WHERE id = ?', id) }
  })

  app.post('/api/v1/ops/shifts/swap/:swapId/review', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'ops:shift')
    const { swapId } = request.params as { swapId: string }
    const payload = parse(shiftSwapReviewSchema, request.body)
    const swap = one<{ id: string; schedule_id: string; to_user_id: string; status: string }>(
      'SELECT id, schedule_id, to_user_id, status FROM ops_shift_swap_requests WHERE id = ?',
      swapId,
    )
    if (!swap) throw notFound('Swap request')
    if (swap.status !== 'pending') throw new AppError(409, 'already_reviewed', 'Already reviewed')
    if (payload.decision === 'approve') {
      run('UPDATE ops_shift_schedules SET user_id = ? WHERE id = ?', swap.to_user_id, swap.schedule_id)
    }
    run(
      'UPDATE ops_shift_swap_requests SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?',
      payload.decision === 'approve' ? 'approved' : 'rejected',
      context.user.id,
      nowIso(),
      swapId,
    )
    audit({ actorId: context.user.id, action: `ops.shift.swap.${payload.decision}`, targetId: swapId, ip: request.ip })
    return { ok: true }
  })

  /* ---------------------------------------------------------------------- */
  /* Public status page feed (no auth)                                      */
  /* ---------------------------------------------------------------------- */

  app.get('/api/v1/status', async () => {
    const active = all<Record<string, unknown>>(
      "SELECT id, title, severity, status, started_at, resolved_at FROM ops_incidents WHERE status <> 'resolved' ORDER BY started_at DESC",
    )
    const maintenance = all<Record<string, unknown>>(
      "SELECT id, title, starts_at, ends_at, description FROM ops_timelines WHERE visibility = 'public' AND kind = 'maintenance' AND starts_at >= ? ORDER BY starts_at LIMIT 10",
      new Date(Date.now() - 86_400_000).toISOString(),
    )
    const history = all<Record<string, unknown>>(
      "SELECT id, title, severity, started_at, resolved_at FROM ops_incidents WHERE status = 'resolved' ORDER BY started_at DESC LIMIT 20",
    )
    const incidents30d =
      one<{ total: number }>(
        'SELECT COUNT(*) AS total FROM ops_incidents WHERE started_at >= ?',
        new Date(Date.now() - 30 * 86_400_000).toISOString(),
      )?.total ?? 0
    const components = [
      { name: 'Gungnir Edge', status: active.some((i) => i.severity === 'critical') ? 'degraded' : 'operational' },
      { name: 'Control Plane API', status: 'operational' },
      { name: 'Build Pipeline', status: 'operational' },
      { name: 'Managed Databases', status: 'operational' },
      { name: 'Panel & Portal', status: 'operational' },
    ]
    return {
      region: env.MALEO_REGION,
      updatedAt: nowIso(),
      components,
      incidents: active,
      maintenance,
      history,
      incidents30d,
    }
  })
}
