<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowUpRight,
  Boxes,
  Cpu,
  Globe,
  Layers,
  Plus,
  RefreshCw,
  Rocket,
  Server,
  Sparkles,
  TriangleAlert,
} from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSparkline from '@maleo/ui/components/MSparkline.vue'
import { api, ApiError } from '../api.ts'
import { FRAMEWORK_LABELS, SUPPORTED_FRAMEWORKS } from '@maleo/shared-types'
import { money, percent, timeAgo } from '../format.ts'
import { useAuth, useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Project {
  id: string
  name: string
  slug: string
  framework: string
  status: string
  active_deployment_id: string | null
  primaryHostname: string | null
  latestDeployment: { id: string; status: string; created_at: string; environment: string } | null
  created_at: string
}

interface Plan {
  code: string
  name: string
  vcpu: number
  ram_mb: number
  disk_gb: number
  max_projects: number
  max_domains: number
  max_databases: number
  build_priority: string
}

interface Sample {
  at: number
  cpuPercent: number
  memUsedMb: number
  memTotalMb: number
  load1: number
  diskUsedGb: number
  diskTotalGb: number
  netRxKbps: number
  netTxKbps: number
  requestsPerSec: number
  p95LatencyMs: number
  processRssMb: number
}

const router = useRouter()
const auth = useAuth()
const ui = useUi()

const loading = ref(true)
const error = ref('')
const projects = ref<Project[]>([])
const plan = ref<Plan | null>(null)
const usage = ref({ projects: 0, domains: 0, databases: 0 })
const deployments = ref<{ status: string; total: number }[]>([])
const subscription = ref<{ plan_code: string; status: string; period_end: string } | null>(null)
const invoice = ref<{ id: string; number: string; amount_idr: number; status: string; created_at: string } | null>(null)
const latest = ref<Sample | null>(null)
const history = ref<Sample[]>([])
const capabilities = ref<{ maleod: { connected: boolean }; gungnir: { configured: boolean } } | null>(null)
const platformStats = ref<{ gungnirRoutes: number; projects: number; gungnirfileHash: string } | null>(null)

const createOpen = ref(false)
const newName = ref('')
const newFramework = ref<string>('autodetect')
const newRepo = ref('')
const creating = ref(false)
const createError = ref('')

let stream: EventSource | null = null

const cpuValues = computed(() => history.value.map((sample) => sample.cpuPercent))
const memValues = computed(() => history.value.map((sample) => sample.memUsedMb))
const rpsValues = computed(() => history.value.map((sample) => sample.requestsPerSec))
const recentDeployments = computed(() =>
  projects.value
    .filter((project) => project.latestDeployment)
    .sort((a, b) => (b.latestDeployment!.created_at > a.latestDeployment!.created_at ? 1 : -1))
    .slice(0, 5),
)

const memPercent = computed(() =>
  latest.value ? Math.round((latest.value.memUsedMb / Math.max(1, latest.value.memTotalMb)) * 100) : 0,
)
const diskPercent = computed(() =>
  latest.value ? Math.round((latest.value.diskUsedGb / Math.max(0.1, latest.value.diskTotalGb)) * 100) : 0,
)
const projectPercent = computed(() =>
  plan.value && plan.value.max_projects > 0
    ? Math.min(100, Math.round((usage.value.projects / plan.value.max_projects) * 100))
    : 8,
)
const deploymentTotal = computed(() => deployments.value.reduce((sum, row) => sum + row.total, 0))
const deploymentReady = computed(() => deployments.value.find((row) => row.status === 'ready')?.total ?? 0)

const frameworks = SUPPORTED_FRAMEWORKS.map((code) => ({ code, label: FRAMEWORK_LABELS[code] }))
const frameworkOptions = [{ code: 'autodetect', label: 'Auto-detect (recommended)' }, ...frameworks, { code: 'other', label: 'Other / custom…' }]

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const [projectResult, metrics, billing, meta] = await Promise.all([
      api<{ projects: Project[]; plan: Plan; usage: { projects: number; domains: number; databases: number } }>(
        '/api/v1/projects',
      ),
      api<{
        latest: Sample
        history: Sample[]
        platform: { deployments: { status: string; total: number }[]; gungnirRoutes: number; projects: number; gungnirfileHash: string }
      }>('/api/v1/observability/metrics'),
      api<{
        subscription: { plan_code: string; status: string; period_end: string } | null
        invoices: { id: string; number: string; amount_idr: number; status: string; created_at: string }[]
      }>('/api/v1/billing/overview'),
      api<{ capabilities: { maleod: { connected: boolean }; gungnir: { configured: boolean } } }>('/api/v1/meta'),
    ])
    projects.value = projectResult.projects
    plan.value = projectResult.plan
    usage.value = projectResult.usage
    latest.value = metrics.latest
    history.value = metrics.history.slice(-60)
    deployments.value = metrics.platform.deployments
    platformStats.value = {
      gungnirRoutes: metrics.platform.gungnirRoutes,
      projects: metrics.platform.projects,
      gungnirfileHash: metrics.platform.gungnirfileHash,
    }
    subscription.value = billing.subscription
    invoice.value = billing.invoices[0] ?? null
    capabilities.value = meta.capabilities
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the workspace'
  } finally {
    loading.value = false
  }
}

function connectStream(): void {
  if (stream) stream.close()
  stream = new EventSource('/api/v1/observability/stream')
  stream.onmessage = (event) => {
    try {
      const sample = JSON.parse(event.data) as Sample
      latest.value = sample
      history.value = [...history.value, sample].slice(-60)
    } catch {
      /* malformed frame */
    }
  }
  stream.onerror = () => {
    stream?.close()
    stream = null
  }
}

async function createProject(): Promise<void> {
  if (newName.value.trim().length < 2) return
  creating.value = true
  createError.value = ''
  try {
    const body: Record<string, unknown> = { name: newName.value.trim(), framework: newFramework.value }
    if (newFramework.value === 'other') body.customFramework = 'custom'
    if (newRepo.value.trim()) body.repository = newRepo.value.trim()
    const result = await api<{ project: Project }>('/api/v1/projects', { body })
    createOpen.value = false
    newName.value = ''
    newRepo.value = ''
    ui.toast('Project created', 'ok')
    await router.push(`/projects/${result.project.id}`)
  } catch (caught) {
    createError.value = caught instanceof ApiError ? caught.message : 'Could not create the project'
  } finally {
    creating.value = false
  }
}

onMounted(async () => {
  await load()
  connectStream()
})
onBeforeUnmount(() => stream?.close())
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Welcome back, {{ auth.user?.name?.split(' ')[0] }}</h1>
        <p>Live state of your projects, edge routes and resource quota — straight from the control plane.</p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
        <MButton size="sm" @click="createOpen = true">
          <template #icon><Plus :size="15" /></template>
          New project
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div v-if="capabilities && !capabilities.maleod.connected" class="alert alert--warn">
      <TriangleAlert :size="16" style="flex: 0 0 auto; margin-top: 1px" />
      <div>
        <strong>Runtime daemon offline.</strong> Gungnir routing, deployments and static artifacts are live; container
        builds, PHP-FPM workers and cgroup quotas need <span class="mono">maleod</span> connected on this node.
        <div class="mono small" style="margin-top: 6px; padding: 8px 10px; border-radius: 8px; background: rgba(11,94,215,0.08)">
          sudo bash infra/install/connect-maleod.sh
        </div>
      </div>
    </div>

    <div class="grid grid-4">
      <MStat
        label="Active projects"
        :value="usage.projects"
        :unit="plan ? `of ${plan.max_projects || '∞'}` : ''"
        :hint="plan ? `${plan.name} plan` : 'Loading plan'"
        tone="blue"
      />
      <MStat
        label="Edge p95"
        :value="latest ? latest.p95LatencyMs : '—'"
        unit="ms"
        :hint="`${platformStats?.gungnirRoutes ?? 0} virtual hosts on Gungnir`"
      />
      <MStat
        label="Deployments"
        :value="deploymentTotal"
        :hint="`${deploymentReady} ready · last 30 days`"
        tone="gold"
      />
      <MStat
        label="Host load"
        :value="latest ? latest.load1 : '—'"
        :hint="latest ? `${latest.cpuPercent}% CPU · ${memPercent}% RAM` : 'Sampling…'"
      />
    </div>

    <div class="split">
      <div class="stack">
        <MCard title="Projects" subtitle="Everything currently attached to this organization" accent="blue">
          <template #actions>
            <RouterLink to="/projects" class="small nowrap" style="font-weight: 620">View all</RouterLink>
          </template>

          <div v-if="loading" class="stack-sm">
            <div class="skeleton" style="height: 64px" />
            <div class="skeleton" style="height: 64px" />
          </div>

          <MEmpty
            v-else-if="!projects.length"
            title="No projects yet"
            description="Scaffold a RuFast API, a Papastro app, or upload a prebuilt static artifact."
          >
            <template #action>
              <MButton size="sm" @click="createOpen = true">
                <template #icon><Plus :size="14" /></template>
                Create your first project
              </MButton>
            </template>
          </MEmpty>

          <div v-else class="project-grid">
            <RouterLink v-for="project in projects" :key="project.id" :to="`/projects/${project.id}`" class="project-tile">
              <div class="row-between">
                <div class="row" style="gap: 9px; min-width: 0">
                  <span class="project-tile__glyph">
                    <Boxes :size="16" />
                  </span>
                  <div style="min-width: 0">
                    <div class="strong truncate">{{ project.name }}</div>
                    <div class="tiny faint truncate mono">{{ project.primaryHostname ?? project.slug }}</div>
                  </div>
                </div>
                <MPill :status="project.latestDeployment?.status ?? 'draft'" />
              </div>
              <div class="row-between" style="margin-top: 12px">
                <span class="chip">{{ project.framework }}</span>
                <span class="tiny faint">
                  {{ project.latestDeployment ? timeAgo(project.latestDeployment.created_at) : 'never deployed' }}
                </span>
              </div>
            </RouterLink>
          </div>
        </MCard>

        <MCard title="Recent deployments" subtitle="Build pipeline output across all projects">
          <MEmpty v-if="!recentDeployments.length" compact title="No deployments yet" description="Push an artifact from the CLI or the project page." />
          <div v-for="project in recentDeployments" :key="project.id" class="list-row">
            <span class="project-tile__glyph" style="width: 32px; height: 32px">
              <Rocket :size="14" />
            </span>
            <div class="grow" style="min-width: 0">
              <div class="strong small truncate">{{ project.name }}</div>
              <div class="tiny faint mono">{{ project.latestDeployment?.id?.slice(-8) }}</div>
            </div>
            <span class="chip neutral">{{ project.latestDeployment?.environment }}</span>
            <MPill :status="project.latestDeployment?.status ?? 'draft'" />
            <span class="tiny faint nowrap">{{ timeAgo(project.latestDeployment?.created_at) }}</span>
          </div>
        </MCard>
      </div>

      <div class="stack">
        <MCard title="Live host telemetry" subtitle="Sampled from this node every 4s" accent="gold">
          <div class="stack-sm">
            <div>
              <div class="row-between">
                <span class="small strong">CPU</span>
                <span class="small mono">{{ latest ? percent(latest.cpuPercent, 1) : '—' }}</span>
              </div>
              <MSparkline :values="cpuValues.length ? cpuValues : [0, 0]" :height="46" label="CPU utilisation" />
            </div>
            <div>
              <div class="row-between">
                <span class="small strong">Memory</span>
                <span class="small mono">
                  {{ latest ? `${latest.memUsedMb} / ${latest.memTotalMb} MB` : '—' }}
                </span>
              </div>
              <MSparkline :values="memValues.length ? memValues : [0, 0]" :height="46" stroke="var(--maleo-gold)" label="Memory usage" />
            </div>
            <div>
              <div class="row-between">
                <span class="small strong">Requests / s</span>
                <span class="small mono">{{ latest ? latest.requestsPerSec : '—' }}</span>
              </div>
              <MSparkline :values="rpsValues.length ? rpsValues : [0, 0]" :height="38" stroke="var(--success)" label="Requests per second" />
            </div>
          </div>
          <hr class="glass-line" style="margin: 14px 0" />
          <div class="grid grid-2" style="gap: 10px">
            <div class="mini-metric">
              <Cpu :size="14" />
              <div>
                <div class="tiny faint">Load 1m</div>
                <div class="strong small mono">{{ latest?.load1 ?? '—' }}</div>
              </div>
            </div>
            <div class="mini-metric">
              <Server :size="14" />
              <div>
                <div class="tiny faint">Disk</div>
                <div class="strong small mono">{{ latest ? `${diskPercent}%` : '—' }}</div>
              </div>
            </div>
            <div class="mini-metric">
              <Layers :size="14" />
              <div>
                <div class="tiny faint">Node RSS</div>
                <div class="strong small mono">{{ latest ? `${latest.processRssMb} MB` : '—' }}</div>
              </div>
            </div>
            <div class="mini-metric">
              <Globe :size="14" />
              <div>
                <div class="tiny faint">Network</div>
                <div class="strong small mono">{{ latest ? `${latest.netRxKbps}↓ ${latest.netTxKbps}↑` : '—' }}</div>
              </div>
            </div>
          </div>
        </MCard>

        <MCard title="Quota" subtitle="Enforced per organization">
          <div class="stack-sm">
            <div>
              <div class="row-between small">
                <span>Projects</span>
                <span class="mono">{{ usage.projects }} / {{ plan?.max_projects || '∞' }}</span>
              </div>
              <div class="meter" style="margin-top: 6px">
                <span :style="{ width: `${projectPercent}%` }" />
              </div>
            </div>
            <div class="row-between small">
              <span class="muted">vCPU / RAM</span>
              <span class="mono">{{ plan?.vcpu ?? '—' }} / {{ plan ? plan.ram_mb / 1024 : '—' }} GB</span>
            </div>
            <div class="row-between small">
              <span class="muted">NVMe</span>
              <span class="mono">{{ plan?.disk_gb ?? '—' }} GB</span>
            </div>
            <div class="row-between small">
              <span class="muted">Databases</span>
              <span class="mono">{{ usage.databases }} / {{ plan?.max_databases || '∞' }}</span>
            </div>
            <div class="row-between small">
              <span class="muted">Domains</span>
              <span class="mono">{{ usage.domains }} / {{ plan?.max_domains || 'unlimited' }}</span>
            </div>
          </div>
        </MCard>

        <MCard title="Subscription" accent="blue">
          <div class="row-between">
            <div>
              <div class="strong">{{ subscription?.plan_code ?? plan?.name ?? '—' }}</div>
              <div class="tiny faint">renews {{ timeAgo(subscription?.period_end) }}</div>
            </div>
            <MPill :status="subscription?.status ?? 'active'" />
          </div>
          <div v-if="invoice" class="glass-quiet" style="margin-top: 12px; padding: 10px 12px">
            <div class="row-between small">
              <span class="mono">{{ invoice.number }}</span>
              <span class="strong">{{ money(invoice.amount_idr) }}</span>
            </div>
            <div class="row-between tiny faint" style="margin-top: 4px">
              <span>{{ timeAgo(invoice.created_at) }}</span>
              <MPill :status="invoice.status" />
            </div>
          </div>
          <RouterLink to="/billing">
            <MButton variant="secondary" size="sm" block style="margin-top: 12px">
              Manage billing
              <template #icon><ArrowUpRight :size="14" /></template>
            </MButton>
          </RouterLink>
        </MCard>

        <MCard title="Quick start" accent="gold">
          <div class="stack-sm">
            <button class="quick" type="button" @click="newFramework = 'rufast'; createOpen = true">
              <span class="quick__icon"><Sparkles :size="15" /></span>
              <span class="grow">
                <strong class="small">RuFast starter</strong>
                <span class="tiny faint">Rust API with cargo cache</span>
              </span>
              <Plus :size="14" />
            </button>
            <button class="quick" type="button" @click="newFramework = 'papastro'; createOpen = true">
              <span class="quick__icon"><Sparkles :size="15" /></span>
              <span class="grow">
                <strong class="small">Papastro starter</strong>
                <span class="tiny faint">PHP + OPcache tuning</span>
              </span>
              <Plus :size="14" />
            </button>
            <div class="quick" style="cursor: default">
              <span class="quick__icon"><Rocket :size="15" /></span>
              <span class="grow">
                <strong class="small">CLI deploy</strong>
                <span class="tiny faint mono">maleo deploy --prod</span>
              </span>
            </div>
          </div>
        </MCard>
      </div>
    </div>

    <MSheet :open="createOpen" title="New project" subtitle="Choose a runtime — detection adapts on the first deploy" @close="createOpen = false">
      <div class="stack-sm">
        <MField label="Project name" for-id="pname">
          <input id="pname" v-model="newName" class="input" placeholder="api-production" @keyup.enter="createProject" />
        </MField>
        <MField label="Framework" for-id="pfw" hint="Auto-detect inspects the first artifact; RuFast and Papastro get priority caching">
          <select id="pfw" v-model="newFramework" class="select">
            <option v-for="framework in frameworkOptions" :key="framework.code" :value="framework.code">
              {{ framework.label }}
            </option>
          </select>
        </MField>
        <MField label="Git repository (optional)" for-id="prepo" hint="Files are imported automatically from the default branch">
          <input id="prepo" v-model="newRepo" class="input mono" placeholder="kangpcode/checkout-api" />
        </MField>
        <p v-if="createError" class="alert alert--error">{{ createError }}</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="createOpen = false">Cancel</MButton>
        <MButton :loading="creating" :disabled="newName.trim().length < 2" @click="createProject">Create project</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.project-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(228px, 1fr));
  gap: 10px;
}

.project-tile {
  display: block;
  padding: 13px;
  border-radius: var(--r-md);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
  color: var(--ink);
  transition:
    transform var(--dur-fast) var(--ease),
    box-shadow var(--dur-fast) var(--ease),
    border-color var(--dur-fast) var(--ease);
}

.project-tile:hover {
  transform: translateY(-2px);
  border-color: rgba(11, 94, 215, 0.28);
  box-shadow: var(--shadow-md);
  color: var(--ink);
}

.project-tile__glyph {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 10px;
  display: grid;
  place-items: center;
  color: var(--maleo-blue);
  background: var(--maleo-blue-soft);
}

.mini-metric {
  display: flex;
  gap: 9px;
  align-items: center;
  padding: 9px 11px;
  border-radius: var(--r-sm);
  background: var(--glass-quiet);
  border: 1px solid var(--glass-hairline);
  color: var(--maleo-blue);
}

.quick {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  text-align: left;
  padding: 11px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-quiet);
  color: var(--ink);
  font-family: inherit;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-swift);
}
.quick:hover {
  border-color: rgba(11, 94, 215, 0.28);
}
.quick__icon {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  background: var(--maleo-gold-soft);
  color: var(--maleo-gold-deep);
  flex: 0 0 auto;
}

.quick span.grow {
  display: flex;
  flex-direction: column;
  line-height: 1.35;
}

@media (max-width: 760px) {
  .grid.grid-4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
