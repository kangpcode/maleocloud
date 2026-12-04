import type { FastifyInstance } from 'fastify'
import { createWriteStream, mkdirSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import {
  checkoutSchema,
  customQuoteSchema,
  manualProofSchema,
  manualReviewSchema,
} from '@maleo/shared-types'
import { all, json, nowIso, one, run, tx } from '../db/index.ts'
import { authenticate, assertCsrf, requireInternal, requirePermission } from '../auth/context.ts'
import { AppError, badRequest, notFound, parse, unavailable } from '../lib/errors.ts'
import { newId, invoiceNumber } from '../lib/ids.ts'
import { audit } from '../lib/audit.ts'
import { emit } from '../lib/events.ts'
import { randomDigits } from '../lib/crypto.ts'
import { createTransaction, duitkuStatus, verifyCallbackSignature } from '../lib/duitku.ts'
import { textPdf } from '../lib/pdf.ts'
import { env } from '../env.ts'
import { orgUsage, planForOrg } from './projects.routes.ts'

const PROOF_ROOT = resolve(process.cwd(), '.maleo/proofs')
mkdirSync(PROOF_ROOT, { recursive: true })

const ALLOWED_MIME = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['application/pdf', 'pdf'],
])

const PLAN_ORDER = `ORDER BY CASE code
  WHEN 'hobby' THEN 1 WHEN 'community' THEN 2 WHEN 'pro' THEN 3
  WHEN 'plus' THEN 4 WHEN 'enterprise' THEN 5 WHEN 'custom' THEN 6 ELSE 9 END`

export function registerBillingRoutes(app: FastifyInstance): void {
  app.get('/api/v1/billing/plans', async () => {
    const plans = all<Record<string, unknown>>(
      `SELECT code, name, price_idr, vcpu, ram_mb, disk_gb, bandwidth_gb, max_projects,
              max_domains, max_databases, build_priority, sla, badge, features
         FROM billing_plans WHERE is_public = 1 ${PLAN_ORDER}`,
    ).map((plan) => ({ ...plan, features: json<string[]>(plan.features as string, []) }))

    return {
      plans,
      banks: all<Record<string, unknown>>('SELECT * FROM billing_bank_accounts WHERE is_active = 1 ORDER BY bank'),
      duitku: duitkuStatus(),
      calculator: {
        base: 49000,
        perVcpu: 30000,
        perRamGb: 12000,
        perDiskGb: 800,
        per100GbBandwidth: 300,
        per10GbDatabase: 5000,
      },
    }
  })

  app.get('/api/v1/billing/overview', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'billing:read')
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Organization')

    const subscription = one<Record<string, unknown>>(
      'SELECT * FROM billing_subscriptions WHERE org_id = ? ORDER BY created_at DESC LIMIT 1',
      orgId,
    )
    const invoices = all<Record<string, unknown>>(
      `SELECT i.*, (SELECT COUNT(*) FROM billing_manual_proofs p WHERE p.invoice_id = i.id) AS proof_count
         FROM billing_invoices i WHERE i.org_id = ? ORDER BY i.created_at DESC LIMIT 50`,
      orgId,
    )
    const proofs = all<Record<string, unknown>>(
      `SELECT p.*, i.number AS invoice_number, i.amount_idr
         FROM billing_manual_proofs p JOIN billing_invoices i ON i.id = p.invoice_id
        WHERE i.org_id = ? ORDER BY p.created_at DESC LIMIT 20`,
      orgId,
    )

    return {
      subscription,
      plan: planForOrg(orgId),
      usage: orgUsage(orgId),
      invoices,
      proofs,
      banks: all<Record<string, unknown>>('SELECT * FROM billing_bank_accounts WHERE is_active = 1 ORDER BY bank'),
      duitku: duitkuStatus(),
    }
  })

  app.post('/api/v1/billing/quote', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    const payload = parse(customQuoteSchema, request.body)
    const monthly =
      49_000 +
      payload.vcpu * 30_000 +
      payload.ramGb * 12_000 +
      payload.diskGb * 800 +
      Math.ceil(payload.bandwidthGb / 100) * 300 +
      Math.ceil(payload.databaseGb / 10) * 5_000

    const id = newId('qte')
    run(
      `INSERT INTO billing_quotes (id, user_id, vcpu, ram_mb, disk_gb, bandwidth_gb, database_gb, monthly_idr, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      context.user.id,
      payload.vcpu,
      payload.ramGb * 1024,
      payload.diskGb,
      payload.bandwidthGb,
      payload.databaseGb,
      monthly,
      nowIso(),
    )
    return {
      quoteId: id,
      monthlyIdr: monthly,
      annualIdr: monthly * 12,
      breakdown: [
        { label: 'Platform base', amount: 49_000 },
        { label: `${payload.vcpu} vCPU`, amount: payload.vcpu * 30_000 },
        { label: `${payload.ramGb} GB RAM`, amount: payload.ramGb * 12_000 },
        { label: `${payload.diskGb} GB NVMe`, amount: payload.diskGb * 800 },
        { label: `${payload.bandwidthGb} GB bandwidth`, amount: Math.ceil(payload.bandwidthGb / 100) * 300 },
        { label: `${payload.databaseGb} GB database`, amount: Math.ceil(payload.databaseGb / 10) * 5_000 },
      ],
    }
  })

  app.post('/api/v1/billing/checkout', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'billing:manage')
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Organization')
    const payload = parse(checkoutSchema, request.body)

    const plan = one<Record<string, unknown>>('SELECT * FROM billing_plans WHERE code = ?', payload.planCode)
    if (!plan) throw notFound('Plan')
    const amount = Number(plan.price_idr)
    if (payload.method === 'manual' && amount <= 0) {
      throw badRequest('Free plans do not require a payment')
    }

    const invoiceId = newId('inv')
    const sequence = (one<{ total: number }>('SELECT COUNT(*) AS total FROM billing_invoices')?.total ?? 0) + 1
    const number = invoiceNumber(sequence)
    const expiresAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString()
    const uniqueCode = payload.method === 'manual' ? Number(randomDigits(3)) || 101 : 0
    const total = amount + uniqueCode

    if (payload.method === 'manual') {
      if (!payload.bankAccountId) throw badRequest('Choose a destination bank account')
      const bank = one('SELECT * FROM billing_bank_accounts WHERE id = ? AND is_active = 1', payload.bankAccountId)
      if (!bank) throw notFound('Bank account')
      run(
        `INSERT INTO billing_invoices
           (id, number, org_id, user_id, plan_code, amount_idr, unique_code, status, provider,
            bank_account_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'manual', ?, ?, ?)`,
        invoiceId,
        number,
        orgId,
        context.user.id,
        payload.planCode,
        amount,
        uniqueCode,
        payload.bankAccountId,
        expiresAt,
        nowIso(),
      )
      audit({
        actorId: context.user.id,
        actorEmail: context.user.email,
        action: 'billing.invoice.create',
        targetType: 'invoice',
        targetId: invoiceId,
        meta: { provider: 'manual', plan: payload.planCode, total },
        ip: request.ip,
      })
      reply.status(201)
      return {
        invoice: one('SELECT * FROM billing_invoices WHERE id = ?', invoiceId),
        instructions: {
          provider: 'manual',
          bank: bank,
          totalIdr: total,
          uniqueCode,
          expiresAt,
        },
      }
    }

    const transaction = await createTransaction({
      merchantOrderId: number,
      amount: total,
      paymentMethod: payload.paymentMethod ?? 'VC',
      productDetails: `MaleoCloud ${String(plan.name)} — 30 days`,
      email: context.user.email,
      name: context.user.name,
    })

    run(
      `INSERT INTO billing_invoices
         (id, number, org_id, user_id, plan_code, amount_idr, unique_code, status, provider,
          provider_reference, payment_method, payment_url, va_number, qr_string, expires_at, created_at, meta)
       VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', 'duitku', ?, ?, ?, ?, ?, ?, ?, ?)`,
      invoiceId,
      number,
      orgId,
      context.user.id,
      payload.planCode,
      amount,
      transaction.reference,
      payload.paymentMethod ?? 'VC',
      transaction.paymentUrl,
      transaction.vaNumber,
      transaction.qrString,
      expiresAt,
      nowIso(),
      JSON.stringify(transaction.raw),
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'billing.invoice.create',
      targetType: 'invoice',
      targetId: invoiceId,
      meta: { provider: 'duitku', reference: transaction.reference },
      ip: request.ip,
    })
    reply.status(201)
    return {
      invoice: one('SELECT * FROM billing_invoices WHERE id = ?', invoiceId),
      instructions: {
        provider: 'duitku',
        paymentUrl: transaction.paymentUrl,
        vaNumber: transaction.vaNumber,
        qrString: transaction.qrString,
        expiresAt,
      },
    }
  })

  app.post('/api/v1/billing/invoices/:invoiceId/cancel', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'billing:manage')
    const { invoiceId } = request.params as { invoiceId: string }
    const orgId = context.viewer.organizationId
    const invoice = one<{ id: string; status: string }>(
      'SELECT id, status FROM billing_invoices WHERE id = ? AND org_id = ?',
      invoiceId,
      orgId,
    )
    if (!invoice) throw notFound('Invoice')
    if (invoice.status !== 'pending') throw new AppError(409, 'not_pending', 'Only pending invoices can be cancelled')
    run("UPDATE billing_invoices SET status = 'cancelled' WHERE id = ?", invoiceId)
    audit({ actorId: context.user.id, action: 'billing.invoice.cancel', targetId: invoiceId, ip: request.ip })
    return { ok: true }
  })

  app.get('/api/v1/billing/invoices/:invoiceId/receipt', async (request, reply) => {
    const context = authenticate(request)
    requirePermission(context, 'billing:read')
    const { invoiceId } = request.params as { invoiceId: string }
    const orgId = context.viewer.organizationId
    const invoice = one<Record<string, unknown>>(
      'SELECT * FROM billing_invoices WHERE id = ? AND org_id = ?',
      invoiceId,
      orgId,
    )
    if (!invoice) throw notFound('Invoice')
    if (invoice.status !== 'paid') {
      throw new AppError(409, 'not_paid', 'A receipt is issued once the invoice is paid')
    }
    const org = one<{ name: string }>('SELECT name FROM identity_orgs WHERE id = ?', orgId)
    const amount = Number(invoice.amount_idr)
    const uniqueCode = Number(invoice.unique_code)
    const total = amount + uniqueCode

    const pdf = textPdf([
      { text: 'MALECLOUD', size: 22, bold: true, color: [0.043, 0.369, 0.843] },
      { text: 'MaleoCloud — Next-Generation Hosting Platform', size: 9, gap: 10 },
      { text: 'Kangpcode (Dhafa Nazula Permadi) · maleocloud.id', size: 9 },
      { text: 'KWITANSI PEMBAYARAN / PAYMENT RECEIPT', size: 13, bold: true, gap: 16 },
      { text: `Invoice        ${String(invoice.number)}`, size: 10.5 },
      { text: `Issued         ${String(invoice.paid_at ?? invoice.created_at)}`, size: 10.5 },
      { text: `Billed to      ${org?.name ?? 'Organization'}`, size: 10.5 },
      { text: `Plan           ${String(invoice.plan_code)}`, size: 10.5 },
      { text: `Provider       ${String(invoice.provider)}`, size: 10.5 },
      { text: `Reference      ${String(invoice.provider_reference ?? '-')}`, size: 10.5, gap: 12 },
      { text: `Plan amount    Rp ${amount.toLocaleString('id-ID')}`, size: 10.5 },
      { text: `Unique code    Rp ${uniqueCode.toLocaleString('id-ID')}`, size: 10.5 },
      { text: `TOTAL PAID     Rp ${total.toLocaleString('id-ID')}`, size: 12, bold: true, gap: 8 },
      { text: 'Status         LUNAS / PAID', size: 10.5 },
      { text: `Region         ${env.MALEO_REGION}`, size: 9, gap: 16 },
      { text: 'This receipt was generated by the MaleoCloud control plane.', size: 8.5 },
      { text: 'Served by Gungnir · X-Powered-By: MaleoCloud', size: 8.5 },
    ])

    reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', `inline; filename="${String(invoice.number)}.pdf"`)
    return reply.send(pdf)
  })

  /* ---------------------------------------------------------------------- */
  /* Manual transfer proofs                                                 */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/billing/invoices/:invoiceId/proof', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'billing:manage')
    const { invoiceId } = request.params as { invoiceId: string }
    const orgId = context.viewer.organizationId
    const invoice = one<{ id: string; status: string; provider: string }>(
      'SELECT id, status, provider FROM billing_invoices WHERE id = ? AND org_id = ?',
      invoiceId,
      orgId,
    )
    if (!invoice) throw notFound('Invoice')
    if (invoice.provider !== 'manual') throw badRequest('Proof upload applies to manual transfers only')
    if (invoice.status !== 'pending') throw new AppError(409, 'not_pending', 'This invoice is no longer pending')

    const file = await request.file({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } })
    if (!file) throw badRequest('Attach a JPG, PNG or PDF transfer proof')
    const ext = ALLOWED_MIME.get(file.mimetype)
    if (!ext) throw new AppError(422, 'unsupported_file', 'Only JPG, PNG or PDF proofs are accepted')

    const senderName = String((file.fields as Record<string, { value?: unknown }>)?.senderName?.value ?? '').slice(0, 80)
    const note = String((file.fields as Record<string, { value?: unknown }>)?.note?.value ?? '').slice(0, 240)
    if (senderName.trim().length < 2) throw badRequest('Include the sender name')

    const fileName = `${invoiceId}-${Date.now()}.${ext}`
    const target = join(PROOF_ROOT, fileName)
    await pipeline(file.file, createWriteStream(target))
    if (file.file.truncated) throw new AppError(413, 'file_too_large', 'Proof exceeds the 5 MB limit')

    const id = newId('prf')
    run(
      `INSERT INTO billing_manual_proofs
         (id, invoice_id, file_path, file_name, mime, size_bytes, sender_name, note, status, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      invoiceId,
      target,
      fileName,
      file.mimetype,
      readFileSync(target).byteLength,
      senderName,
      note || null,
      context.user.id,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'billing.proof.upload',
      targetType: 'invoice',
      targetId: invoiceId,
      meta: { proofId: id, mime: file.mimetype },
      ip: request.ip,
    })
    emit('billing.proof.uploaded', { invoiceId, proofId: id }, {
      notification: {
        userId: context.user.id,
        kind: 'billing.proof.uploaded',
        title: 'Transfer proof received',
        body: 'Our billing team reviews manual transfers within one business day.',
        link: '/app/billing',
      },
    })
    reply.status(201)
    return { proof: one('SELECT * FROM billing_manual_proofs WHERE id = ?', id) }
  })

  app.get('/api/v1/billing/queue', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'billing:verify')
    requireInternal(context)
    const proofs = all<Record<string, unknown>>(
      `SELECT p.*, i.number AS invoice_number, i.amount_idr, i.unique_code, i.plan_code,
              u.email AS user_email, u.name AS user_name, o.name AS org_name
         FROM billing_manual_proofs p
         JOIN billing_invoices i ON i.id = p.invoice_id
         JOIN identity_users u ON u.id = p.uploaded_by
         JOIN identity_orgs o ON o.id = i.org_id
        WHERE p.status = 'pending'
        ORDER BY p.created_at ASC`,
    )
    return { proofs }
  })

  app.post('/api/v1/billing/proofs/:proofId/review', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'billing:verify')
    requireInternal(context)
    const { proofId } = request.params as { proofId: string }
    const payload = parse(manualReviewSchema, request.body)

    const proof = one<{ id: string; invoice_id: string; status: string; uploaded_by: string }>(
      'SELECT id, invoice_id, status, uploaded_by FROM billing_manual_proofs WHERE id = ?',
      proofId,
    )
    if (!proof) throw notFound('Payment proof')
    if (proof.status !== 'pending') throw new AppError(409, 'already_reviewed', 'This proof was already reviewed')

    const invoice = one<{
      id: string
      org_id: string
      plan_code: string
      amount_idr: number
      unique_code: number
      status: string
      number: string
    }>('SELECT * FROM billing_invoices WHERE id = ?', proof.invoice_id)
    if (!invoice) throw notFound('Invoice')

    if (payload.decision === 'reject') {
      run(
        "UPDATE billing_manual_proofs SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?",
        payload.note ?? null,
        context.user.id,
        nowIso(),
        proofId,
      )
      audit({
        actorId: context.user.id,
        action: 'billing.proof.reject',
        targetType: 'invoice',
        targetId: invoice.id,
        meta: { reason: payload.note },
        ip: request.ip,
      })
      emit('billing.invoice.rejected', { invoiceId: invoice.id, reason: payload.note }, {
        notification: {
          userId: proof.uploaded_by,
          kind: 'billing.rejected',
          title: `Transfer proof rejected for ${invoice.number}`,
          body: payload.note ?? 'Upload a new proof from the billing page.',
          link: '/app/billing',
        },
      })
      return { ok: true, status: 'rejected' }
    }

    if (invoice.status === 'paid') {
      run("UPDATE billing_manual_proofs SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ?", context.user.id, nowIso(), proofId)
      return { ok: true, status: 'approved', alreadyPaid: true }
    }

    tx(() => {
      run("UPDATE billing_invoices SET status = 'paid', paid_at = ? WHERE id = ?", nowIso(), invoice.id)
      run(
        "UPDATE billing_manual_proofs SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ?",
        context.user.id,
        nowIso(),
        proofId,
      )
    })
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'billing.proof.approve',
      targetType: 'invoice',
      targetId: invoice.id,
      meta: { plan: invoice.plan_code, total: invoice.amount_idr + invoice.unique_code },
      ip: request.ip,
    })
    emit('billing.invoice.paid', {
      invoiceId: invoice.id,
      orgId: invoice.org_id,
      planCode: invoice.plan_code,
      provider: 'manual',
    })
    return { ok: true, status: 'approved' }
  })

  /* ---------------------------------------------------------------------- */
  /* Duitku webhook                                                        */
  /* ---------------------------------------------------------------------- */

  app.post('/api/v1/billing/webhooks/duitku', async (request) => {
    const payload = (request.body ?? {}) as Record<string, string>
    if (!duitkuStatus().enabled) {
      throw unavailable('Duitku is not configured on this deployment')
    }
    if (!verifyCallbackSignature(payload)) {
      audit({ action: 'billing.webhook.invalid_signature', targetType: 'invoice', targetId: payload.merchantOrderId ?? null, ip: request.ip })
      throw new AppError(401, 'invalid_signature', 'Callback signature verification failed')
    }

    const orderNumber = String(payload.merchantOrderId ?? '')
    const resultCode = String(payload.resultCode ?? '')
    const eventKey = `${orderNumber}:${resultCode}:${payload.reference ?? ''}`

    const existing = one('SELECT id FROM billing_webhook_events WHERE provider = ? AND event_key = ?', 'duitku', eventKey)
    if (existing) return { ok: true, idempotent: true }

    const invoice = one<{ id: string; org_id: string; plan_code: string; status: string; amount_idr: number; unique_code: number }>(
      'SELECT id, org_id, plan_code, status, amount_idr, unique_code FROM billing_invoices WHERE number = ?',
      orderNumber,
    )
    if (!invoice) throw notFound('Invoice')

    tx(() => {
      run(
        'INSERT INTO billing_webhook_events (id, provider, event_key, payload, processed_at) VALUES (?, ?, ?, ?, ?)',
        newId('whk'),
        'duitku',
        eventKey,
        JSON.stringify(payload),
        nowIso(),
      )
      if (resultCode === '00' && invoice.status !== 'paid') {
        run("UPDATE billing_invoices SET status = 'paid', paid_at = ? WHERE id = ?", nowIso(), invoice.id)
      }
    })

    if (resultCode === '00' && invoice.status !== 'paid') {
      emit('billing.invoice.paid', {
        invoiceId: invoice.id,
        orgId: invoice.org_id,
        planCode: invoice.plan_code,
        provider: 'duitku',
        reference: payload.reference ?? null,
      })
    }

    audit({
      action: 'billing.webhook.duitku',
      targetType: 'invoice',
      targetId: invoice.id,
      meta: { resultCode, reference: payload.reference ?? null },
      ip: request.ip,
    })
    return { ok: true }
  })

  app.get('/api/v1/billing/invoices', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:finance')
    const rows = all<Record<string, unknown>>(
      `SELECT i.id, i.number, i.status, i.amount_idr, i.unique_code, i.created_at,
              s.plan_code, o.name AS org_name, u.email AS user_email
         FROM billing_invoices i
         JOIN billing_subscriptions s ON s.id = i.subscription_id
         JOIN identity_orgs o ON o.id = s.org_id
         JOIN identity_users u ON u.id = o.owner_id
        ORDER BY i.created_at DESC
        LIMIT 100`,
    )
    return { invoices: rows }
  })

  app.get('/api/v1/billing/revenue', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'ops:finance')
    requireInternal(context)
    const paid = all<{ plan_code: string; total: number; month: string }>(
      `SELECT plan_code, SUM(amount_idr + unique_code) AS total, substr(paid_at, 1, 7) AS month
         FROM billing_invoices WHERE status = 'paid' AND paid_at IS NOT NULL
        GROUP BY month, plan_code ORDER BY month`,
    )
    const totals = one<{ mrr: number; count: number }>(
      "SELECT COALESCE(SUM(amount_idr + unique_code), 0) AS mrr, COUNT(*) AS count FROM billing_invoices WHERE status = 'paid'",
    )
    const pendingManual =
      one<{ total: number }>("SELECT COUNT(*) AS total FROM billing_manual_proofs WHERE status = 'pending'")?.total ?? 0
    return {
      totals: totals ?? { mrr: 0, count: 0 },
      byPlanMonth: paid,
      pendingManual,
    }
  })
}
