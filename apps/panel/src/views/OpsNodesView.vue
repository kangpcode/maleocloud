<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RefreshCw, ServerCog } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Daemon {
  connected: boolean
  transport: string
  socket: string
  latencyMs?: number
  version?: string
  error?: string
}
interface NodeRow {
  id: string
  name: string
  status: string
  region: string | null
  cpu_percent: number | null
  mem_used_mb: number | null
  mem_total_mb: number | null
  disk_used_gb: number | null
  disk_total_gb: number | null
  created_at: string
}
interface Unit {
  unit: string
  status?: string
  [key: string]: unknown
}
interface Payload {
  daemon: Daemon
  units: Unit[]
  nodes: NodeRow[]
  nodeCount: number
  onlineNodes: number
}

const ui = useUi()
const data = ref<Payload | null>(null)
const loading = ref(true)
const error = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    data.value = await api<Payload>('/api/v1/ops/daemon')
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load daemon status'
  } finally {
    loading.value = false
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Nodes &amp; Runtime Daemon</h1>
        <p>Node fleet health and the maleod host daemon that runs containers, PHP-FPM and cgroup quotas.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" variant="ghost" :loading="loading" @click="load">
          <RefreshCw :size="14" /> Refresh
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="Nodes" :value="data?.nodeCount ?? 0" tone="blue" :hint="`${data?.onlineNodes ?? 0} online`" />
      <MStat
        label="maleod"
        :value="data?.daemon.connected ? 'connected' : 'offline'"
        :tone="data?.daemon.connected ? 'blue' : 'default'"
        :hint="data?.daemon.version ? `v${data.daemon.version}` : 'not connected'"
      />
      <MStat label="Units" :value="data?.units.length ?? 0" tone="gold" hint="runtime units" />
      <MStat
        label="Latency"
        :value="data?.daemon.latencyMs != null ? `${data.daemon.latencyMs}ms` : '—'"
        hint="daemon ping"
      />
    </div>

    <MCard title="Runtime daemon" :subtitle="data?.daemon.transport ?? 'unix-jsonrpc'">
      <div v-if="data?.daemon.connected" class="stack-sm">
        <div class="row" style="gap: 8px; flex-wrap: wrap">
          <MPill status="active" label="connected" />
          <span class="mono small">socket: {{ data.daemon.socket }}</span>
          <span v-if="data.daemon.version" class="mono small">version: {{ data.daemon.version }}</span>
        </div>
        <p class="muted small">maleod is reconciling units. Start/stop per project from the project page.</p>
      </div>
      <div v-else class="stack-sm">
        <div class="alert alert--warn">
          <ServerCog :size="15" />
          <span>
            maleod is not reachable ({{ data?.daemon.error ?? 'offline' }}).
            <span class="mono small" style="display:block;margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(11,94,215,0.08)">
              sudo bash infra/install/connect-maleod.sh
            </span>
          </span>
        </div>
      </div>
    </MCard>

    <MCard title="Nodes" subtitle="Registered runtime nodes" flush>
      <div class="table-wrap">
        <table class="lg">
          <thead>
            <tr><th>Name</th><th>Status</th><th>Region</th><th>CPU</th><th>RAM</th><th>Disk</th><th>Added</th></tr>
          </thead>
          <tbody>
            <tr v-for="node in data?.nodes ?? []" :key="node.id">
              <td data-label="Name"><span class="small strong">{{ node.name }}</span></td>
              <td data-label="Status"><MPill :status="node.status === 'online' ? 'active' : 'draft'" /></td>
              <td data-label="Region"><span class="mono tiny">{{ node.region ?? '—' }}</span></td>
              <td data-label="CPU"><span class="mono tiny">{{ node.cpu_percent != null ? node.cpu_percent + '%' : '—' }}</span></td>
              <td data-label="RAM"><span class="mono tiny">{{ node.mem_used_mb != null ? node.mem_used_mb + ' / ' + (node.mem_total_mb ?? '?') + ' MB' : '—' }}</span></td>
              <td data-label="Disk"><span class="mono tiny">{{ node.disk_used_gb != null ? node.disk_used_gb + ' / ' + (node.disk_total_gb ?? '?') + ' GB' : '—' }}</span></td>
              <td data-label="Added"><span class="tiny faint">{{ timeAgo(node.created_at) }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <MEmpty v-if="!loading && !(data?.nodes ?? []).length" compact title="No nodes" description="Register a node to run workloads." />
    </MCard>

    <MCard title="Runtime units" subtitle="Containers/processes managed by maleod" flush>
      <div class="table-wrap">
        <table class="lg">
          <thead><tr><th>Unit</th><th>Status</th></tr></thead>
          <tbody>
            <tr v-for="unit in data?.units ?? []" :key="String(unit.unit)">
              <td data-label="Unit"><span class="mono small">{{ unit.unit }}</span></td>
              <td data-label="Status"><MPill :status="unit.status === 'running' ? 'active' : 'draft'" :label="String(unit.status ?? 'unknown')" /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <MEmpty v-if="!loading && !(data?.units ?? []).length" compact title="No units" :description="data?.daemon.connected ? 'No runtime units are running.' : 'Connect maleod to see units.'" />
    </MCard>
  </div>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
</style>