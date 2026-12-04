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

/** Modules advertised by the upstream portal (PhoeniXServ) catalog. */
const KNOWN_MODULES = [
  'temporal', 'nacos', 'zincsearch', 'roadrunner', 'etcd', 'qdrant', 'meilisearch',
  'ollama', 'cloudflare-tunnel', 'mkcert', 'mailpit', 'bun', 'frankenphp', 'caddy',
  'rabbitmq', 'maven', 'tomcat', 'ruby', 'python', 'redis', 'mongodb', 'postgresql',
  'mariadb', 'mysql', 'nginx', 'php', 'gradle', 'composer', 'golang', 'nodejs',
  'apache', 'memcached', 'elasticsearch', 'clickhouse', 'neo4j', 'java', 'rust',
  'perl', 'erlang', 'zig', 'minio', 'typesense', 'consul', 'swoole-cli', 'rustfs',
  'numacliproxy', 'api', 'ollama_models',
]

/** Fallback: scrape the upstream portal HTML for versions + module list. */
async function htmlFallback(base: string): Promise<CatalogFamily[]> {
  const response = await fetch(base, {
    headers: { accept: 'text/html', 'user-agent': 'maleocloud-catalog/1.0' },
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const html = await response.text()
  const versions = [...new Set([...html.matchAll(/v(\d+\.\d+\.\d+)/g)].map((m) => m[1]!))]
  return KNOWN_MODULES.map((language) => ({
    language,
    label: language,
    versions: versions.length ? versions : ['latest'],
    defaultStartCommand: null,
    defaultPort: null,
    note: 'upstream portal catalog',
    source: base,
  }))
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
  // No JSON API — fall back to scraping the portal page (primary, then the
  // public Vercel portal if the API host is unreachable).
  for (const fallbackBase of [base, 'https://portal-phxserv.vercel.app']) {
    try {
      const families = await htmlFallback(fallbackBase)
      if (families.length) {
        const result: CatalogResult = { source: `${fallbackBase} (html)`, families, count: families.length }
        cache = { at: Date.now(), result }
        return result
      }
    } catch (error) {
      logger.debug('catalog html fallback failed', { base: fallbackBase, message: error instanceof Error ? error.message : String(error) })
    }
  }
  const result: CatalogResult = { source: base, families: [], count: 0, error: 'no catalog endpoint reachable' }
  cache = { at: Date.now(), result }
  return result
}
export interface PortalPlugin {
  code: string
  slug: string
  name: string
  category: string
  version: string
  tier: string
  description: string
  author: string
  source: string
}

let pluginCache: { at: number; items: PortalPlugin[]; source: string } | null = null
const PLUGIN_TTL_MS = 5 * 60_000

function normalizePlugin(item: Record<string, unknown>, source: string): PortalPlugin {
  return {
    code: String(item.code ?? item.slug ?? item.id ?? ''),
    slug: String(item.slug ?? item.code ?? item.id ?? ''),
    name: String(item.name ?? item.title ?? item.code ?? ''),
    category: String(item.category ?? item.type ?? 'plugin'),
    version: String(item.version ?? 'latest'),
    tier: String(item.tier ?? 'community'),
    description: String(item.description ?? item.summary ?? ''),
    author: String(item.author ?? item.owner ?? ''),
    source,
  }
}

/** Fetch the PhoeniXServ cloud plugin marketplace catalog. */
export async function fetchPortalMarketplace(force = false): Promise<{ source: string; items: PortalPlugin[]; count: number; error?: string }> {
  if (!force && pluginCache && Date.now() - pluginCache.at < PLUGIN_TTL_MS) {
    return { source: pluginCache.source, items: pluginCache.items, count: pluginCache.items.length }
  }
  const base = env.MALEO_CATALOG_URL.replace(/\/+$/, '')
  const endpoints = [`${base}/api/v1/marketplace/catalog`, `${base}/api/v1/marketplace`]
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'maleocloud-marketplace/1.0' }
  if (env.MALEO_CATALOG_KEY) {
    headers['x-api-key'] = env.MALEO_CATALOG_KEY
    headers.authorization = `Bearer ${env.MALEO_CATALOG_KEY}`
  }
  for (const url of endpoints) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(4000) })
      if (!response.ok) continue
      const json = (await response.json()) as unknown
      const items = normalizeItems(json)
      if (!items.length) continue
      const normalized = items
        .map((item) => normalizePlugin(item, url))
        .filter((entry) => entry.code)
      pluginCache = { at: Date.now(), items: normalized, source: url }
      return { source: url, items: normalized, count: normalized.length }
    } catch (error) {
      logger.debug('portal marketplace endpoint failed', { url, message: error instanceof Error ? error.message : String(error) })
    }
  }
  return { source: base, items: [], count: 0, error: 'no marketplace endpoint reachable' }
}
