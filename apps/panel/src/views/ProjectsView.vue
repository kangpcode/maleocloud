<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Search, SlidersHorizontal } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { FRAMEWORK_LABELS, SUPPORTED_FRAMEWORKS, FRAMEWORK_AUTO, FRAMEWORK_OTHER } from '@maleo/shared-types'
import { timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Project {
  id: string
  name: string
  slug: string
  framework: string
  status: string
  repository: string | null
  primaryHostname: string | null
  latestDeployment: { id: string; status: string; created_at: string; environment: string } | null
  created_at: string
}

interface Plan {
  name: string
  max_projects: number
  build_priority: string
}

const router = useRouter()
const ui = useUi()

const projects = ref<Project[]>([])
const plan = ref<Plan | null>(null)
const usage = ref({ projects: 0 })
const loading = ref(true)
const error = ref('')
const query = ref('')
const frameworkFilter = ref('all')

const createOpen = ref(false)
const name = ref('')
const framework = ref<string>(FRAMEWORK_AUTO)
const customFramework = ref('')
const repository = ref('')
const creating = ref(false)
const createError = ref('')

const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  return projects.value.filter((project) => {
    if (frameworkFilter.value !== 'all' && project.framework !== frameworkFilter.value) return false
    if (!term) return true
    return [project.name, project.slug, project.framework, project.primaryHostname ?? '']
      .join(' ')
      .toLowerCase()
      .includes(term)
  })
})

const limitReached = computed(() => Boolean(plan.value && plan.value.max_projects > 0 && usage.value.projects >= plan.value.max_projects))

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ projects: Project[]; plan: Plan; usage: { projects: number } }>('/api/v1/projects')
    projects.value = result.projects
    plan.value = result.plan
    usage.value = result.usage
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load projects'
  } finally {
    loading.value = false
  }
}

async function create(): Promise<void> {
  if (name.value.trim().length < 2) return
  if (framework.value === FRAMEWORK_OTHER && customFramework.value.trim().length < 1) {
    createError.value = 'Enter a name for the custom runtime'
    return
  }
  creating.value = true
  createError.value = ''
  try {
    const body: Record<string, unknown> = {
      name: name.value.trim(),
      framework: framework.value,
    }
    if (framework.value === FRAMEWORK_OTHER) body.customFramework = customFramework.value.trim()
    if (repository.value.trim()) body.repository = repository.value.trim()
    const result = await api<{ project: Project }>('/api/v1/projects', { body })
    createOpen.value = false
    name.value = ''
    framework.value = FRAMEWORK_AUTO
    customFramework.value = ''
    repository.value = ''
    ui.toast('Project created', 'ok')
    await router.push(`/projects/${result.project.id}`)
  } catch (caught) {
    createError.value = caught instanceof ApiError ? caught.message : 'Could not create the project'
  } finally {
    creating.value = false
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Projects &amp; Apps</h1>
        <p>
          {{ usage.projects }} of {{ plan?.max_projects || '∞' }} slots used on the {{ plan?.name ?? '—' }} plan.
          Deployments, preview URLs and routes live inside each project.
        </p>
      </div>
      <div class="page-head__actions">
        <input v-model="query" class="input search-mini" placeholder="Search projects…" aria-label="Search projects" />
        <MButton size="sm" :disabled="limitReached" @click="createOpen = true">
          <template #icon><Plus :size="15" /></template>
          New project
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-else-if="limitReached" class="alert alert--warn">
      <SlidersHorizontal :size="15" />
      <span>The {{ plan?.name }} plan allows {{ plan?.max_projects }} projects. Upgrade in Billing to add more capacity.</span>
    </p>

    <MCard flush>
      <div class="toolbar">
        <div class="toolbar__search">
          <Search :size="15" />
          <input v-model="query" placeholder="Search projects, slugs or hostnames" aria-label="Search projects" />
        </div>
        <div class="tabs">
          <button
            v-for="option in ['all', ...SUPPORTED_FRAMEWORKS]"
            :key="option"
            class="tab"
            :class="{ active: frameworkFilter === option }"
            type="button"
            @click="frameworkFilter = option"
          >
            {{ option === 'all' ? 'All' : FRAMEWORK_LABELS[option as keyof typeof FRAMEWORK_LABELS] }}
          </button>
        </div>
      </div>

      <div v-if="loading" class="stack-sm" style="padding: 18px">
        <div class="skeleton" style="height: 44px" />
        <div class="skeleton" style="height: 44px" />
        <div class="skeleton" style="height: 44px" />
      </div>

      <MEmpty
        v-else-if="!filtered.length"
        :title="projects.length ? 'No project matches that filter' : 'No projects yet'"
        :description="projects.length ? 'Try another framework or clear the search.' : 'Create your first project — a RuFast API, a Papastro app or any prebuilt artifact.'"
      >
        <template #action>
          <MButton v-if="!projects.length" size="sm" @click="createOpen = true">Create project</MButton>
        </template>
      </MEmpty>

      <div v-else class="table-wrap">
        <table class="lg">
          <thead>
            <tr>
              <th>Project</th>
              <th>Framework</th>
              <th>Edge route</th>
              <th>Latest deployment</th>
              <th>Created</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="project in filtered" :key="project.id" @click="router.push(`/projects/${project.id}`)" style="cursor: pointer">
              <td data-label="Project">
                <div class="strong">{{ project.name }}</div>
                <div class="tiny faint mono">{{ project.slug }}</div>
              </td>
              <td data-label="Framework"><span class="chip">{{ project.framework }}</span></td>
              <td data-label="Edge route">
                <span class="mono small">{{ project.primaryHostname ?? '—' }}</span>
              </td>
              <td data-label="Latest deployment">
                <div class="row" style="gap: 8px">
                  <MPill :status="project.latestDeployment?.status ?? 'draft'" />
                  <span class="tiny faint">{{ timeAgo(project.latestDeployment?.created_at) }}</span>
                </div>
              </td>
              <td data-label="Created"><span class="tiny faint">{{ timeAgo(project.created_at) }}</span></td>
              <td data-label="">
                <MButton size="sm" variant="ghost" @click.stop="router.push(`/projects/${project.id}`)">Open</MButton>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MSheet :open="createOpen" title="New project" subtitle="Runtime detection runs on the first artifact" @close="createOpen = false">
      <div class="stack-sm">
        <MField label="Project name" for-id="name" hint="You'll get an automatic subdomain like my-app.maleo.app — add custom domains anytime">
          <input id="name" v-model="name" class="input" placeholder="checkout-api" @keyup.enter="create" />
        </MField>
        <MField label="Framework" for-id="framework" hint="Auto-detect inspects your first artifact and locks the runtime automatically">
          <select id="framework" v-model="framework" class="select">
            <optgroup label="Automatic">
              <option :value="FRAMEWORK_AUTO">Auto-detect from first artifact (recommended)</option>
            </optgroup>
            <optgroup label="Built-in frameworks">
              <option v-for="code in SUPPORTED_FRAMEWORKS" :key="code" :value="code">{{ FRAMEWORK_LABELS[code] }}</option>
            </optgroup>
            <optgroup label="Custom">
              <option :value="FRAMEWORK_OTHER">Other / custom runtime…</option>
            </optgroup>
          </select>
        </MField>
        <MField
          v-if="framework === FRAMEWORK_OTHER"
          label="Custom runtime name"
          for-id="custom-framework"
          hint="Shown in the panel and used as the build hint, e.g. Elixir, Zig, Laravel"
        >
          <input id="custom-framework" v-model="customFramework" class="input" placeholder="Elixir" @keyup.enter="create" />
        </MField>
        <MField label="Git repository (optional)" for-id="repo" hint="Files are imported automatically from the default branch; pushes via the webhook redeploy">
          <input id="repo" v-model="repository" class="input mono" placeholder="kangpcode/checkout-api" />
        </MField>
        <p v-if="createError" class="alert alert--error">{{ createError }}</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="createOpen = false">Cancel</MButton>
        <MButton :loading="creating" :disabled="name.trim().length < 2" @click="create">Create project</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 14px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}

.toolbar__search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 11px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
  color: var(--ink-faint);
  min-width: 240px;
  flex: 1 1 240px;
  max-width: 380px;
}

.toolbar__search input {
  border: 0;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  color: var(--ink);
  width: 100%;
}

.toolbar .tabs {
  overflow-x: auto;
  max-width: 100%;
  scrollbar-width: none;
}
</style>
