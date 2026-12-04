import { all, nowIso, one, run } from '../db/index.ts'
import { on } from '../lib/events.ts'
import { newId } from '../lib/ids.ts'
import { logger } from '../logger.ts'

interface InvoicePaidPayload {
  invoiceId?: string
  orgId?: string
  planCode?: string
  provider?: string
}

function applyPlan(orgId: string, planCode: string, source: string): void {
  const now = new Date()
  const periodEnd = new Date(now.getTime() + 30 * 86_400_000).toISOString()
  const org = one<{ id: string; name: string; plan_code: string; owner_id: string }>(
    'SELECT id, name, plan_code, owner_id FROM identity_orgs WHERE id = ?',
    orgId,
  )
  if (!org) return

  run('UPDATE identity_orgs SET plan_code = ? WHERE id = ?', planCode, orgId)
  const existing = one<{ id: string }>(
    'SELECT id FROM billing_subscriptions WHERE org_id = ? ORDER BY created_at DESC LIMIT 1',
    orgId,
  )
  if (existing) {
    run(
      "UPDATE billing_subscriptions SET plan_code = ?, status = 'active', period_start = ?, period_end = ?, updated_at = ? WHERE id = ?",
      planCode,
      now.toISOString(),
      periodEnd,
      nowIso(),
      existing.id,
    )
  } else {
    run(
      `INSERT INTO billing_subscriptions (id, org_id, plan_code, status, period_start, period_end, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`,
      newId('sub'),
      orgId,
      planCode,
      now.toISOString(),
      periodEnd,
      nowIso(),
      nowIso(),
    )
  }

  run(
    'INSERT INTO identity_notifications (id, user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('ntf'),
    org.owner_id,
    'billing.plan.active',
    `Plan ${planCode} is active`,
    `Provisioning applied by ${source}. Quota is enforced by maleod on the next reconcile.`,
    '/app/billing',
    nowIso(),
  )

  logger.info('plan applied', { orgId, planCode, source, previous: org.plan_code })
}

export function registerBillingEvents(): void {
  on('billing.invoice.paid', (payload) => {
    const data = payload as InvoicePaidPayload
    if (!data.orgId || !data.planCode) return
    applyPlan(data.orgId, data.planCode, data.provider === 'manual' ? 'manual verification' : 'Duitku callback')
  })

  on('billing.proof.uploaded', () => {
    const officers = all<{ id: string }>(
      "SELECT id FROM identity_users WHERE is_staff = 1 AND staff_role IN ('support_billing', 'superadmin')",
    )
    for (const officer of officers) {
      run(
        'INSERT INTO identity_notifications (id, user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        newId('ntf'),
        officer.id,
        'billing.proof.queued',
        'A manual transfer proof is waiting for verification',
        'Open Finance → manual verification queue.',
        '/app/ops/finance',
        nowIso(),
      )
    }
  })
}
