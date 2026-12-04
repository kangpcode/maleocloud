<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Cpu, RefreshCw, ServerCog } from 'lucide-vue-next'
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

interface ProjectRuntime {
  id: string
  name: string
  slug: string
  framework: string
  status: string
  active_deployment_id: string | null
  language: string | null
  version: string | null
  worker_count: number | null
  profile: string | null
  start_command: string | null
  health_path: string | null
  updated_at: string | null
  configured: boolean
}

interface RuntimeFamily {
  language: string
  label: string
  versions: string[]
  defaultStartCommand: string | null
  defaultPort: number | null
  note: string
}

interface Payload {
  projects: ProjectRuntime[]
  catalog: RuntimeFamily[]
  plan: { name: string; vcpu: number; ram_mb: number }
  maleod: { connected: boolean; socket: string; transport: string }
}

const ui = useUi()
const data = ref<Payload | null>(null)
const loading = ref(true)
const error = ref('')
const saving = ref(false)

const open = ref(false)
const target = ref<ProjectRuntime | null>(null)
const language = ref('rufast')
const version = ref('stable')
const workerCount = ref(1)
const profile = ref<'dev' | 'production' | 'high_concurrency'>('production')
const startCommand = ref('')
const healthPath = ref('/healthz')

const families = computed(() => data.value?.catalog ?? [])
const selectedFamily = computed(() => families.value.find((family) => family.language === language.value))
const configuredCount = computed(() => data.value?.projects.filter((project) => project.configured).length ?? 0)
const workers = computed(() => data.value?.projects.reduce((sum, project) => sum + (project.worker_count ?? 0), 0) ?? 0)

async function load(): Promise<void> {
  loading.value = true
  try {
    data.value = await api<Payload>('/api/v1/runtimes')
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load runtime configuration'
  } finally {
    loading.value = false
  }
}

function edit(project: ProjectRuntime): void {
  target.value = project
  language.value = project.language ?? 'rufast'
  const family = families.value.find((entry) => entry.language === language.value)
  version.value = project.version ?? family?.versions[0] ?? 'stable'
  workerCount.value = project.worker_count ?? 1
  profile.value = (project.profile as typeof profile.value) ?? 'production'
  startCommand.value = project.start_command ?? ''
  healthPath.value = project.health_path ?? '/healthz'
  open.value = true
}

function changeLanguage(): void {
  version.value = selectedFamily.value?.versions[0] ?? 'stable'
  startCommand.value = selectedFamily.value?.defaultStartCommand ?? ''
}

async function save(): Promise<void> {
  if (!target.value) return
  saving.value = true
  try {
    const result = await api<{ applied: boolean; note: string }>(`/api/v1/projects/${target.value.id}/runtime`, {
      method: 'PUT',
      body: {
        language: language.value,
        version: version.value,
        workerCount: workerCount.value,
        profile: profile.value,
        ...(startCommand.value.trim() ? { startCommand: startCommand.value.trim() } : {}),
        healthPath: healthPath.value.trim() || '/healthz',
      },
    })
    ui.toast(result.applied ? 'Runtime configuration applied' : 'Runtime configuration stored', result.applied ? 'ok' : 'info')
    open.value = false
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not save the runtime', 'error')
  } finally {
    saving.value = false
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Runtimes &amp; Languages</h1>
        <p>
          Pin the language version, worker count and process profile per project. Buildpacks apply it on the next
          deployment; maleod starts the unit on a runtime node.
        </p>
      </div>
      <div class="page-head__actions">
        <RouterLink to="/ops/nodes">
          <MButton size="sm" variant="ghost"><template #icon><ServerCog :size="14" /></template> Nodes &amp; Daemon</MButton>
        </RouterLink>
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-else-if="data && !data.maleod.connected" class="alert alert--warn">
      <ServerCog :size="15" />
      <span>
        maleod is not reachable on this host (<span class="mono">{{ data.maleod.socket }}</span>). Configuration is stored
        and audited; units start only after the daemon is attached to a runtime node.
        <span class="mono small" style="display: block; margin-top: 6px; padding: 6px 8px; border-radius: 8px; background: rgba(11,94,215,0.08)">
          sudo bash infra/install/connect-maleod.sh
        </span>
      </span>
    </p>

    <div class="grid grid-4">
      <MStat label="Projects" :value="data?.projects.length ?? 0" hint="in this organization" />
      <MStat label="Runtime pinned" :value="configuredCount" tone="blue" hint="explicit language + version" />
      <MStat label="Workers" :value="workers" tone="gold" hint="queue/process workers requested" />
      <MStat
        label="maleod"
        :value="data?.maleod.connected ? 'connected' : 'offline'"
        :hint="data?.maleod.transport ?? 'unix-jsonrpc'"
      />
    </div>

    <MCard title="Project runtimes" subtitle="First-class RuFast and Papastro profiles are optimised by the buildpacks" flush>
      <MEmpty v-if="!loading && !data?.projects.length" title="No projects yet" description="Create a project to pin a runtime for it." />
      <div v-else class="table-wrap">
        <table class="lg">
          <thead>
            <tr>
              <th>Project</th>
              <th>Runtime</th>
              <th>Workers</th>
              <th>Profile</th>
              <th>Start command</th>
              <th>Updated</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="project in data?.projects ?? []" :key="project.id">
              <td data-label="Project">
                <div class="strong">{{ project.name }}</div>
                <div class="tiny faint mono">{{ project.slug }} · {{ project.framework }}</div>
              </td>
              <td data-label="Runtime">
                <template v-if="project.configured">
                  <span class="chip">{{ project.language }}</span>
                  <span class="tiny faint mono" style="margin-left: 6px">{{ project.version }}</span>
                </template>
                <span v-else class="chip neutral">not pinned</span>
              </td>
              <td data-label="Workers"><span class="mono small">{{ project.worker_count ?? '—' }}</span></td>
              <td data-label="Profile">
                <MPill v-if="project.profile" :status="project.profile === 'dev' ? 'draft' : 'active'" :label="project.profile" />
                <span v-else class="faint small">—</span>
              </td>
              <td data-label="Start command"><span class="mono tiny">{{ project.start_command ?? '—' }}</span></td>
              <td data-label="Updated"><span class="tiny faint">{{ project.updated_at ? timeAgo(project.updated_at) : '—' }}</span></td>
              <td data-label="">
                <MButton size="sm" variant="ghost" @click="edit(project)">
                  <template #icon><Cpu :size="13" /></template>
                  Configure
                </MButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MCard title="Available runtimes" subtitle="Version matrix understood by the native buildpacks">
      <div class="grid grid-2">
        <div v-for="family in families" :key="family.language" class="runtime-row">
          <div class="row-between">
            <strong class="small">{{ family.label }}</strong>
            <span class="chip neutral mono">{{ family.language }}</span>
          </div>
          <div class="row wrap" style="gap: 6px; margin: 8px 0">
            <span v-for="ver in family.versions" :key="ver" class="chip">{{ ver }}</span>
          </div>
          <p class="tiny faint">{{ family.note }}</p>
        </div>
      </div>
    </MCard>

    <MSheet :open="open" title="Runtime configuration" :subtitle="target?.name ?? ''" @close="open = false">
      <div class="stack-sm">
        <MField label="Language / runtime" for-id="language">
          <select id="language" v-model="language" class="select" @change="changeLanguage">
            <option v-for="family in families" :key="family.language" :value="family.language">{{ family.label }}</option>
          </select>
        </MField>
        <MField label="Version" for-id="version" :hint="selectedFamily?.note">
          <select id="version" v-model="version" class="select">
            <option v-for="ver in selectedFamily?.versions ?? []" :key="ver" :value="ver">{{ ver }}</option>
          </select>
        </MField>
        <div class="grid grid-2">
          <MField label="Workers" for-id="workers" hint="Queue/process workers inside the cgroup">
            <input id="workers" v-model.number="workerCount" class="input" type="number" min="1" max="16" />
          </MField>
          <MField label="Profile" for-id="profile">
            <select id="profile" v-model="profile" class="select">
              <option value="dev">dev</option>
              <option value="production">production</option>
              <option value="high_concurrency">high_concurrency</option>
            </select>
          </MField>
        </div>
        <MField label="Start command" for-id="start" hint="Defaults come from the buildpack plan for the runtime">
          <input id="start" v-model="startCommand" class="input mono" placeholder="./target/release/app" />
        </MField>
        <MField label="Health path" for-id="health" hint="Probed before Gungnir cuts traffic over">
          <input id="health" v-model="healthPath" class="input mono" placeholder="/healthz" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="open = false">Cancel</MButton>
        <MButton :loading="saving" @click="save">Save runtime</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.runtime-row {
  padding: 14px;
  border-radius: var(--r-md);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
}
</style>
