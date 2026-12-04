<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Pencil, Plus, RefreshCw, ServerCog, Trash2 } from 'lucide-vue-next'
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

interface Live {
  cpuPercent: number
  memUsedMb: number
  memTotalMb: number
  diskUsedGb: number
  diskTotalGb: number
  load1: number
  uptimeSec: number
}
interface NodeRow {
  id: string
  name: string
  region: string
  address: string
  status: string
  role: string
  capacity_vcpu: number
  capacity_ram_mb: number
  created_at?: string
  live: Live | null
}
interface Daemon {
  connected: boolean
  transport: string
  socket: string
  latencyMs?: number
  version?: string
  error?: string
}
interface Unit {
  unit: string
  status?: string
}
interface Payload {
  nodes: NodeRow[]
  maleod?: Daemon
  units?: Unit[]
  daemon?: Daemon
}

const ui = useUi()
const nodes = ref<NodeRow[]>([])
const daemon = ref<Daemon | null>(null)
const units = ref<Unit[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const selected = ref<Set<string>>(new Set())

const open = ref(false)
const editing = ref<NodeRow | null>(null)
const form = reactiveNode()
const formError = ref('')

function reactiveNode() {
  return {
    name: '',
    region: 'id-bdg-1',
    address: '',
    role: 'runtime',
    capacityVcpu: 0,
    capacityRamMb: 0,
    status: 'unknown' as 'online' | 'degraded' | 'offline' | 'unknown',
  }
}

const allSelected = computed(() => nodes.value.length > 0 && selected.value.size === nodes.value.length)

async function load(): Promise<void> {
  loading.value = true
  try {
    const [nodesResult, daemonResult] = await Promise.all([
      api<Payload>('/api/v1/ops/nodes'),
      api<Payload>('/api/v1/ops/daemon'),
    ])
    nodes.value = nodesResult.nodes ?? []
    daemon.value = nodesResult.maleod ?? daemonResult.daemon ?? null
    units.value = daemonResult.units ?? []
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load nodes'
  } finally {
    loading.value = false
  }
}

function openAdd(): void {
  editing.value = null
  Object.assign(form, reactiveNode())
  formError.value = ''
  open.value = true
}

function openEdit(node: NodeRow): void {
  editing.value = node
  Object.assign(form, {
    name: node.name,
    region: node.region,
    address: node.address,
    role: node.role || 'runtime',
    capacityVcpu: node.capacity_vcpu ?? 0,
    capacityRamMb: node.capacity_ram_mb ?? 0,
    status: (node.status as typeof form.status) ?? 'unknown',
  })
  formError.value = ''
  open.value = true
}

async function save(): Promise<void> {
  busy.value = true
  formError.value = ''
  try {
    const body = {
      name: form.name.trim(),
      region: form.region.trim(),
      address: form.address.trim(),
      role: form.role,
      capacityVcpu: Number(form.capacityVcpu) || 0,
      capacityRamMb: Number(form.capacityRamMb) || 0,
      ...(editing.value ? { status: form.status } : {}),
    }
    if (editing.value) {
      await api(`/api/v1/ops/nodes/${editing.value.id}`, { method: 'PATCH', body })
      ui.toast('Node updated', 'ok')
    } else {
      await api('/api/v1/ops/nodes', { method: 'POST', body })
      ui.toast('Node added', 'ok')
    }
    open.value = false
    await load()
  } catch (caught) {
    formError.value = caught instanceof ApiError ? caught.message : 'Could not save node'
  } finally {
    busy.value = false
  }
}

async function remove(node: NodeRow): Promise<void> {
  if (!window.confirm(`Delete node "${node.name}"? Projects on it will be unassigned.`)) return
  busy.value = true
  try {
    await api(`/api/v1/ops/nodes/${node.id}`, { method: 'DELETE' })
    selected.value.delete(node.id)
    ui.toast('Node deleted', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  } finally {
    busy.value = false
  }
}

async function bulkDelete(): Promise<void> {
  if (!selected.value.size) return
  if (!window.confirm(`Delete ${selected.value.size} selected node(s)?`)) return
  busy.value = true
  try {
    for (const id of [...selected.value]) {
      await api(`/api/v1/ops/nodes/${id}`, { method: 'DELETE' })
    }
    ui.toast('Selected nodes deleted', 'ok')
    selected.value = new Set()
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Bulk delete failed', 'error')
  } finally {
    busy.value = false
  }
}

async function setStatus(node: NodeRow, event: Event): Promise<void> {
  const status = (event.target as HTMLSelectElement).value
  busy.value = true
  try {
    await api(`/api/v1/ops/nodes/${node.id}`, { method: 'PATCH', body: { status } })
    ui.toast(`Node marked ${status}`, 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Update failed', 'error')
  } finally {
    busy.value = false
  }
}

function toggle(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
function toggleAll(): void {
  selected.value = allSelected.value ? new Set() : new Set(nodes.value.map((node) => node.id))
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Nodes &amp; Runtime Daemon</h1>
        <p>Manage the node fleet and the maleod host daemon that runs containers, PHP-FPM and cgroup quotas.</p>
      </div>
      <div class="page-head__actions">
        <MButton v-if="selected.size" size="sm" variant="danger" :loading="busy" @click="bulkDelete">
          <template #icon><Trash2 :size="14" /></template> Delete ({{ selected.size }})
        </MButton>
        <MButton size="sm" variant="ghost" :loading="loading" @click="load">
          <RefreshCw :size="14" /> Refresh
        </MButton>
        <MButton size="sm" @click="openAdd">
          <template #icon><Plus :size="15" /></template> Add node
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="Nodes" :value="nodes.length" tone="blue" :hint="`${nodes.filter((n) => n.status === 'online').length} online`" />
      <MStat
        label="maleod"
        :value="daemon?.connected ? 'connected' : 'offline'"
        :tone="daemon?.connected ? 'blue' : 'default'"
        :hint="daemon?.version ? `v${daemon.version}` : 'not connected'"
      />
      <MStat label="Units" :value="units.length" tone="gold" hint="runtime units" />
      <MStat label="Latency" :value="daemon?.latencyMs != null ? `${daemon.latencyMs}ms` : '—'" hint="daemon ping" />
    </div>

    <MCard title="Runtime daemon" :subtitle="daemon?.transport ?? 'unix-jsonrpc'">
      <div v-if="daemon?.connected" class="row" style="gap: 8px; flex-wrap: wrap">
        <MPill status="active" label="connected" />
        <span class="mono small">socket: {{ daemon.socket }}</span>
        <span v-if="daemon.version" class="mono small">version: {{ daemon.version }}</span>
      </div>
      <div v-else class="alert alert--warn">
        <ServerCog :size="15" />
        <span>
          maleod offline ({{ daemon?.error ?? 'unreachable' }}).
          <span class="mono small" style="display:block;margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(11,94,215,0.08)">
            sudo bash infra/install/connect-maleod.sh
          </span>
        </span>
      </div>
    </MCard>

    <MCard title="Nodes" subtitle="Select rows for bulk actions" flush>
      <div class="table-wrap">
        <table class="lg">
          <thead>
            <tr>
              <th style="width: 34px"><input type="checkbox" :checked="allSelected" @change="toggleAll" aria-label="Select all" /></th>
              <th>Name</th><th>Status</th><th>Role</th><th>Region</th><th>CPU</th><th>RAM</th><th>Capacity</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="node in nodes" :key="node.id" :class="{ 'row-selected': selected.has(node.id) }">
              <td data-label=""><input type="checkbox" :checked="selected.has(node.id)" @change="toggle(node.id)" aria-label="Select row" /></td>
              <td data-label="Name"><span class="small strong">{{ node.name }}</span><div class="tiny faint mono">{{ node.address }}</div></td>
              <td data-label="Status">
                <select class="select select--sm" :value="node.status" :disabled="busy" @change="setStatus(node, $event)">
                  <option value="online">online</option><option value="degraded">degraded</option><option value="offline">offline</option><option value="unknown">unknown</option>
                </select>
              </td>
              <td data-label="Role"><span class="chip">{{ node.role }}</span></td>
              <td data-label="Region"><span class="mono tiny">{{ node.region }}</span></td>
              <td data-label="CPU"><span class="mono tiny">{{ node.live ? node.live.cpuPercent + '%' : '—' }}</span></td>
              <td data-label="RAM"><span class="mono tiny">{{ node.live ? node.live.memUsedMb + ' / ' + node.live.memTotalMb + ' MB' : '—' }}</span></td>
              <td data-label="Capacity"><span class="mono tiny">{{ node.capacity_vcpu }} vCPU · {{ node.capacity_ram_mb }} MB</span></td>
              <td data-label="Actions">
                <div class="row" style="gap: 4px; justify-content: flex-end">
                  <MButton size="sm" variant="ghost" @click="openEdit(node)"><Pencil :size="13" /></MButton>
                  <MButton size="sm" variant="ghost" @click="remove(node)"><Trash2 :size="13" /></MButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <MEmpty v-if="!loading && !nodes.length" compact title="No nodes" description="Add a runtime node to run workloads.">
        <template #action><MButton size="sm" @click="openAdd">Add node</MButton></template>
      </MEmpty>
    </MCard>

    <MCard title="Runtime units" subtitle="Containers/processes managed by maleod" flush>
      <div class="table-wrap">
        <table class="lg">
          <thead><tr><th>Unit</th><th>Status</th></tr></thead>
          <tbody>
            <tr v-for="unit in units" :key="String(unit.unit)">
              <td data-label="Unit"><span class="mono small">{{ unit.unit }}</span></td>
              <td data-label="Status"><MPill :status="unit.status === 'running' ? 'active' : 'draft'" :label="String(unit.status ?? 'unknown')" /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <MEmpty v-if="!loading && !units.length" compact title="No units" :description="daemon?.connected ? 'No runtime units are running.' : 'Connect maleod to see units.'" />
    </MCard>

    <MSheet :open="open" :title="editing ? 'Edit node' : 'Add node'" @close="open = false">
      <div class="stack-sm">
        <MField label="Name" for-id="node-name"><input id="node-name" v-model="form.name" class="input" placeholder="node-id-1" /></MField>
        <MField label="Address" for-id="node-address" hint="Hostname or IP, or local for this host"><input id="node-address" v-model="form.address" class="input mono" placeholder="local" /></MField>
        <div class="grid grid-2">
          <MField label="Region" for-id="node-region"><input id="node-region" v-model="form.region" class="input mono" /></MField>
          <MField label="Role" for-id="node-role">
            <select id="node-role" v-model="form.role" class="select">
              <option value="runtime">runtime</option><option value="build">build</option><option value="edge">edge</option><option value="db">db</option>
            </select>
          </MField>
          <MField label="Capacity vCPU" for-id="node-vcpu"><input id="node-vcpu" v-model.number="form.capacityVcpu" type="number" class="input" /></MField>
          <MField label="Capacity RAM (MB)" for-id="node-ram"><input id="node-ram" v-model.number="form.capacityRamMb" type="number" class="input" /></MField>
        </div>
        <MField v-if="editing" label="Status" for-id="node-status">
          <select id="node-status" v-model="form.status" class="select">
            <option value="online">online</option><option value="degraded">degraded</option><option value="offline">offline</option><option value="unknown">unknown</option>
          </select>
        </MField>
        <p v-if="formError" class="alert alert--error">{{ formError }}</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="open = false">Cancel</MButton>
        <MButton :loading="busy" @click="save">{{ editing ? 'Save' : 'Add' }}</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.grid.grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.row-selected { background: rgba(11, 94, 215, 0.07); }
.select--sm { padding: 4px 6px; font-size: 12px; }
</style>