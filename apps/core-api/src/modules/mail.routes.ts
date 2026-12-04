import type { FastifyInstance } from 'fastify'
import { generateKeyPairSync } from 'node:crypto'
import { z } from 'zod'
import { emailSchema } from '@maleo/shared-types'
import { all, nowIso, one, run } from '../db/index.ts'
import { authenticate, assertCsrf, requirePermission } from '../auth/context.ts'
import { conflict, notFound, parse } from '../lib/errors.ts'
import { newId } from '../lib/ids.ts'
import { encryptSecret, hashPassword } from '../lib/crypto.ts'
import { audit } from '../lib/audit.ts'
import { projectForOrg } from './projects.routes.ts'

/**
 * Mail hosting configuration.
 *
 * What this module really owns: domains, DKIM key material, mailboxes with
 * Argon2id password hashes, forwarders, and the SPF/DKIM/DMARC records written
 * into the matching DNS zone. What it does not pretend to own: message
 * delivery. That needs an MTA (Postfix/Dovecot) beside maleod on a runtime
 * node, and the API reports `transport.mta = false` until one is attached.
 */

const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(4)
  .max(253)
  .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/, 'Invalid mail domain')

const mailboxSchema = z.object({
  localPart: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/, 'Use lowercase letters, digits, dots, dashes or underscores'),
  password: z.string().min(10, 'Use at least 10 characters').max(200),
  quotaMb: z.number().int().min(128).max(51_200).default(1024),
})

const forwarderSchema = z.object({
  source: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(64)
    .regex(/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/, 'Use a local part, not a full address'),
  destination: emailSchema,
})

function transportState(): { mta: boolean; note: string } {
  return {
    mta: false,
    note: 'Mailbox delivery requires an MTA (Postfix/Dovecot) next to maleod on a runtime node. Configuration, DKIM keys and DNS records are real; no message is relayed from this host yet.',
  }
}

function spkiBase64(publicKeyPem: string): string {
  return publicKeyPem
    .replace(/-----BEGIN PUBLIC KEY-----/, '')
    .replace(/-----END PUBLIC KEY-----/, '')
    .replace(/\s+/g, '')
}

function recordsFor(domain: string, dkimPublic: string, selector: string): { type: string; name: string; value: string; priority?: number }[] {
  return [
    { type: 'MX', name: '@', value: 'mx.maleocloud.id', priority: 10 },
    { type: 'TXT', name: '@', value: 'v=spf1 a mx include:_spf.maleocloud.id ~all' },
    { type: 'TXT', name: `${selector}._domainkey`, value: `v=DKIM1; k=rsa; p=${spkiBase64(dkimPublic)}` },
    { type: 'TXT', name: '_dmarc', value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}; adkim=r; aspf=r` },
  ]
}

/** Writes any missing SPF/DKIM/DMARC/MX records into the matching DNS zone. */
function syncDns(orgId: string, domain: string, dkimPublic: string, selector: string): { zoneFound: boolean; written: string[] } {
  const zone = one<{ id: string }>(
    `SELECT z.id FROM hosting_dns_zones z
       JOIN hosting_projects p ON p.id = z.project_id
      WHERE z.domain = ? AND p.org_id = ?`,
    domain,
    orgId,
  )
  if (!zone) return { zoneFound: false, written: [] }

  const written: string[] = []
  const now = nowIso()
  for (const record of recordsFor(domain, dkimPublic, selector)) {
    const existing = one<{ id: string }>(
      'SELECT id FROM hosting_dns_records WHERE zone_id = ? AND type = ? AND name = ?',
      zone.id,
      record.type,
      record.name,
    )
    if (existing) continue
    run(
      `INSERT INTO hosting_dns_records (id, zone_id, type, name, value, ttl, priority, created_at)
       VALUES (?, ?, ?, ?, ?, 3600, ?, ?)`,
      newId('rec'),
      zone.id,
      record.type,
      record.name,
      record.value,
      record.priority ?? null,
      now,
    )
    written.push(`${record.name} ${record.type}`)
  }
  return { zoneFound: true, written }
}

export function registerMailRoutes(app: FastifyInstance): void {
  app.get('/api/v1/mail', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'domain:read')
    const orgId = context.viewer.organizationId
    if (!orgId) return { domains: [], mailboxes: [], forwarders: [], transport: transportState() }

    const domains = all<{
      id: string
      project_id: string
      project_name: string
      domain: string
      dkim_selector: string
      dkim_public: string
      status: string
      created_at: string
    }>(
      `SELECT m.id, m.project_id, p.name AS project_name, m.domain, m.dkim_selector, m.dkim_public, m.status, m.created_at
         FROM hosting_mail_domains m
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE p.org_id = ?
        ORDER BY m.domain`,
      orgId,
    )

    const mailboxes = domains.length
      ? all<{ id: string; mail_domain_id: string; local_part: string; quota_mb: number; status: string; created_at: string }>(
          `SELECT b.id, b.mail_domain_id, b.local_part, b.quota_mb, b.status, b.created_at
             FROM hosting_mailboxes b
             JOIN hosting_mail_domains m ON m.id = b.mail_domain_id
             JOIN hosting_projects p ON p.id = m.project_id
            WHERE p.org_id = ?
            ORDER BY b.local_part`,
          orgId,
        )
      : []

    const forwarders = domains.length
      ? all<{ id: string; mail_domain_id: string; source: string; destination: string; created_at: string }>(
          `SELECT f.id, f.mail_domain_id, f.source, f.destination, f.created_at
             FROM hosting_mail_forwarders f
             JOIN hosting_mail_domains m ON m.id = f.mail_domain_id
             JOIN hosting_projects p ON p.id = m.project_id
            WHERE p.org_id = ?
            ORDER BY f.source`,
          orgId,
        )
      : []

    const projects = all<{ id: string; name: string }>(
      'SELECT id, name FROM hosting_projects WHERE org_id = ? ORDER BY name',
      orgId,
    )

    return {
      domains: domains.map((domain) => ({
        ...domain,
        dkimPublic: spkiBase64(domain.dkim_public).slice(0, 48) + '…',
        mailboxCount: mailboxes.filter((box) => box.mail_domain_id === domain.id).length,
        dns: recordsFor(domain.domain, domain.dkim_public, domain.dkim_selector).map((record) => ({
          ...record,
          value: record.type === 'TXT' && record.name.endsWith('_domainkey') ? record.value.slice(0, 60) + '…' : record.value,
        })),
        zoneFound: Boolean(
          one(
            `SELECT 1 FROM hosting_dns_zones z JOIN hosting_projects p ON p.id = z.project_id
              WHERE z.domain = ? AND p.org_id = ?`,
            domain.domain,
            orgId,
          ),
        ),
      })),
      mailboxes,
      forwarders,
      projects,
      transport: transportState(),
    }
  })

  app.post('/api/v1/projects/:projectId/mail/domains', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { projectId } = request.params as { projectId: string }
    const orgId = context.viewer.organizationId
    if (!orgId) throw notFound('Project')
    projectForOrg(projectId, orgId)

    const payload = parse(z.object({ domain: domainSchema }), request.body)
    if (one('SELECT 1 FROM hosting_mail_domains WHERE domain = ?', payload.domain)) {
      throw conflict('That mail domain already exists')
    }

    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    const selector = 'maleo'
    const id = newId('mail')
    run(
      `INSERT INTO hosting_mail_domains (id, project_id, domain, dkim_selector, dkim_public, dkim_private_enc, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending_dns', ?)`,
      id,
      projectId,
      payload.domain,
      selector,
      publicKey,
      encryptSecret(privateKey),
      nowIso(),
    )

    const dns = syncDns(orgId, payload.domain, publicKey, selector)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'mail.domain.create',
      targetType: 'project',
      targetId: projectId,
      meta: { domain: payload.domain, selector, dnsWritten: dns.written.length },
      ip: request.ip,
    })

    reply.status(201)
    return {
      domain: one(
        'SELECT id, project_id, domain, dkim_selector, status, created_at FROM hosting_mail_domains WHERE id = ?',
        id,
      ),
      dns,
      transport: transportState(),
    }
  })

  app.post('/api/v1/mail/domains/:domainId/mailboxes', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { domainId } = request.params as { domainId: string }
    const orgId = context.viewer.organizationId
    const domain = one<{ id: string; domain: string }>(
      `SELECT m.id, m.domain FROM hosting_mail_domains m
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE m.id = ? AND p.org_id = ?`,
      domainId,
      orgId,
    )
    if (!domain) throw notFound('Mail domain')

    const payload = parse(mailboxSchema, request.body)
    if (one('SELECT 1 FROM hosting_mailboxes WHERE mail_domain_id = ? AND local_part = ?', domainId, payload.localPart)) {
      throw conflict('That mailbox already exists')
    }

    const id = newId('mbx')
    run(
      `INSERT INTO hosting_mailboxes (id, mail_domain_id, local_part, password_enc, quota_mb, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending_mta', ?)`,
      id,
      domainId,
      payload.localPart,
      await hashPassword(payload.password),
      payload.quotaMb,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'mail.mailbox.create',
      targetType: 'mail_domain',
      targetId: domainId,
      meta: { address: `${payload.localPart}@${domain.domain}`, quotaMb: payload.quotaMb },
      ip: request.ip,
    })

    reply.status(201)
    return {
      mailbox: one(
        'SELECT id, mail_domain_id, local_part, quota_mb, status, created_at FROM hosting_mailboxes WHERE id = ?',
        id,
      ),
      address: `${payload.localPart}@${domain.domain}`,
      transport: transportState(),
    }
  })

  app.delete('/api/v1/mail/mailboxes/:mailboxId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { mailboxId } = request.params as { mailboxId: string }
    const orgId = context.viewer.organizationId
    const row = one<{ id: string; local_part: string; domain: string }>(
      `SELECT b.id, b.local_part, m.domain FROM hosting_mailboxes b
         JOIN hosting_mail_domains m ON m.id = b.mail_domain_id
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE b.id = ? AND p.org_id = ?`,
      mailboxId,
      orgId,
    )
    if (!row) throw notFound('Mailbox')
    run('DELETE FROM hosting_mailboxes WHERE id = ?', mailboxId)
    audit({ actorId: context.user.id, action: 'mail.mailbox.delete', targetId: mailboxId, meta: { address: `${row.local_part}@${row.domain}` }, ip: request.ip })
    return { ok: true }
  })

  app.post('/api/v1/mail/domains/:domainId/forwarders', async (request, reply) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { domainId } = request.params as { domainId: string }
    const orgId = context.viewer.organizationId
    const domain = one<{ id: string; domain: string }>(
      `SELECT m.id, m.domain FROM hosting_mail_domains m
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE m.id = ? AND p.org_id = ?`,
      domainId,
      orgId,
    )
    if (!domain) throw notFound('Mail domain')

    const payload = parse(forwarderSchema, request.body)
    if (one('SELECT 1 FROM hosting_mail_forwarders WHERE mail_domain_id = ? AND source = ?', domainId, payload.source)) {
      throw conflict('A forwarder for that local part already exists')
    }

    const id = newId('fwd')
    run(
      `INSERT INTO hosting_mail_forwarders (id, mail_domain_id, source, destination, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      id,
      domainId,
      payload.source,
      payload.destination,
      nowIso(),
    )
    audit({
      actorId: context.user.id,
      action: 'mail.forwarder.create',
      targetType: 'mail_domain',
      targetId: domainId,
      meta: { from: `${payload.source}@${domain.domain}`, to: payload.destination },
      ip: request.ip,
    })
    reply.status(201)
    return { forwarder: one('SELECT * FROM hosting_mail_forwarders WHERE id = ?', id) }
  })

  app.delete('/api/v1/mail/forwarders/:forwarderId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { forwarderId } = request.params as { forwarderId: string }
    const orgId = context.viewer.organizationId
    const row = one<{ id: string }>(
      `SELECT f.id FROM hosting_mail_forwarders f
         JOIN hosting_mail_domains m ON m.id = f.mail_domain_id
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE f.id = ? AND p.org_id = ?`,
      forwarderId,
      orgId,
    )
    if (!row) throw notFound('Forwarder')
    run('DELETE FROM hosting_mail_forwarders WHERE id = ?', forwarderId)
    audit({ actorId: context.user.id, action: 'mail.forwarder.delete', targetId: forwarderId, ip: request.ip })
    return { ok: true }
  })

  app.delete('/api/v1/mail/domains/:domainId', async (request) => {
    const context = authenticate(request)
    assertCsrf(request, context)
    requirePermission(context, 'domain:write')
    const { domainId } = request.params as { domainId: string }
    const orgId = context.viewer.organizationId
    const row = one<{ id: string; domain: string }>(
      `SELECT m.id, m.domain FROM hosting_mail_domains m
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE m.id = ? AND p.org_id = ?`,
      domainId,
      orgId,
    )
    if (!row) throw notFound('Mail domain')

    const zone = one<{ id: string }>(
      `SELECT z.id FROM hosting_dns_zones z
         JOIN hosting_projects p ON p.id = z.project_id
        WHERE z.domain = ? AND p.org_id = ?`,
      row.domain,
      orgId,
    )
    if (zone) {
      // Remove only the mail records this module owns, never the whole zone.
      for (const record of recordsFor(row.domain, '', 'maleo')) {
        run(
          'DELETE FROM hosting_dns_records WHERE zone_id = ? AND type = ? AND name = ?',
          zone.id,
          record.type,
          record.name,
        )
      }
    }
    run('DELETE FROM hosting_mail_domains WHERE id = ?', domainId)
    audit({
      actorId: context.user.id,
      actorEmail: context.user.email,
      action: 'mail.domain.delete',
      targetType: 'mail_domain',
      targetId: domainId,
      meta: { domain: row.domain },
      ip: request.ip,
    })
    return { ok: true }
  })

  app.get('/api/v1/mail/domains/:domainId/dkim', async (request) => {
    const context = authenticate(request)
    requirePermission(context, 'domain:write')
    const { domainId } = request.params as { domainId: string }
    const orgId = context.viewer.organizationId
    const row = one<{ domain: string; dkim_selector: string; dkim_public: string }>(
      `SELECT m.domain, m.dkim_selector, m.dkim_public FROM hosting_mail_domains m
         JOIN hosting_projects p ON p.id = m.project_id
        WHERE m.id = ? AND p.org_id = ?`,
      domainId,
      orgId,
    )
    if (!row) throw notFound('Mail domain')
    return {
      selector: row.dkim_selector,
      recordName: `${row.dkim_selector}._domainkey.${row.domain}`,
      recordValue: `v=DKIM1; k=rsa; p=${spkiBase64(row.dkim_public)}`,
    }
  })

  app.get('/api/v1/mail/transport', async (request) => {
    authenticate(request)
    return transportState()
  })
}
