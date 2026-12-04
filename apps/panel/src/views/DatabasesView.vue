<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Database, Plus, RefreshCw, Play, Trash2 } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface DatabaseRow {
  id: string
  project_id: string
  project_name: string
  engine: string
  name: string
  status: string
  size_bytes: number
  created_at: string
}

interface EngineOption {
  engine: string
  label: string
  ready: boolean
  note: string
}

interface Payload {
  databases: DatabaseRow[]
  engines: EngineOption[]
  plan: { name: string; max_databases: number }
  usage: { databases: number }
}

interface QueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
}

const ui = useUi()
const data = ref<Payload | null>(null)
const projects = ref<{ id: string; name: string }[]>([])
const loading = ref(true)
const error = ref('')

const createOpen = ref(false)
const engine = ref('sqlite')
const name = ref('')
const projectId = ref('')
const creating = ref(false)
const createError = ref('')

const browserOpen = ref(false)
const active = ref<DatabaseRow | null>(null)
const sql = ref('SELECT name FROM sqlite_master WHERE type = \'table\' ORDER BY name')
const running = ref(false)
const result = ref<QueryResult | null>(null)
const queryError = ref('')

const totalBytes = computed(() => data.value?.databases.reduce((sum, row) => sum + row.size_bytes, 0) ?? 0)
const limitReached = computed(() => {
  const plan = data.value?.plan
  const usage = data.value?.usage
  return Boolean(plan && plan.max_databases > 0 && usage && usage.databases >= plan.max_databases)
})

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const [databases, projectResult] = await Promise.all([
      api<Payload>('/api/v1/databases'),
      api<{ projects: { id: string; name: string }[] }>('/api/v1/projects'),
    ])
    data.value = databases
    projects.value = projectResult.projects
    projectId.value ||= projectResult.projects[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load managed databases'
  } finally {
    loading.value = false
  }
}

async function create(): Promise<void> {
  if (!projectId.value || name.value.trim().length < 2) return
  creating.value = true
  createError.value = ''
  try {
    await api('/api/v1/databases', {
      body: { engine: engine.value, name: name.value.trim(), projectId: projectId.value },
    })
    createOpen.value = false
    name.value = ''
    ui.toast('Database provisioned', 'ok')
    await load()
  } catch (caught) {
    createError.value = caught instanceof ApiError ? caught.message : 'Provisioning failed'
  } finally {
    creating.value = false
  }
}

function browse(row: DatabaseRow): void {
  active.value = row
  result.value = null
  queryError.value = ''
  browserOpen.value = true
}

async function runQuery(): Promise<void> {
  if (!active.value) return
  running.value = true
  queryError.value = ''
  try {
    result.value = await api<QueryResult>(`/api/v1/databases/${active.value.id}/query`, { body: { sql: sql.value } })
  } catch (caught) {
    result.value = null
    queryError.value = caught instanceof ApiError ? caught.message : 'Query failed'
  } finally {
    running.value = false
  }
}

async function remove(row: DatabaseRow): Promise<void> {
  if (!window.confirm(`Delete database ${row.name} (${row.project_name})? This cannot be undone.`)) return
  try {
    await api(`/api/v1/databases/${row.id}`, { method: 'DELETE' })
    ui.toast('Database deleted', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Databases</h1>
        <p>
          Managed database instances scoped to this organization. SQLite is provisioned and queried on the control plane;
          server engines are provisioned by maleod on a runtime node.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
        <MButton size="sm" :disabled="limitReached || !projects.length" @click="createOpen = true">
          <template #icon><Plus :size="15" /></template>
          New database
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-else-if="limitReached" class="alert alert--warn">
      The {{ data?.plan.name }} plan allows {{ data?.plan.max_databases }} managed databases. Upgrade in Billing for more.
    </p>

    <div class="grid grid-4">
      <MStat label="Instances" :value="data?.usage.databases ?? 0" :hint="`limit ${data?.plan.max_databases ?? '∞'}`" />
      <MStat label="Storage used" :value="formatBytes(totalBytes)" tone="blue" hint="across all engines" />
      <MStat label="Ready" :value="data?.databases.filter((row) => row.status === 'ready').length ?? 0" tone="gold" hint="queryable now" />
      <MStat label="Engines" :value="data?.engines.filter((entry) => entry.ready).length ?? 0" hint="available on this host" />
    </div>

    <MCard title="Instances" subtitle="Per-project databases with their real on-disk size" flush>
      <MEmpty
        v-if="!loading && !data?.databases.length"
        title="No databases yet"
        description="Provision a SQLite database to start, or connect maleod to create PostgreSQL, MariaDB, Redis or MongoDB."
      >
        <template #action>
          <MButton size="sm" :disabled="!projects.length" @click="createOpen = true">Create database</MButton>
        </template>
      </MEmpty>
      <div v-else class="table-wrap">
        <table class="lg">
          <thead>
            <tr>
              <th>Database</th>
              <th>Engine</th>
              <th>Project</th>
              <th>Size</th>
              <th>Status</th>
              <th>Created</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data?.databases ?? []" :key="row.id">
              <td data-label="Database"><span class="mono small strong">{{ row.name }}</span></td>
              <td data-label="Engine"><span class="chip">{{ row.engine }}</span></td>
              <td data-label="Project"><RouterLink :to="`/projects/${row.project_id}`" class="small">{{ row.project_name }}</RouterLink></td>
              <td data-label="Size"><span class="mono small">{{ formatBytes(row.size_bytes) }}</span></td>
              <td data-label="Status"><MPill :status="row.status" /></td>
              <td data-label="Created"><span class="tiny faint">{{ timeAgo(row.created_at) }}</span></td>
              <td data-label="">
                <div class="row" style="gap: 2px; justify-content: flex-end">
                  <MButton
                    size="sm"
                    variant="ghost"
                    :disabled="row.engine !== 'sqlite'"
                    @click="browse(row)"
                  >
                    <template #icon><Play :size="13" /></template>
                    Query
                  </MButton>
                  <MButton size="sm" variant="ghost" @click="remove(row)">
                    <template #icon><Trash2 :size="13" /></template>
                  </MButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MCard title="Engines" subtitle="What this control-plane host can actually provision">
      <div class="grid grid-2">
        <div v-for="entry in data?.engines ?? []" :key="entry.engine" class="engine-row">
          <div class="row-between">
            <div class="row" style="gap: 8px">
              <Database :size="15" class="muted" />
              <strong class="small">{{ entry.label }}</strong>
            </div>
            <span :class="['chip', entry.ready ? 'ok' : 'neutral']">{{ entry.ready ? 'ready' : 'needs maleod' }}</span>
          </div>
          <p class="tiny faint" style="margin-top: 6px">{{ entry.note }}</p>
        </div>
      </div>
    </MCard>

    <MSheet :open="createOpen" title="New database" subtitle="Provisioning is real and synchronous" @close="createOpen = false">
      <div class="stack-sm">
        <MField label="Project" for-id="project">
          <select id="project" v-model="projectId" class="select">
            <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
        </MField>
        <MField label="Engine" for-id="engine" hint="Server engines return 503 until maleod is attached">
          <select id="engine" v-model="engine" class="select">
            <option v-for="entry in data?.engines ?? []" :key="entry.engine" :value="entry.engine" :disabled="!entry.ready">
              {{ entry.label }}{{ entry.ready ? '' : ' — unavailable on this host' }}
            </option>
          </select>
        </MField>
        <MField label="Database name" for-id="dbname" hint="Lowercase letters, digits and underscores">
          <input id="dbname" v-model="name" class="input mono" placeholder="app_production" @keyup.enter="create" />
        </MField>
        <p v-if="createError" class="alert alert--error">{{ createError }}</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="createOpen = false">Cancel</MButton>
        <MButton :loading="creating" :disabled="name.trim().length < 2 || !projectId" @click="create">Provision</MButton>
      </template>
    </MSheet>

    <MSheet
      :open="browserOpen"
      :title="`Query ${active?.name ?? ''}`"
      subtitle="Read-only SQL on a dedicated connection"
      size="lg"
      @close="browserOpen = false"
    >
      <div class="stack-sm">
        <MField label="Statement" for-id="sql" hint="SELECT / PRAGMA / WITH only, one statement per run">
          <textarea id="sql" v-model="sql" class="textarea mono" rows="5" spellcheck="false" />
        </MField>
        <div class="row-between">
          <MButton size="sm" :loading="running" :disabled="!sql.trim()" @click="runQuery">
            <template #icon><Play :size="14" /></template>
            Run query
          </MButton>
          <span v-if="result" class="tiny faint">{{ result.rowCount }} row(s)</span>
        </div>
        <p v-if="queryError" class="alert alert--error">{{ queryError }}</p>
        <div v-if="result" class="table-wrap glass-quiet">
          <table class="lg">
            <thead>
              <tr><th v-for="column in result.columns" :key="column">{{ column }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in result.rows" :key="index">
                <td v-for="column in result.columns" :key="column" :data-label="column">
                  <span class="mono tiny">{{ row[column] === null ? 'NULL' : String(row[column]) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!result.rows.length" class="tiny faint" style="padding: 14px">No rows returned.</p>
        </div>
      </div>
    </MSheet>
  </div>
</template>

<style scoped>
.engine-row {
  padding: 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
}
</style>
