<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Download, RefreshCw, Rocket, ServerCog } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MField from '@maleo/ui/components/MField.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { FRAMEWORK_LABELS, type Framework } from '@maleo/shared-types'
import { api, ApiError } from '../api.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Starter {
  code: string
  name: string
  framework: string
  tagline: string
  description: string
  category: string
  firstClass: boolean
  runtime: { language: string; version: string; startCommand: string | null; port: number | null } | null
  fileCount: number
  installedInOrganization: number
}

interface Payload {
  starters: Starter[]
  plan: { name: string; max_projects: number }
  usage: { projects: number }
  maleod: { connected: boolean }
}

interface InstallResult {
  project: { id: string; name: string }
  deployment: { id: string }
  previewPath: string
}

interface CatalogFamily {
  language: string
  label: string
  versions: string[]
  note: string
  source: string
}
interface Catalog {
  source: string
  count: number
  families: CatalogFamily[]
}

const router = useRouter()
const ui = useUi()
const data = ref<Payload | null>(null)
const catalog = ref<Catalog | null>(null)
const loading = ref(true)
const error = ref('')
const busy = ref('')
const filter = ref<'all' | 'first-class' | 'static' | 'web' | 'systems'>('all')

const installOpen = ref(false)
const target = ref<Starter | null>(null)
const projectName = ref('')
const installing = ref(false)
const installError = ref('')

const filtered = computed(() => {
  const starters = data.value?.starters ?? []
  return filter.value === 'all' ? starters : starters.filter((starter) => starter.category === filter.value)
})

const limitReached = computed(() => {
  const plan = data.value?.plan
  const usage = data.value?.usage
  return Boolean(plan && plan.max_projects > 0 && usage && usage.projects >= plan.max_projects)
})

function frameworkLabel(code: string): string {
  return FRAMEWORK_LABELS[code as Framework] ?? code
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const [marketplace, upstream] = await Promise.all([
      api<Payload>('/api/v1/marketplace'),
      api<Catalog>('/api/v1/system/catalog').catch(() => null),
    ])
    data.value = marketplace
    catalog.value = upstream
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the marketplace'
  } finally {
    loading.value = false
  }
}

function openInstall(starter: Starter): void {
  target.value = starter
  projectName.value = starter.name
  installError.value = ''
  installOpen.value = true
}

async function install(): Promise<void> {
  if (!target.value || projectName.value.trim().length < 2) return
  installing.value = true
  installError.value = ''
  busy.value = target.value.code
  try {
    const result = await api<InstallResult>(`/api/v1/marketplace/${target.value.code}/deploy`, {
      body: { name: projectName.value.trim() },
    })
    installOpen.value = false
    ui.toast(`${target.value.name} installed — production deployment is live`, 'ok')
    await router.push(`/projects/${result.project.id}`)
  } catch (caught) {
    installError.value = caught instanceof ApiError ? caught.message : 'Install failed'
  } finally {
    installing.value = false
    busy.value = ''
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Marketplace</h1>
        <p>
          One-click starters install real projects: a production deployment is created, bound to a route and cut over in
          Gungnir. Server runtimes hand off to maleod for build and supervision.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-else-if="limitReached" class="alert alert--warn">
      The {{ data?.plan.name }} plan allows {{ data?.plan.max_projects }} projects. Upgrade in Billing before installing
      another starter.
    </p>
    <p v-else-if="data && !data.maleod.connected" class="alert alert--info">
      <ServerCog :size="15" />
      <span>Static starters go live immediately. Server runtimes (RuFast, Papastro, Node, Go) start once maleod is attached.</span>
    </p>

    <div class="tabs">
      <button
        v-for="option in ['all', 'first-class', 'static', 'web', 'systems'] as const"
        :key="option"
        class="tab"
        :class="{ active: filter === option }"
        type="button"
        @click="filter = option"
      >
        {{ option === 'all' ? 'All starters' : option.replace('-', ' ') }}
      </button>
    </div>

    <MEmpty v-if="!loading && !filtered.length" title="No starters in this category" description="Switch the filter to see the full catalog." />

    <div class="grid grid-3">
      <MCard v-for="starter in filtered" :key="starter.code" :accent="starter.firstClass ? 'blue' : 'none'">
        <div class="stack-sm">
          <div class="row-between">
            <span class="chip">{{ frameworkLabel(starter.framework) }}</span>
            <span v-if="starter.firstClass" class="chip gold">first-class</span>
          </div>
          <div>
            <h3>{{ starter.name }}</h3>
            <p class="tiny faint mono">{{ starter.code }}</p>
          </div>
          <p class="small muted">{{ starter.tagline }}</p>
          <p class="tiny faint">{{ starter.description }}</p>
          <div class="row wrap" style="gap: 6px">
            <span v-if="starter.runtime" class="chip neutral">
              {{ starter.runtime.language }} {{ starter.runtime.version }}
            </span>
            <span class="chip neutral">{{ starter.fileCount }} files</span>
            <span v-if="starter.installedInOrganization" class="chip">
              {{ starter.installedInOrganization }} in org
            </span>
          </div>
        </div>
        <template #footer>
          <div class="row-between">
            <span class="tiny faint">{{ starter.runtime?.startCommand ?? 'static output' }}</span>
            <MButton size="sm" :loading="busy === starter.code" :disabled="limitReached" @click="openInstall(starter)">
              <template #icon><Download :size="13" /></template>
              Install
            </MButton>
          </div>
        </template>
      </MCard>
    </div>

    <MCard
      v-if="catalog && catalog.count"
      title="Upstream runtime catalog"
      :subtitle="`${catalog.count} modules · ${catalog.source}`"
    >
      <div class="row wrap" style="gap: 6px">
        <span v-for="family in catalog.families" :key="family.language" class="chip neutral" :title="family.versions.join(', ')">
          {{ family.label }}<span class="tiny faint"> · {{ family.versions[0] }}</span>
        </span>
      </div>
    </MCard>

    <MSheet :open="installOpen" :title="`Install ${target?.name ?? ''}`" subtitle="Creates a project and a production deployment" @close="installOpen = false">
      <div class="stack-sm">
        <div class="glass-quiet" style="padding: 12px 14px">
          <div class="row-between">
            <span class="tiny faint">Framework</span>
            <span class="chip">{{ target ? frameworkLabel(target.framework) : '—' }}</span>
          </div>
          <div class="row-between" style="margin-top: 6px">
            <span class="tiny faint">Runtime</span>
            <span class="mono tiny">
              {{ target?.runtime ? `${target.runtime.language} ${target.runtime.version}` : 'static' }}
            </span>
          </div>
        </div>
        <MField label="Project name" for-id="starter-name" hint="A route <slug>-<org>.maleo.app is created">
          <input id="starter-name" v-model="projectName" class="input" @keyup.enter="install" />
        </MField>
        <p v-if="installError" class="alert alert--error">{{ installError }}</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="installOpen = false">Cancel</MButton>
        <MButton :loading="installing" :disabled="projectName.trim().length < 2" @click="install">
          <template #icon><Rocket :size="14" /></template>
          Install starter
        </MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.tab {
  cursor: pointer;
  font-family: inherit;
}

.card-icon {
  color: var(--maleo-blue);
}

@media (min-width: 1181px) {
  .grid-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
