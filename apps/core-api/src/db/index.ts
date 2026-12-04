import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { env } from '../env.ts'
import { logger } from '../logger.ts'

const here = dirname(fileURLToPath(import.meta.url))

const dbPath = resolve(process.cwd(), env.MALEO_DB_PATH)
mkdirSync(dirname(dbPath), { recursive: true })

export const db = new DatabaseSync(dbPath)
db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = ON;')
db.exec('PRAGMA busy_timeout = 5000;')

export function migrate(): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`)

  const dir = join(here, 'migrations')
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()

  const applied = new Set(
    all<{ name: string }>('SELECT name FROM schema_migrations').map((row) => row.name),
  )

  for (const file of files) {
    if (applied.has(file)) continue
    const sql = readFileSync(join(dir, file), 'utf8')
    tx(() => {
      db.exec(sql)
      run('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', file, new Date().toISOString())
    })
    logger.info('migration applied', { file })
  }
}

export function all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
  const statement = db.prepare(sql)
  return statement.all(...(params as never[])) as T[]
}

export function one<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
  const statement = db.prepare(sql)
  return statement.get(...(params as never[])) as T | undefined
}

export function run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
  const statement = db.prepare(sql)
  const result = statement.run(...(params as never[]))
  return {
    changes: Number(result.changes ?? 0),
    lastInsertRowid: Number(result.lastInsertRowid ?? 0),
  }
}

let depth = 0

export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn()
  depth += 1
  db.exec('BEGIN IMMEDIATE;')
  try {
    const result = fn()
    db.exec('COMMIT;')
    return result
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  } finally {
    depth -= 1
  }
}

export function json<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export const nowIso = (): string => new Date().toISOString()

export const dbFile = dbPath
