import { all, run, tx } from '../db/index.ts'
import { newId } from './ids.ts'
import { logger } from '../logger.ts'

export type EventHandler = (payload: Record<string, unknown>) => Promise<void> | void

const handlers = new Map<string, EventHandler[]>()

export function on(name: string, handler: EventHandler): void {
  const list = handlers.get(name) ?? []
  list.push(handler)
  handlers.set(name, list)
}

export interface NotificationInput {
  userId: string
  kind: string
  title: string
  body?: string
  link?: string
}

export interface EmitOptions {
  notification?: NotificationInput
}

/**
 * Domain events are persisted to `system_events` first (durable outbox), then
 * dispatched in-process. A Redis-backed transport can drain the same table
 * without changing any module.
 */
export function emit(name: string, payload: Record<string, unknown>, options: EmitOptions = {}): string {
  const id = newId('evt')
  tx(() => {
    run(
      'INSERT INTO system_events (id, name, payload, status, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      name,
      JSON.stringify(payload),
      'pending',
      new Date().toISOString(),
    )
    if (options.notification) {
      const { userId, kind, title, body, link } = options.notification
      run(
        'INSERT INTO identity_notifications (id, user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        newId('ntf'),
        userId,
        kind,
        title,
        body ?? null,
        link ?? null,
        new Date().toISOString(),
      )
    }
  })
  void dispatch(id, name, payload)
  return id
}

async function dispatch(id: string, name: string, payload: Record<string, unknown>): Promise<void> {
  const list = handlers.get(name) ?? []
  try {
    for (const handler of list) await handler(payload)
    run("UPDATE system_events SET status = 'dispatched', dispatched_at = ? WHERE id = ?", new Date().toISOString(), id)
  } catch (error) {
    run("UPDATE system_events SET status = 'failed', attempts = attempts + 1 WHERE id = ?", id)
    logger.error('event handler failed', {
      event: name,
      eventId: id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/** Replays events that were persisted but never dispatched (e.g. after a restart). */
export async function drainOutbox(): Promise<void> {
  const pending = all<{ id: string; name: string; payload: string }>(
    "SELECT id, name, payload FROM system_events WHERE status = 'pending' ORDER BY created_at LIMIT 100",
  )
  for (const event of pending) {
    await dispatch(event.id, event.name, JSON.parse(event.payload) as Record<string, unknown>)
  }
}
