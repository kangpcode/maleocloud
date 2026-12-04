<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AlertTriangle, ArrowRight, CalendarClock, Server } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import MSparkline from '@maleo/ui/components/MSparkline.vue'
import { api, ApiError } from '../api.ts'
import { money, percent, timeAgo } from '../format.ts'
import { useRefresh } from '../refresh.ts'

interface NodeRow {
  id: string
  name: string
  region: string
  address: string
  status: string
  role: string
  live: { cpuPercent: number; memUsedMb: number; memTotalMb: number; diskUsedGb: number; diskTotalGb: number; load1: number; uptimeSec: number } | null
}

interface Payload {
  host: { cpuPercent: number; memUsedMb: number; memTotalMb: number; load1: number; p95LatencyMs: number; requestsPerSec: number }
  nodes: NodeRow[]
  counters: {
    tenants: number
    projects: number
    deployments24h: number
    openIncidents: number
    pendingManual: number
    pendingCommunity: number
  }
  kpis: Record<string, { value: number; unit: string; detail: string }>
  activeShift: { id: string; date: string; status: string; template_name: string; start_time: string; end_time: string; user_name: string; check_in_at: string | null }[]
  tasksByStatus: { status: string; total: number }[]
  incidents: { id: string; title: string; severity: string; status: string; started_at: string }[]
  queueSummary: {
    manual: { id: string; sender_name: string; number: string; amount_idr: number; created_at: string }[]
    community: { id: string; path: string; auto_check_detail: string; org_name: string; created_at: string }[]
  }
}

const data = ref<Payload | null>(null)
const history = ref<number[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const kpiEntries = computed(() => Object.entries(data.value?.kpis ?? {}))
const tasksTotal = computed(() => data.value?.tasksByStatus.reduce((sum, row) => sum + row.total, 0) ?? 0)

async function load(): Promise<void> {
  loading.value = true
  try {
    data.value = await api<Payload>('/api/v1/ops/overview')
    history.value = [...history.value, data.value.host.cpuPercent].slice(-40)
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the operations overview'
  } finally {
    loading.value = false
  }
}

async function checkIn(scheduleId: string): Promise<void> {
  busy.value = true
  try {
    await api('/api/v1/ops/shifts/check-in', { body: { scheduleId } })
    await load()
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Check-in failed'
  } finally {
    busy.value = false
  }
}

async function resolveIncident(id: string): Promise<void> {
  busy.value = true
  try {
    await api(`/api/v1/ops/incidents/${id}/update`, { body: { status: 'resolved', message: 'Resolved from the executive overview' } })
    await load()
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Update failed'
  } finally {
    busy.value = false
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Executive Overview</h1>
        <p>Platform health, revenue, verification queues and who is on shift right now.</p>
      </div>
      <div class="page-head__actions">
        <span class="chip" :class="data?.counters.openIncidents ? 'danger' : 'ok'">
          {{ data?.counters.openIncidents ?? 0 }} open incidents
        </span>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="Tenants" :value="data ? data.counters.tenants : '—'" :hint="data ? `${data.counters.projects} projects` : 'loading'" tone="blue" />
      <MStat label="Deployments 24h" :value="data ? data.counters.deployments24h : '—'" />
      <MStat label="Manual queue" :value="data ? data.counters.pendingManual : '—'" hint="proofs awaiting verification" tone="gold" />
      <MStat label="Community queue" :value="data ? data.counters.pendingCommunity : '—'" hint="applications pending" />
    </div>

    <div class="split">
      <div class="stack">
        <MCard title="Live KPI" subtitle="Computed from invoices, deployments, incidents and the metric collector" accent="blue">
          <div v-if="loading && !data" class="grid grid-3">
            <div v-for="index in 6" :key="index" class="skeleton" style="height: 64px" />
          </div>
          <div v-else class="grid grid-3">
            <div v-for="[code, kpi] in kpiEntries" :key="code" class="kpi">
              <div class="tiny faint">{{ code.replace(/_/g, ' ') }}</div>
              <div class="strong" style="font-size: 1.1rem; font-variant-numeric: tabular-nums">
                {{ kpi.unit === 'idr' ? money(kpi.value) : kpi.unit === 'percent' ? percent(kpi.value, 1) : kpi.value }}
                <span v-if="kpi.unit === 'ms'" class="tiny faint">ms</span>
              </div>
              <div class="tiny faint kpi-detail">{{ kpi.detail }}</div>
            </div>
          </div>
        </MCard>

        <MCard title="Verification queues" subtitle="Real money and real eligibility waiting on a human">
          <div class="grid grid-2">
            <div>
              <div class="row-between" style="margin-bottom: 8px">
                <span class="small strong">Manual transfers</span>
                <RouterLink to="/ops/finance" class="tiny">Open <ArrowRight :size="11" style="vertical-align: -1px" /></RouterLink>
              </div>
              <div v-if="loading && !data" class="skeleton" style="height: 42px" />
              <MEmpty v-else-if="!data?.queueSummary.manual.length" compact title="Queue clear" />
              <div v-for="item in data?.queueSummary.manual ?? []" :key="item.id" class="list-row">
                <div class="grow">
                  <div class="small strong">{{ item.sender_name }}</div>
                  <div class="tiny faint mono">{{ item.number }} · {{ money(item.amount_idr) }}</div>
                </div>
                <span class="tiny faint">{{ timeAgo(item.created_at) }}</span>
              </div>
            </div>
            <div>
              <div class="row-between" style="margin-bottom: 8px">
                <span class="small strong">Community applications</span>
                <RouterLink to="/ops/community" class="tiny">Open <ArrowRight :size="11" style="vertical-align: -1px" /></RouterLink>
              </div>
              <div v-if="loading && !data" class="skeleton" style="height: 42px" />
              <MEmpty v-else-if="!data?.queueSummary.community.length" compact title="Queue clear" />
              <div v-for="item in data?.queueSummary.community ?? []" :key="item.id" class="list-row">
                <div class="grow">
                  <div class="small strong">{{ item.org_name }}</div>
                  <div class="tiny faint truncate">{{ item.auto_check_detail }}</div>
                </div>
                <span class="chip neutral">{{ item.path }}</span>
              </div>
            </div>
          </div>
        </MCard>

        <MCard title="Infrastructure" subtitle="Live node telemetry and maleod status" flush>
          <div v-for="node in data?.nodes ?? []" :key="node.id" class="node-row">
            <Server :size="16" class="muted" />
            <div class="grow" style="min-width: 0">
              <div class="row node-title">
                <span class="small strong">{{ node.name }}</span>
                <MPill :status="node.status" />
                <span class="chip neutral">{{ node.role }}</span>
              </div>
              <div class="tiny faint mono">{{ node.address }} · {{ node.region }}</div>
            </div>
            <div v-if="node.live" class="node-live">
              <span class="mono tiny">{{ percent(node.live.cpuPercent, 1) }} CPU</span>
              <span class="mono tiny">{{ Math.round((node.live.memUsedMb / Math.max(1, node.live.memTotalMb)) * 100) }}% RAM</span>
              <span class="mono tiny">{{ node.live.diskUsedGb }}/{{ node.live.diskTotalGb }} GB</span>
            </div>
          </div>
          <div class="node-row" style="background: var(--maleo-gold-soft)">
            <AlertTriangle :size="15" />
            <div class="grow small">
              <strong>maleod not connected</strong> — container builds and cgroup enforcement are idle on this control-plane host.
            </div>
          </div>
        </MCard>
      </div>

      <div class="stack">
        <MCard title="Active shift" subtitle="Today's roster" accent="gold">
          <div v-if="loading && !data" class="skeleton" style="height: 52px" />
          <MEmpty v-else-if="!data?.activeShift.length" compact title="No shift scheduled" description="Assign the roster in Schedules & Shifts." />
          <div v-for="shift in data?.activeShift ?? []" :key="shift.id" class="list-row">
            <CalendarClock :size="15" class="muted" />
            <div class="grow">
              <div class="row wrap shift-title">
                <span class="small strong">{{ shift.template_name }}</span>
                <span class="small shift-person">{{ shift.user_name }}</span>
              </div>
              <div class="tiny faint mono">{{ shift.start_time }}–{{ shift.end_time }}</div>
            </div>
            <MPill :status="shift.status" />
            <MButton v-if="!shift.check_in_at && shift.status === 'scheduled'" size="sm" variant="secondary" :loading="busy" @click="checkIn(shift.id)">
              Check in
            </MButton>
          </div>
          <RouterLink to="/ops/shifts">
            <MButton size="sm" variant="secondary" block style="margin-top: 10px">Manage roster</MButton>
          </RouterLink>
        </MCard>

        <MCard title="Open incidents" subtitle="Escalated to the on-call engineer">
          <div v-if="loading && !data" class="skeleton" style="height: 40px" />
          <MEmpty v-else-if="!data?.incidents.length" compact title="All clear" />
          <div v-for="incident in data?.incidents ?? []" :key="incident.id" class="list-row">
            <div class="grow">
              <div class="small strong">{{ incident.title }}</div>
              <div class="tiny faint">{{ timeAgo(incident.started_at) }}</div>
            </div>
            <span class="chip danger">{{ incident.severity }}</span>
            <MButton size="sm" variant="ghost" :loading="busy" @click="resolveIncident(incident.id)">Resolve</MButton>
          </div>
        </MCard>

        <MCard title="Workload" subtitle="Task board distribution">
          <div v-for="row in data?.tasksByStatus ?? []" :key="row.status" class="list-row">
            <MPill :status="row.status" />
            <span class="grow" />
            <span class="mono small">{{ row.total }}</span>
          </div>
          <p v-if="!data?.tasksByStatus.length" class="muted small">No tasks yet.</p>
          <div class="row-between" style="margin-top: 10px">
            <span class="tiny faint">{{ tasksTotal }} tasks total</span>
            <RouterLink to="/ops/tasks" class="tiny">Open board <ArrowRight :size="11" style="vertical-align: -1px" /></RouterLink>
          </div>
        </MCard>

        <MCard title="Control-plane load">
          <MSparkline :values="history.length ? history : [0, 0]" :height="60" label="CPU" />
          <div class="row-between tiny faint" style="margin-top: 6px">
            <span>p95 {{ data?.host.p95LatencyMs ?? '—' }} ms</span>
            <span>{{ data?.host.requestsPerSec ?? '—' }} req/s</span>
          </div>
        </MCard>
      </div>
    </div>
  </div>
</template>

<style scoped>
.kpi {
  padding: 11px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-quiet);
  min-width: 0;
}
@media (max-width: 760px) {
  /* Two compact tiles per row instead of four full-width stat cards and seven
     stacked KPI tiles. */
  .grid.grid-4,
  .grid.grid-3 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.kpi-detail {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.node-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}
.node-row > .grow {
  min-width: 0;
  flex: 1 1 220px;
}
.node-row:last-child {
  border-bottom: 0;
}
.node-title {
  flex-wrap: wrap;
  row-gap: 4px;
}
.node-title > .strong {
  min-width: 0;
  overflow-wrap: anywhere;
}
.shift-title {
  gap: 6px;
}
.shift-person {
  font-weight: 500;
  white-space: nowrap;
}
@media (max-width: 760px) {
  /* Stack the assignee under the shift name instead of squeezing the row. */
  .shift-person {
    display: block;
    flex-basis: 100%;
  }
}
.node-live {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  color: var(--ink-muted);
}
</style>
