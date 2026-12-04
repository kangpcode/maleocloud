import { run } from '../db/index.ts'
import { newId } from './ids.ts'
import { logger } from '../logger.ts'

export interface AuditInput {
  actorId?: string | null
  actorEmail?: string | null
  actorRole?: string | null
  action: string
  targetType?: string
  targetId?: string | null
  meta?: Record<string, unknown>
  ip?: string | null
}

export function audit(input: AuditInput): void {
  try {
    run(
      `INSERT INTO identity_audit_logs
        (id, actor_id, actor_email, actor_role, action, target_type, target_id, meta, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId('aud'),
      input.actorId ?? null,
      input.actorEmail ?? null,
      input.actorRole ?? null,
      input.action,
      input.targetType ?? null,
      input.targetId ?? null,
      input.meta ? JSON.stringify(input.meta) : null,
      input.ip ?? null,
      new Date().toISOString(),
    )
  } catch (error) {
    logger.error('audit write failed', { action: input.action, error: String(error) })
  }
}
