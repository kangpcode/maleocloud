<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowUpRight,
  CalendarClock,
  Copy,
  Database,
  Globe,
  GitBranch,
  KeyRound,
  Play,
  Plus,
  Rocket,
  RotateCw,
  ScrollText,
  Square,
  Trash2,
  Upload,
} from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError, download } from '../api.ts'
import { bytes, dateTime, timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Project {
  id: string
  name: string
  slug: string
  framework: string
  repository: string | null
  status: string
  created_at: string
}

interface Deployment {
  id: string
  environment: string
  status: string
  framework: string
  commit_ref: string | null
  commit_message: string | null
  artifact_hash: string | null
  file_count: number
  size_bytes: number
  created_at: string
  finished_at: string | null
}

interface RouteRow {
  id: string
  hostname: string
  path_prefix: string
  tls: number
  deployment_id: string | null
  deployment_status: string | null
}

interface EnvVar {
  id: string
  environment: string
  key: string
  value: string
  updatedAt: string
}

interface DatabaseRow {
  id: string
  engine: string
  name: string
  status: string
  size_bytes: number
  created_at: string
}

interface CronRow {
  id: string
  name: string
  schedule: string
  command: string
  status: string
  last_run_at: string | null
}

interface DnsRecord {
  id: string
  zone_id: string
  type: string
  name: string
  value: string
  ttl: number
  domain: string
}

const route = useRoute()
const router = useRouter()
const ui = useUi()
const projectId = computed(() => String(route.params.projectId))

const tab = ref<'deployments' | 'environment' | 'domains' | 'databases' | 'cron' | 'files' | 'settings'>('deployments')
const loading = ref(true)
const error = ref('')
const project = ref<Project | null>(null)
const deployments = ref<Deployment[]>([])
const routes = ref<RouteRow[]>([])
const envVars = ref<EnvVar[]>([])
const databases = ref<DatabaseRow[]>([])
const cron = ref<CronRow[]>([])
const zones = ref<{ id: string; domain: string }[]>([])
const records = ref<DnsRecord[]>([])

const deployOpen = ref(false)
const deployEnv = ref<'production' | 'preview'>('preview')
const deployMessage = ref('')
const deployFiles = ref<{ path: string; content: string }[]>([])
const deploying = ref(false)
const deployLog = ref('')
const deployError = ref('')

const logOpen = ref(false)
const logText = ref('')
const logTitle = ref('')

const activeDeploymentId = computed(() => deployments.value.find((row) => row.status === 'ready')?.id ?? null)

const envKey = ref('')
const envValue = ref('')
const envEnvironment = ref<'production' | 'preview'>('production')

const newHostname = ref('')
const newZone = ref('')
const recordType = ref<'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'SRV' | 'CAA'>('A')
const recordName = ref('@')
const recordValue = ref('')
const recordZone = ref('')

const dbName = ref('')
const queryOpen = ref(false)
const queryDb = ref<DatabaseRow | null>(null)
const queryText = ref('SELECT name FROM sqlite_master WHERE type = ? LIMIT 20')
const queryResult = ref<{ columns: string[]; rows: Record<string, unknown>[] } | null>(null)
const queryError = ref('')

const cronName = ref('')
const cronSchedule = ref('0 3 * * *')
const cronCommand = ref('php artisan schedule:run')

const settingsName = ref('')
const settingsRepository = ref('')

const busy = ref(false)
const runtime = ref<{ desiredState: string; connected: boolean; alwaysOn: boolean } | null>(null)

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{
      project: Project
      deployments: Deployment[]
      routes: RouteRow[]
      envVars: EnvVar[]
      databases: DatabaseRow[]
      cron: CronRow[]
      dns: { zones: { id: string; domain: string }[]; records: DnsRecord[] }
    }>(`/api/v1/projects/${projectId.value}`)
    project.value = result.project
    deployments.value = result.deployments
    routes.value = result.routes
    envVars.value = result.envVars
    databases.value = result.databases
    cron.value = result.cron
    zones.value = result.dns.zones
    records.value = result.dns.records
    settingsName.value = result.project.name
    settingsRepository.value = result.project.repository ?? ''
    runtime.value = await api<{ desiredState: string; connected: boolean; alwaysOn: boolean }>(
      `/api/v1/projects/${projectId.value}/runtime/status`,
    ).catch(() => null)
    recordZone.value ||= result.dns.zones[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the project'
  } finally {
    loading.value = false
  }
}

async function action(run: () => Promise<void>, success: string): Promise<void> {
  busy.value = true
  try {
    await run()
    ui.toast(success, 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Action failed', 'error')
  } finally {
    busy.value = false
  }
}

/* ------------------------------------------------------------------ deploy */

async function importGit(): Promise<void> {
  await action(async () => {
    await api(`/api/v1/projects/${projectId.value}/import-git`, { method: 'POST', body: {} })
  }, 'Importing files from Git…')
}

async function doRuntime(act: 'start' | 'stop' | 'restart'): Promise<void> {
  await action(async () => {
    await api(`/api/v1/projects/${projectId.value}/runtime/${act}`, { method: 'POST', body: {} })
  }, `Runtime ${act} requested`)
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const TEXT_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'json', 'txt', 'svg', 'xml', 'map', 'md', 'webmanifest', 'csv', 'yml', 'yaml',
])

async function onFiles(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  deployError.value = ''
  deployFiles.value = []
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    if (relative.includes('node_modules/') || relative.includes('.git/')) continue
    if (!TEXT_EXTENSIONS.has(extension)) {
      deployError.value = `Skipped ${relative}: the panel uploads text artifacts only. Use the maleo CLI for binaries.`
      continue
    }
    if (file.size > 512 * 1024) {
      deployError.value = `Skipped ${relative}: larger than 512 KB.`
      continue
    }
    deployFiles.value.push({ path: relative.replace(/^[^/]*\//, ''), content: await file.text() })
  }
}

async function deploy(): Promise<void> {
  if (!deployFiles.value.length) {
    deployError.value = 'Add at least one file'
    return
  }
  deploying.value = true
  deployError.value = ''
  try {
    const files = await Promise.all(
      deployFiles.value.map(async (file) => ({ path: file.path, sha256: await sha256(file.content), content: file.content })),
    )
    const result = await api<{ log: string; deployment: Deployment; previewPath: string }>(
      `/api/v1/projects/${projectId.value}/deployments`,
      { body: { environment: deployEnv.value, message: deployMessage.value || undefined, files } },
    )
    deployLog.value = result.log
    ui.toast(result.deployment.status === 'ready' ? 'Deployment ready' : 'Deployment failed — see the build log', result.deployment.status === 'ready' ? 'ok' : 'error')
    await load()
  } catch (caught) {
    deployError.value = caught instanceof ApiError ? caught.message : 'Deployment failed'
  } finally {
    deploying.value = false
  }
}

async function showLog(deployment: Deployment): Promise<void> {
  logTitle.value = `${deployment.id.slice(-8)} · ${deployment.environment}`
  logText.value = 'loading…'
  logOpen.value = true
  try {
    const result = await api<{ text: string }>(`/api/v1/deployments/${deployment.id}/logs`)
    logText.value = result.text || 'No log output yet.'
  } catch (caught) {
    logText.value = caught instanceof ApiError ? caught.message : 'Could not load the log'
  }
}

async function promote(deployment: Deployment): Promise<void> {
  await action(
    () =>
      api(`/api/v1/projects/${projectId.value}/deployments/promote`, {
        body: { deploymentId: deployment.id },
      }),
    'Traffic switched — Gungnir hot-reloaded',
  )
}

async function rollback(): Promise<void> {
  const target = deployments.value.find((row) => row.status === 'ready' && row.id !== activeDeploymentId.value)
  if (!target) {
    ui.toast('No earlier ready deployment to roll back to', 'error')
    return
  }
  await action(
    () => api(`/api/v1/projects/${projectId.value}/rollback`, { body: { deploymentId: target.id } }),
    `Rolled back to ${target.id.slice(-8)}`,
  )
}

/* --------------------------------------------------------------- env vars */

async function saveEnv(): Promise<void> {
  if (!envKey.value || !envValue.value) return
  await action(
    () =>
      api(`/api/v1/projects/${projectId.value}/env`, {
        method: 'PUT',
        body: { key: envKey.value.toUpperCase(), value: envValue.value, environment: envEnvironment.value },
      }),
    'Environment variable saved (AES-256-GCM)',
  )
  envKey.value = ''
  envValue.value = ''
}

async function removeEnv(item: EnvVar): Promise<void> {
  await action(
    () =>
      api(`/api/v1/projects/${projectId.value}/env/${item.key}?environment=${item.environment}`, {
        method: 'DELETE',
      }),
    'Environment variable removed',
  )
}

/* ---------------------------------------------------------------- domains */

async function addRoute(): Promise<void> {
  if (!newHostname.value.trim()) return
  await action(
    () => api(`/api/v1/projects/${projectId.value}/routes`, { body: { hostname: newHostname.value.trim(), pathPrefix: '/', tls: true } }),
    'Route added and Gungnirfile regenerated',
  )
  newHostname.value = ''
}

async function removeRoute(item: RouteRow): Promise<void> {
  await action(() => api(`/api/v1/routes/${item.id}`, { method: 'DELETE' }), 'Route removed')
}

async function addZone(): Promise<void> {
  if (!newZone.value.trim()) return
  await action(() => api(`/api/v1/projects/${projectId.value}/dns`, { body: { domain: newZone.value.trim() } }), 'DNS zone created')
  newZone.value = ''
}

async function addRecord(): Promise<void> {
  if (!recordZone.value || !recordValue.value) return
  await action(
    () =>
      api(`/api/v1/dns/${recordZone.value}/records`, {
        body: { type: recordType.value, name: recordName.value, value: recordValue.value, ttl: 3600 },
      }),
    'DNS record added',
  )
  recordValue.value = ''
}

async function removeRecord(item: DnsRecord): Promise<void> {
  await action(() => api(`/api/v1/dns/records/${item.id}`, { method: 'DELETE' }), 'Record removed')
}

async function exportZone(zoneId: string, domain: string): Promise<void> {
  try {
    const result = await api<{ zoneFile: string }>(`/api/v1/dns/${zoneId}/export`)
    const blob = new Blob([result.zoneFile], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${domain}.zone`
    anchor.click()
    URL.revokeObjectURL(url)
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Export failed', 'error')
  }
}

/* -------------------------------------------------------------- databases */

async function createDatabase(): Promise<void> {
  if (!dbName.value) return
  await action(
    () => api('/api/v1/databases', { body: { projectId: projectId.value, engine: 'sqlite', name: dbName.value } }),
    'SQLite database provisioned',
  )
  dbName.value = ''
}

async function runQuery(): Promise<void> {
  if (!queryDb.value) return
  queryError.value = ''
  try {
    const result = await api<{ columns: string[]; rows: Record<string, unknown>[] }>(
      `/api/v1/databases/${queryDb.value.id}/query`,
      { body: { sql: queryText.value } },
    )
    queryResult.value = result
  } catch (caught) {
    queryError.value = caught instanceof ApiError ? caught.message : 'Query failed'
    queryResult.value = null
  }
}

function openQuery(db: DatabaseRow): void {
  queryDb.value = db
  queryResult.value = null
  queryError.value = ''
  queryOpen.value = true
}

/* ------------------------------------------------------------------- cron */

async function addCron(): Promise<void> {
  if (!cronName.value || !cronCommand.value) return
  await action(
    () =>
      api(`/api/v1/projects/${projectId.value}/cron`, {
        body: { name: cronName.value, schedule: cronSchedule.value, command: cronCommand.value },
      }),
    'Cron job registered',
  )
  cronName.value = ''
}

async function removeCron(item: CronRow): Promise<void> {
  await action(() => api(`/api/v1/projects/${projectId.value}/cron/${item.id}`, { method: 'DELETE' }), 'Cron job removed')
}

/* --------------------------------------------------------------- settings */

function canonicalRepo(input: string | null | undefined): string | null {
  if (!input) return null
  let value = input.trim()
  if (value.includes('://')) {
    try {
      value = new URL(value).pathname
    } catch {
      /* keep as-is */
    }
  }
  value = value.replace(/^\/+/, '').replace(/\.git$/i, '').toLowerCase()
  return value || null
}

async function saveSettings(): Promise<void> {
  await action(
    () =>
      api(`/api/v1/projects/${projectId.value}`, {
        method: 'PATCH',
        body: { name: settingsName.value, repository: canonicalRepo(settingsRepository.value) },
      }),
    'Project updated',
  )
}

async function removeProject(): Promise<void> {
  if (!window.confirm('Delete this project and all of its deployments? This cannot be undone.')) return
  busy.value = true
  try {
    await api(`/api/v1/projects/${projectId.value}`, { method: 'DELETE' })
    ui.toast('Project deleted', 'ok')
    await router.push('/projects')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  } finally {
    busy.value = false
  }
}

function previewUrl(deploymentId: string): string {
  return `${window.location.origin}/preview/${deploymentId}/`
}

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    ui.toast('Copied', 'info')
  } catch {
    ui.toast('Clipboard unavailable', 'error')
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <div class="row" style="gap: 10px">
          <h1>{{ project?.name ?? 'Project' }}</h1>
          <MPill :status="project?.status ?? 'draft'" />
        </div>
        <p v-if="project">
          <span class="mono tiny">{{ project.slug }}</span> ·
          <a v-if="routes[0]" :href="`https://${routes[0].hostname}`" target="_blank" rel="noopener" class="mono tiny">
            {{ routes[0].hostname }} <ArrowUpRight :size="11" style="vertical-align: -1px" />
          </a>
        </p>
      </div>
      <div class="page-head__actions">
        <MPill
          v-if="runtime"
          :status="runtime.desiredState === 'running' ? 'active' : 'draft'"
          :label="runtime.desiredState === 'running' ? (runtime.connected ? 'running' : 'queued') : 'stopped'"
        />
        <MButton
          v-if="runtime && runtime.desiredState !== 'running'"
          size="sm"
          :loading="busy"
          @click="doRuntime('start')"
        >
          <template #icon><Play :size="14" /></template>
          Start
        </MButton>
        <MButton
          v-if="runtime && runtime.desiredState === 'running'"
          size="sm"
          variant="secondary"
          :loading="busy"
          @click="doRuntime('stop')"
        >
          <template #icon><Square :size="14" /></template>
          Stop
        </MButton>
        <MButton v-if="runtime" size="sm" variant="ghost" :loading="busy" @click="doRuntime('restart')">
          <template #icon><RotateCw :size="14" /></template>
        </MButton>
        <MButton v-if="project?.repository" variant="secondary" size="sm" :loading="busy" @click="importGit">
          <template #icon><GitBranch :size="14" /></template>
          Import from Git
        </MButton>
        <MButton variant="secondary" size="sm" :loading="busy" @click="rollback">
          <template #icon><ScrollText :size="14" /></template>
          Rollback
        </MButton>
        <MButton size="sm" @click="deployOpen = true">
          <template #icon><Upload :size="14" /></template>
          Deploy artifact
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="tabs">
      <button v-for="entry in [
        { key: 'deployments', label: 'Deployments' },
        { key: 'environment', label: 'Environment' },
        { key: 'domains', label: 'Domains & DNS' },
        { key: 'databases', label: 'Databases' },
        { key: 'cron', label: 'Cron' },
        { key: 'files', label: 'Files' },
        { key: 'settings', label: 'Settings' },
      ]" :key="entry.key" class="tab" :class="{ active: tab === entry.key }" type="button" @click="tab = entry.key as typeof tab">
        {{ entry.label }}
      </button>
    </div>

    <div v-if="loading" class="stack-sm">
      <div class="skeleton" style="height: 120px" />
      <div class="skeleton" style="height: 220px" />
    </div>

    <template v-else>
      <MCard v-if="tab === 'deployments'" title="Deployments" subtitle="Immutable artifacts with atomic Gungnir cutover" flush>
        <div v-if="!deployments.length" style="padding: 18px">
          <MEmpty title="No deployments yet" description="Upload a prebuilt artifact here, or run `maleo deploy` from your machine.">
            <template #action>
              <MButton size="sm" @click="deployOpen = true"><template #icon><Rocket :size="14" /></template>Deploy now</MButton>
            </template>
          </MEmpty>
        </div>
        <div v-else class="table-wrap">
          <table class="lg">
            <thead>
              <tr>
                <th>Deployment</th>
                <th>Environment</th>
                <th>Framework</th>
                <th>Artifact</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="deployment in deployments" :key="deployment.id">
                <td data-label="Deployment">
                  <div class="row" style="gap: 8px">
                    <span class="mono small">{{ deployment.id.slice(-8) }}</span>
                    <MPill :status="deployment.status" />
                    <span v-if="deployment.id === activeDeploymentId" class="chip gold">live</span>
                  </div>
                  <div class="tiny faint">{{ deployment.commit_message ?? deployment.commit_ref ?? 'no commit message' }}</div>
                </td>
                <td data-label="Environment"><span class="chip neutral">{{ deployment.environment }}</span></td>
                <td data-label="Framework"><span class="chip">{{ deployment.framework }}</span></td>
                <td data-label="Artifact">
                  <div class="tiny">{{ deployment.file_count }} files · {{ bytes(deployment.size_bytes) }}</div>
                  <div class="tiny faint mono">{{ deployment.artifact_hash?.slice(0, 10) ?? '—' }}</div>
                </td>
                <td data-label="Created"><span class="tiny faint">{{ timeAgo(deployment.created_at) }}</span></td>
                <td data-label="">
                  <div class="row" style="gap: 4px; justify-content: flex-end">
                    <MButton size="sm" variant="ghost" @click="showLog(deployment)">Logs</MButton>
                    <a v-if="deployment.status === 'ready'" :href="`/preview/${deployment.id}/`" target="_blank" rel="noopener">
                      <MButton size="sm" variant="ghost">Open</MButton>
                    </a>
                    <MButton
                      v-if="deployment.status === 'ready'"
                      size="sm"
                      variant="ghost"
                      @click="copy(previewUrl(deployment.id))"
                    >
                      <Copy :size="13" />
                    </MButton>
                    <MButton
                      v-if="deployment.status === 'ready' && deployment.id !== activeDeploymentId"
                      size="sm"
                      variant="secondary"
                      @click="promote(deployment)"
                    >
                      Promote
                    </MButton>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </MCard>

      <MCard v-else-if="tab === 'environment'" title="Environment variables" subtitle="Encrypted at rest with AES-256-GCM; values are masked after saving">
        <div class="stack-sm">
          <div v-for="item in envVars" :key="item.id" class="list-row">
            <KeyRound :size="15" class="muted" />
            <div class="grow" style="min-width: 0">
              <div class="mono small strong">{{ item.key }}</div>
              <div class="tiny faint mono truncate">{{ item.value }}</div>
            </div>
            <span class="chip neutral">{{ item.environment }}</span>
            <MButton size="sm" variant="ghost" @click="removeEnv(item)"><Trash2 :size="14" /></MButton>
          </div>
          <MEmpty v-if="!envVars.length" compact title="No variables yet" description="Add database URLs, API keys and runtime flags." />
          <hr class="glass-line" />
          <div class="grid grid-2" style="align-items: end">
            <MField label="Key" for-id="envkey">
              <input id="envkey" v-model="envKey" class="input mono" placeholder="DATABASE_URL" />
            </MField>
            <MField label="Value" for-id="envval">
              <input id="envval" v-model="envValue" class="input mono" type="password" placeholder="postgres://…" />
            </MField>
          </div>
          <div class="row-between">
            <select v-model="envEnvironment" class="select" style="max-width: 180px">
              <option value="production">production</option>
              <option value="preview">preview</option>
            </select>
            <MButton size="sm" :disabled="!envKey || !envValue" @click="saveEnv"><template #icon><Plus :size="14" /></template>Save variable</MButton>
          </div>
        </div>
      </MCard>

      <div v-else-if="tab === 'domains'" class="stack">
        <MCard title="Virtual hosts" subtitle="Rendered into the Gungnirfile; TLS uses ACME HTTP-01">
          <div class="table-wrap">
            <table class="lg">
              <thead><tr><th>Hostname</th><th>Path</th><th>TLS</th><th>Deployment</th><th /></tr></thead>
              <tbody>
                <tr v-for="(item, index) in routes" :key="item.id">
                  <td data-label="Hostname">
                    <div class="row" style="gap: 6px">
                      <span class="mono small">{{ item.hostname }}</span>
                      <MPill v-if="index === 0" status="active" label="default" />
                    </div>
                  </td>
                  <td data-label="Path"><span class="mono tiny">{{ item.path_prefix }}</span></td>
                  <td data-label="TLS"><MPill :status="item.tls ? 'active' : 'draft'" :label="item.tls ? 'ACMEC' : 'off'" /></td>
                  <td data-label="Deployment"><MPill :status="item.deployment_status ?? 'pending'" /></td>
                  <td data-label="">
                    <div class="row" style="gap: 2px; justify-content: flex-end">
                      <MButton size="sm" variant="ghost" @click="copy(item.hostname)"><Copy :size="13" /></MButton>
                      <MButton size="sm" variant="ghost" @click="removeRoute(item)"><Trash2 :size="13" /></MButton>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="row" style="margin-top: 12px; gap: 8px; flex-wrap: wrap">
            <input v-model="newHostname" class="input mono" placeholder="app.example.com" style="max-width: 300px" />
            <MButton size="sm" :disabled="!newHostname.trim()" @click="addRoute"><template #icon><Globe :size="14" /></template>Attach hostname</MButton>
          </div>
        </MCard>

        <MCard title="DNS zones" subtitle="Authoritative records managed by the control plane">
          <div class="row" style="gap: 8px; flex-wrap: wrap; margin-bottom: 12px">
            <input v-model="newZone" class="input mono" placeholder="example.com" style="max-width: 260px" />
            <MButton size="sm" variant="secondary" :disabled="!newZone.trim()" @click="addZone">Create zone</MButton>
          </div>
          <div v-if="!zones.length" class="muted small">No DNS zones yet.</div>
          <div v-for="zone in zones" :key="zone.id" class="list-row">
            <Globe :size="15" class="muted" />
            <div class="grow">
              <div class="mono small strong">{{ zone.domain }}</div>
              <div class="tiny faint">{{ records.filter((record) => record.zone_id === zone.id).length }} records</div>
            </div>
            <MButton size="sm" variant="ghost" @click="exportZone(zone.id, zone.domain)">Export .zone</MButton>
          </div>
          <div v-if="zones.length" class="grid grid-4" style="margin-top: 12px; align-items: end">
            <MField label="Zone">
              <select v-model="recordZone" class="select">
                <option v-for="zone in zones" :key="zone.id" :value="zone.id">{{ zone.domain }}</option>
              </select>
            </MField>
            <MField label="Type">
              <select v-model="recordType" class="select">
                <option v-for="type in ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA']" :key="type" :value="type">{{ type }}</option>
              </select>
            </MField>
            <MField label="Name">
              <input v-model="recordName" class="input mono" placeholder="@" />
            </MField>
            <MField label="Value">
              <input v-model="recordValue" class="input mono" placeholder="203.0.113.10" />
            </MField>
          </div>
          <div v-if="zones.length" class="row" style="justify-content: flex-end; margin-top: 10px">
            <MButton size="sm" :disabled="!recordValue" @click="addRecord">Add record</MButton>
          </div>
          <div class="table-wrap" style="margin-top: 12px">
            <table v-if="records.length" class="lg">
              <thead><tr><th>Zone</th><th>Type</th><th>Name</th><th>Value</th><th>TTL</th><th /></tr></thead>
              <tbody>
                <tr v-for="record in records" :key="record.id">
                  <td data-label="Zone"><span class="mono tiny">{{ record.domain }}</span></td>
                  <td data-label="Type"><span class="chip neutral">{{ record.type }}</span></td>
                  <td data-label="Name"><span class="mono small">{{ record.name }}</span></td>
                  <td data-label="Value"><span class="mono tiny truncate">{{ record.value }}</span></td>
                  <td data-label="TTL"><span class="tiny faint">{{ record.ttl }}</span></td>
                  <td data-label=""><MButton size="sm" variant="ghost" @click="removeRecord(record)"><Trash2 :size="13" /></MButton></td>
                </tr>
              </tbody>
            </table>
          </div>
        </MCard>
      </div>

      <MCard v-else-if="tab === 'databases'" title="Databases" subtitle="SQLite provisions instantly on this node; other engines need maleod"
        ><div class="stack-sm">
          <div v-for="database in databases" :key="database.id" class="list-row">
            <Database :size="15" class="muted" />
            <div class="grow">
              <div class="strong small">{{ database.name }}</div>
              <div class="tiny faint">{{ database.engine }} · {{ bytes(database.size_bytes) }} · {{ timeAgo(database.created_at) }}</div>
            </div>
            <MPill :status="database.status" />
            <MButton size="sm" variant="secondary" @click="openQuery(database)">Query</MButton>
            <MButton size="sm" variant="ghost" @click="action(() => api(`/api/v1/databases/${database.id}`, { method: 'DELETE' }), 'Database deleted')">
              <Trash2 :size="13" />
            </MButton>
          </div>
          <MEmpty v-if="!databases.length" compact title="No databases" description="SQLite is provisioned as a real file on this host." />
          <hr class="glass-line" />
          <div class="row" style="gap: 8px; flex-wrap: wrap">
            <input v-model="dbName" class="input mono" placeholder="app_db" style="max-width: 240px" />
            <MButton size="sm" :disabled="!dbName" @click="createDatabase"><template #icon><Plus :size="14" /></template>Create SQLite</MButton>
          </div>
        </div></MCard>

      <MCard v-else-if="tab === 'cron'" title="Cron & automations" subtitle="Schedules are enforced by maleod on the runtime node">
        <div class="stack-sm">
          <div v-for="job in cron" :key="job.id" class="list-row">
            <CalendarClock :size="15" class="muted" />
            <div class="grow">
              <div class="strong small">{{ job.name }}</div>
              <div class="tiny faint mono">{{ job.schedule }} · {{ job.command }}</div>
            </div>
            <MPill :status="job.status" />
            <MButton size="sm" variant="ghost" @click="removeCron(job)"><Trash2 :size="13" /></MButton>
          </div>
          <MEmpty v-if="!cron.length" compact title="No scheduled jobs" />
          <hr class="glass-line" />
          <div class="grid grid-3" style="align-items: end">
            <MField label="Name"><input v-model="cronName" class="input" placeholder="nightly-backup" /></MField>
            <MField label="Schedule"><input v-model="cronSchedule" class="input mono" /></MField>
            <MField label="Command"><input v-model="cronCommand" class="input mono" /></MField>
          </div>
          <div class="row" style="justify-content: flex-end">
            <MButton size="sm" :disabled="!cronName || !cronCommand" @click="addCron">Add job</MButton>
          </div>
        </div>
      </MCard>

      <MCard v-else-if="tab === 'files'" title="Project files" subtitle="Persistent file store for this project">
        <div class="stack-sm">
          <p class="muted small">Manage uploaded assets, configs and previews in the dedicated Files view.</p>
          <MButton size="sm" @click="router.push(`/projects/${projectId}/files`)">Open files</MButton>
        </div>
      </MCard>

      <MCard v-else title="Project settings">
        <div class="stack-sm" style="max-width: 520px">
          <MField label="Name"><input v-model="settingsName" class="input" /></MField>
          <MField label="Git repository" hint="Webhook matching uses this value; URLs are normalised to owner/repo">
            <input v-model="settingsRepository" class="input mono" placeholder="kangpcode/rufast" />
          </MField>
          <div class="row" style="justify-content: space-between; margin-top: 6px">
            <MButton variant="danger" size="sm" :loading="busy" @click="removeProject">Delete project</MButton>
            <MButton size="sm" :loading="busy" @click="saveSettings">Save changes</MButton>
          </div>
        </div>
      </MCard>
    </template>

    <MSheet :open="deployOpen" title="Deploy artifact" subtitle="Files are content-addressed; only changed blobs are re-uploaded" size="lg" @close="deployOpen = false">
      <div class="stack-sm">
        <MField label="Files" hint="Select your built output (dist/, public/ or the site root)">
          <input type="file" multiple class="input" @change="onFiles" />
        </MField>
        <div class="grid grid-2">
          <MField label="Environment">
            <select v-model="deployEnv" class="select">
              <option value="preview">preview</option>
              <option value="production">production</option>
            </select>
          </MField>
          <MField label="Commit message"><input v-model="deployMessage" class="input" placeholder="feat: hero section" /></MField>
        </div>
        <p v-if="deployFiles.length" class="small muted">{{ deployFiles.length }} file(s) ready · {{ bytes(deployFiles.reduce((sum, file) => sum + file.content.length, 0)) }}</p>
        <p v-if="deployError" class="alert alert--error">{{ deployError }}</p>
        <pre v-if="deployLog" class="mono-block">{{ deployLog }}</pre>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="deployOpen = false">Close</MButton>
        <MButton :loading="deploying" :disabled="!deployFiles.length" @click="deploy">Deploy</MButton>
      </template>
    </MSheet>

    <MSheet :open="logOpen" :title="`Build log ${logTitle}`" size="lg" @close="logOpen = false">
      <pre class="mono-block" style="max-height: 60vh">{{ logText }}</pre>
    </MSheet>

    <MSheet :open="queryOpen" :title="`SQL browser · ${queryDb?.name ?? ''}`" subtitle="Read-only statements against the live SQLite file" size="lg" @close="queryOpen = false">
      <div class="stack-sm">
        <textarea v-model="queryText" class="textarea mono" rows="4" />
        <div class="row" style="justify-content: flex-end">
          <MButton size="sm" @click="runQuery">Run query</MButton>
        </div>
        <p v-if="queryError" class="alert alert--error">{{ queryError }}</p>
        <div v-if="queryResult" class="table-wrap">
          <table class="lg">
            <thead><tr><th v-for="column in queryResult.columns" :key="column">{{ column }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in queryResult.rows" :key="index">
                <td v-for="column in queryResult.columns" :key="column" :data-label="column">
                  <span class="mono tiny">{{ row[column] ?? '∅' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p class="tiny faint" style="margin-top: 8px">Showing {{ queryResult.rows.length }} row(s)</p>
        </div>
      </div>
    </MSheet>
  </div>
</template>
