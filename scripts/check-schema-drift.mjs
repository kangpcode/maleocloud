#!/usr/bin/env node
/**
 * Schema drift check.
 *
 * The control plane runs on SQLite (`apps/core-api/src/db/migrations/*.sql`) while
 * production ships `infra/postgres/001_schema.sql`. They describe the same model,
 * so a column added to one and forgotten in the other is a real bug — except where
 * a difference is deliberate and listed below with its reason.
 *
 * SQLite table names are the PostgreSQL `schema.table` flattened with the same
 * prefix the running system uses: `operations.tasks` → `ops_tasks`,
 * `system.events` → `system_events`.
 *
 * Usage:
 *   node scripts/check-schema-drift.mjs
 *   node scripts/check-schema-drift.mjs --postgres path/to/schema.sql
 *   node scripts/check-schema-drift.mjs --verbose
 *
 * Exit codes: 0 in sync, 1 drift, 2 unreadable/empty input.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Deliberate differences. Keep this list short and explain each entry: a drift
 * check that hides unexplained gaps is worse than no check.
 */
const ALLOWED = [
  {
    table: 'billing_payment_transactions',
    // `columns: '*'` allows the whole table; an array allows individual columns.
    columns: '*',
    reason: 'Settlement ledger for provider payouts. The control plane records each transaction on billing_invoices until the ledger writer ships, so the runtime has no SQLite counterpart yet.',
  },
]

const SCHEMA_PREFIX = {
  identity: 'identity',
  hosting: 'hosting',
  billing: 'billing',
  operations: 'ops',
  system: 'system',
}

/* -------------------------------------------------------------------------- */
/* Arguments                                                                  */
/* -------------------------------------------------------------------------- */

function parseArgs(argv) {
  const options = {
    migrations: join(repoRoot, 'apps/core-api/src/db/migrations'),
    postgres: join(repoRoot, 'infra/postgres/001_schema.sql'),
    verbose: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--verbose') options.verbose = true
    else if (arg === '--migrations') options.migrations = resolve(argv[++index] ?? '')
    else if (arg === '--postgres') options.postgres = resolve(argv[++index] ?? '')
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/check-schema-drift.mjs [--migrations dir] [--postgres file] [--verbose]')
      process.exit(0)
    } else {
      console.error(`Unknown argument: ${arg}`)
      process.exit(2)
    }
  }
  return options
}

/* -------------------------------------------------------------------------- */
/* SQL normalisation                                                          */
/* -------------------------------------------------------------------------- */

/** Removes comments and string literals so parentheses and commas can be trusted. */
function stripSql(input) {
  let out = ''
  let index = 0
  while (index < input.length) {
    const char = input[index]
    const next = input[index + 1]

    if (char === '-' && next === '-') {
      while (index < input.length && input[index] !== '\n') index += 1
      continue
    }
    if (char === '/' && next === '*') {
      const end = input.indexOf('*/', index + 2)
      index = end === -1 ? input.length : end + 2
      continue
    }
    if (char === "'") {
      index += 1
      while (index < input.length) {
        if (input[index] === "'" && input[index + 1] === "'") {
          index += 2
          continue
        }
        if (input[index] === "'") {
          index += 1
          break
        }
        index += 1
      }
      out += "''"
      continue
    }
    if (char === '"') {
      const end = input.indexOf('"', index + 1)
      out += end === -1 ? input.slice(index + 1) : input.slice(index + 1, end)
      index = end === -1 ? input.length : end + 1
      continue
    }
    out += char
    index += 1
  }
  return out
}

function splitStatements(sql) {
  return sql
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

function splitTopLevel(body) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of body) {
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) parts.push(current)
  return parts
}

const TABLE_CONSTRAINT = /^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT|KEY|INDEX|EXCLUDE|LIKE)\b/i

function columnName(fragment) {
  const trimmed = fragment.trim()
  if (!trimmed || TABLE_CONSTRAINT.test(trimmed)) return null
  const match = /^([A-Za-z_][A-Za-z0-9_$]*)/.exec(trimmed)
  return match ? match[1] : null
}

function sqliteTableName(table) {
  if (!table.includes('.')) return table.toLowerCase()
  const [schema, name] = table.split('.')
  const prefix = SCHEMA_PREFIX[schema] ?? schema
  return `${prefix}_${name}`.toLowerCase()
}

/* -------------------------------------------------------------------------- */
/* Parsing                                                                    */
/* -------------------------------------------------------------------------- */

function parseSchema(sql, origin) {
  const tables = new Map()
  const statements = splitStatements(stripSql(sql))

  const ensure = (name) => {
    const key = sqliteTableName(name)
    if (!tables.has(key)) tables.set(key, { columns: new Set(), origin })
    return tables.get(key)
  }

  for (const statement of statements) {
    const create = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][\w.]*)\s*\(([\s\S]*)\)$/i.exec(
      statement,
    )
    if (create) {
      const table = ensure(create[1])
      for (const fragment of splitTopLevel(create[2])) {
        const column = columnName(fragment)
        if (column) table.columns.add(column.toLowerCase())
      }
      continue
    }

    const alter = /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([A-Za-z_][\w.]*)\s+ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_$]*)/i.exec(
      statement,
    )
    if (alter) ensure(alter[1]).columns.add(alter[2].toLowerCase())
  }
  return tables
}

function readMigrations(directory) {
  const files = readdirSync(directory)
    .filter((file) => file.endsWith('.sql'))
    .sort()
  if (!files.length) throw new Error(`no .sql migrations in ${directory}`)

  const merged = files.map((file) => readFileSync(join(directory, file), 'utf8')).join('\n;\n')
  return { tables: parseSchema(merged, files.join(', ')), files }
}

function allowedReason(table, column) {
  const entry = ALLOWED.find(
    (candidate) =>
      candidate.table === table &&
      (candidate.columns === '*' || (Array.isArray(candidate.columns) && candidate.columns.includes(column))),
  )
  return entry?.reason ?? null
}

/* -------------------------------------------------------------------------- */
/* Comparison                                                                 */
/* -------------------------------------------------------------------------- */

function compare(sqlite, postgres) {
  const findings = []
  const tables = [...new Set([...sqlite.tables.keys(), ...postgres.tables.keys()])].sort()

  for (const table of tables) {
    const local = sqlite.tables.get(table)
    const remote = postgres.tables.get(table)

    if (!local) {
      findings.push({
        kind: 'table',
        table,
        side: 'postgres',
        detail: 'table exists only in the PostgreSQL DDL',
        allowed: allowedReason(table, null),
      })
      continue
    }
    if (!remote) {
      findings.push({
        kind: 'table',
        table,
        side: 'sqlite',
        detail: 'table exists only in the SQLite migrations',
        allowed: allowedReason(table, null),
      })
      continue
    }

    for (const column of [...local.columns].sort()) {
      if (remote.columns.has(column)) continue
      const reason = allowedReason(table, column)
      findings.push({
        kind: 'column',
        table,
        column,
        side: 'sqlite',
        detail: 'column exists only in the SQLite migrations',
        allowed: reason,
      })
    }
    for (const column of [...remote.columns].sort()) {
      if (local.columns.has(column)) continue
      const reason = allowedReason(table, column)
      findings.push({
        kind: 'column',
        table,
        column,
        side: 'postgres',
        detail: 'column exists only in the PostgreSQL DDL',
        allowed: reason,
      })
    }
  }
  return findings
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

function main() {
  const options = parseArgs(process.argv.slice(2))

  let sqlite
  try {
    sqlite = readMigrations(options.migrations)
  } catch (error) {
    console.error(`Cannot read SQLite migrations: ${error.message}`)
    process.exit(2)
  }

  let postgresSql
  try {
    postgresSql = readFileSync(options.postgres, 'utf8')
  } catch (error) {
    console.error(`Cannot read PostgreSQL DDL: ${error.message}`)
    process.exit(2)
  }
  const postgres = { tables: parseSchema(postgresSql, options.postgres) }

  if (!sqlite.tables.size || !postgres.tables.size) {
    console.error('One side produced no tables — the parser or the input is wrong.')
    process.exit(2)
  }

  const findings = compare(sqlite, postgres)
  const drift = findings.filter((finding) => !finding.allowed)
  const allowed = findings.filter((finding) => finding.allowed)

  console.log(
    `Schema drift check — ${sqlite.tables.size} SQLite tables (${sqlite.files.length} migrations) vs ${postgres.tables.size} PostgreSQL tables`,
  )
  console.log(`Source: ${options.migrations}\n        ${options.postgres}`)

  if (allowed.length) {
    console.log(`\nAllowed differences (${allowed.length}):`)
    for (const finding of allowed) {
      const label = finding.kind === 'table' ? finding.table : `${finding.table}.${finding.column}`
      console.log(`  - ${label} [${finding.side}] ${finding.detail}`)
      console.log(`    reason: ${finding.allowed}`)
    }
  }

  if (!drift.length) {
    console.log('\nNo drift: every table and column is described on both sides.')
    process.exit(0)
  }

  console.log(`\nDrift found (${drift.length}):`)
  for (const finding of drift) {
    const label = finding.kind === 'table' ? finding.table : `${finding.table}.${finding.column}`
    console.log(`  - ${label} [${finding.side}] ${finding.detail}`)
  }

  if (options.verbose) {
    console.log('\nFull table inventory:')
    for (const table of [...sqlite.tables.keys()].sort()) {
      const local = sqlite.tables.get(table)
      const remote = postgres.tables.get(table)
      console.log(`  ${table}: sqlite=${local.columns.size} columns, postgres=${remote ? remote.columns.size : 'missing'}`)
    }
  }

  console.log('\nAdd the column/table to both sides, or record an intentional difference in ALLOWED.')
  process.exit(1)
}

main()
