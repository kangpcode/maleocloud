<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Activity, Cpu, Database, HardDrive, Network, RefreshCw } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import MSparkline from '@maleo/ui/components/MSparkline.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import { api, ApiError } from '../api.ts'
import { bytes, percent } from '../format.ts'
import { useRefresh } from '../refresh.ts'

interface Sample {
  at: number
  cpuPercent: number
  memUsedMb: number
  memTotalMb: number
  load1: number
  nodeUptimeSec: number
  processRssMb: number
  diskUsedGb: number
  diskTotalGb: number
  netRxKbps: number
  netTxKbps: number
  requestsPerSec: number
  p95LatencyMs: number
}

interface Payload {
  latest: Sample
  history: Sample[]
  platform: {
    projects: number
    deployments: { status: string; total: number }[]
    databases: { engine: string; total: number; bytes: number }[]
    gungnirRoutes: number
    gungnirfileHash: string
    region: string
  }
}

const data = ref<Payload | null>(null)
const history = ref<Sample[]>([])
const error = ref('')
const loading = ref(true)
const live = ref(false)
let stream: EventSource | null = null

const latest = computed(() => history.value.at(-1) ?? data.value?.latest ?? null)
const cpu = computed(() => history.value.map((sample) => sample.cpuPercent))
const mem = computed(() => history.value.map((sample) => sample.memUsedMb))
const net = computed(() => history.value.map((sample) => sample.netRxKbps))
const uptime = computed(() => {
  const seconds = latest.value?.nodeUptimeSec ?? 0
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  return `${days}d ${hours}h`
})
const deploymentTotal = computed(() => data.value?.platform.deployments.reduce((sum, row) => sum + row.total, 0) ?? 0)

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<Payload>('/api/v1/observability/metrics')
    data.value = result
    history.value = result.history.slice(-90)
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load metrics'
  } finally {
    loading.value = false
  }
}

function connect(): void {
  stream?.close()
  stream = new EventSource('/api/v1/observability/stream')
  live.value = true
  stream.onmessage = (event) => {
    try {
      history.value = [...history.value, JSON.parse(event.data) as Sample].slice(-90)
    } catch {
      /* ignore malformed frame */
    }
  }
  stream.onerror = () => {
    live.value = false
    stream?.close()
    stream = null
  }
}

onMounted(async () => {
  await load()
  connect()
})
onBeforeUnmount(() => stream?.close())
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Observability</h1>
        <p>Sampled directly from <span class="mono">/proc</span> and the Node runtime every four seconds — no synthetic series.</p>
      </div>
      <div class="page-head__actions">
        <span class="chip" :class="live ? 'ok' : 'neutral'">{{ live ? 'streaming' : 'polling' }}</span>
        <MButton size="sm" variant="secondary" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>Refresh
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="CPU" :value="latest ? percent(latest.cpuPercent, 1) : '—'" :hint="`load ${latest?.load1 ?? '—'}`" tone="blue" />
      <MStat
        label="Memory"
        :value="latest ? `${latest.memUsedMb}` : '—'"
        unit="MB"
        :hint="latest ? `of ${latest.memTotalMb} MB` : ''"
      />
      <MStat label="p95 latency" :value="latest?.p95LatencyMs ?? '—'" unit="ms" hint="rolling control-plane window" tone="gold" />
      <MStat label="Requests / s" :value="latest?.requestsPerSec ?? '—'" :hint="`${data?.platform.projects ?? 0} projects`" />
    </div>

    <div class="grid grid-2">
      <MCard title="CPU utilisation" subtitle="Percent across all cores">
        <MSparkline :values="cpu.length ? cpu : [0, 0]" :height="150" label="CPU history" />
        <div class="row-between tiny faint" style="margin-top: 8px">
          <span>{{ cpu.length }} samples</span>
          <span class="mono">{{ latest ? percent(latest.cpuPercent, 1) : '—' }}</span>
        </div>
      </MCard>
      <MCard title="Memory footprint" subtitle="Host memory in use" accent="gold">
        <MSparkline :values="mem.length ? mem : [0, 0]" :height="150" stroke="var(--maleo-gold)" label="Memory history" />
        <div class="row-between tiny faint" style="margin-top: 8px">
          <span>process RSS {{ latest?.processRssMb ?? '—' }} MB</span>
          <span class="mono">{{ latest ? `${latest.memUsedMb}/${latest.memTotalMb} MB` : '—' }}</span>
        </div>
      </MCard>
    </div>

    <div class="split">
      <MCard title="Network ingress" subtitle="Kilobits per second, loopback excluded">
        <MSparkline :values="net.length ? net : [0, 0]" :height="120" stroke="var(--success)" label="Network history" />
        <div class="grid grid-3" style="margin-top: 14px">
          <div class="mini">
            <Network :size="15" />
            <div><div class="tiny faint">Download</div><div class="strong small mono">{{ latest?.netRxKbps ?? '—' }} kb/s</div></div>
          </div>
          <div class="mini">
            <Activity :size="15" />
            <div><div class="tiny faint">Upload</div><div class="strong small mono">{{ latest?.netTxKbps ?? '—' }} kb/s</div></div>
          </div>
          <div class="mini">
            <HardDrive :size="15" />
            <div>
              <div class="tiny faint">Disk</div>
              <div class="strong small mono">{{ latest?.diskUsedGb ?? '—' }} / {{ latest?.diskTotalGb ?? '—' }} GB</div>
            </div>
          </div>
        </div>
      </MCard>

      <div class="stack">
        <MCard title="Platform" subtitle="Counts read from the control-plane database">
          <div class="stack-sm">
            <div class="row-between small"><span class="muted">Region</span><span class="mono">{{ data?.platform.region }}</span></div>
            <div class="row-between small"><span class="muted">Gungnir routes</span><span class="mono">{{ data?.platform.gungnirRoutes }}</span></div>
            <div class="row-between small"><span class="muted">Gungnirfile</span><span class="mono">{{ data?.platform.gungnirfileHash.slice(0, 10) }}</span></div>
            <div class="row-between small"><span class="muted">Host uptime</span><span class="mono">{{ uptime }}</span></div>
            <div class="row-between small"><span class="muted">Deployments</span><span class="mono">{{ deploymentTotal }}</span></div>
          </div>
        </MCard>

        <MCard title="Build pipeline" subtitle="Deployment status distribution">
          <div v-for="row in data?.platform.deployments ?? []" :key="row.status" class="list-row">
            <MPill :status="row.status" />
            <span class="grow" />
            <span class="mono small">{{ row.total }}</span>
          </div>
          <p v-if="!data?.platform.deployments.length" class="muted small">No deployments recorded yet.</p>
        </MCard>

        <MCard title="Managed databases">
          <div v-for="row in data?.platform.databases ?? []" :key="row.engine" class="list-row">
            <Database :size="14" class="muted" />
            <span class="grow small">{{ row.engine }}</span>
            <span class="mono tiny">{{ row.total }} · {{ bytes(row.bytes) }}</span>
          </div>
          <p v-if="!data?.platform.databases.length" class="muted small">No databases provisioned.</p>
        </MCard>
      </div>
    </div>

    <MCard title="Collector" subtitle="Where these numbers come from">
      <div class="grid grid-3">
        <div class="mini"><Cpu :size="15" /><div><div class="tiny faint">Source</div><div class="small strong">/proc/stat · /proc/meminfo</div></div></div>
        <div class="mini"><Activity :size="15" /><div><div class="tiny faint">Interval</div><div class="small strong">4 000 ms</div></div></div>
        <div class="mini"><HardDrive :size="15" /><div><div class="tiny faint">Buffer</div><div class="small strong">180 samples</div></div></div>
      </div>
    </MCard>
  </div>
</template>

<style scoped>
.mini {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 11px;
  border-radius: var(--r-sm);
  background: var(--glass-quiet);
  border: 1px solid var(--glass-hairline);
  color: var(--maleo-blue);
}
.mini > div {
  line-height: 1.3;
}
</style>
