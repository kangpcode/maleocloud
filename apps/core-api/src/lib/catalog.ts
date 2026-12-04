import { env } from '../env.ts'
import { logger } from '../logger.ts'

export interface CatalogFamily {
  language: string
  label: string
  versions: string[]
  defaultStartCommand: string | null
  defaultPort: number | null
  note: string
  source: string
}

export interface CatalogResult {
  source: string
  families: CatalogFamily[]
  count: number
  error?: string
}

let cache: { at: number; result: CatalogResult } | null = null
const TTL_MS = 5 * 60_000

function normalizeItems(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[]
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    for (const key of ['data', 'catalog', 'items', 'runtimes', 'modules']) {
      if (Array.isArray(obj[key])) return obj[key] as Record<string, unknown>[]
    }
  }
  return []
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

async function fetchFrom(url: string): Promise<Record<string, unknown>[]> {
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'maleocloud-catalog/1.0' }
  if (env.MALEO_CATALOG_KEY) {
    headers['x-api-key'] = env.MALEO_CATALOG_KEY
    headers.authorization = `Bearer ${env.MALEO_CATALOG_KEY}`
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const json = (await response.json()) as unknown
  return normalizeItems(json)
}

/** Fetch the upstream software/runtime version catalog (PhoeniXServ). */
export async function fetchCatalog(force = false): Promise<CatalogResult> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.result
  const base = env.MALEO_CATALOG_URL.replace(/\/+$/, '')
  const endpoints = [
    `${base}/api/v1/catalog`,
    `${base}/api/v1/runtimes`,
    `${base}/api/catalog`,
    `${base}/catalog`,
    `${base}/api/v1/modules`,
  ]
  for (const url of endpoints) {
    try {
      const items = await fetchFrom(url)
      if (!items.length) continue
      const families: CatalogFamily[] = items
        .map((item): CatalogFamily | null => {
          const language = String(item.language ?? item.slug ?? item.name ?? item.id ?? '').toLowerCase()
          if (!language) return null
          const versions = toStringArray(item.versions ?? item.version)
          const startCommand = (item.defaultStartCommand as string | undefined) ?? (item.start_command as string | undefined) ?? null
          const port = Number(item.defaultPort ?? item.port ?? 0) || null
          return {
            language,
            label: String(item.label ?? item.name ?? language),
            versions: versions.length ? versions : ['latest'],
            defaultStartCommand: startCommand,
            defaultPort: port,
            note: String(item.note ?? item.description ?? 'upstream catalog'),
            source: url,
          }
        })
        .filter((entry): entry is CatalogFamily => entry !== null)
      const result: CatalogResult = { source: url, families, count: families.length }
      cache = { at: Date.now(), result }
      return result
    } catch (error) {
      logger.debug('catalog endpoint failed', { url, message: error instanceof Error ? error.message : String(error) })
    }
  }
  const result: CatalogResult = { source: base, families: [], count: 0, error: 'no catalog endpoint reachable' }
  cache = { at: Date.now(), result }
  return result
}