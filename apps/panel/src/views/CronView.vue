<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Clock, Pause, Play, Plus, RefreshCw, Trash2 } from 'lucide-vue-next'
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

interface CronJob {
  id: string
  project_id: string
  project_name: string
  name: string
  schedule: string
  command: string
  status: string
  last_run_at: string | null
  created_at: string
}

interface Payload {
  jobs: CronJob[]
  projects: { id: string; name: string }[]
  scheduler: { connected: boolean; note: string }
}

const PRESETS = [
  { label: 'Every 5 minutes', value: '*/5 * * * *' },
  { label: 'Hourly', value: '0 * * * *' },
  { label: 'Daily 02:00', value: '0 2 * * *' },
  { label: 'Weekly Monday', value: '0 3 * * 1' },
  { label: 'Monthly 1st', value: '0 4 1 * *' },
]

const ui = useUi()
const data = ref<Payload | null>(null)
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const open = ref(false)
const projectId = ref('')
const name = ref('')
const schedule = ref('0 * * * *')
const command = ref('')

const activeCount = computed(() => data.value?.jobs.filter((job) => job.status === 'active').length ?? 0)

async function load(): Promise<void> {
  loading.value = true
  try {
    data.value = await api<Payload>('/api/v1/cron')
    projectId.value ||= data.value.projects[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load cron jobs'
  } finally {
    loading.value = false
  }
}

async function create(): Promise<void> {
  if (!projectId.value || name.value.trim().length < 2 || !command.value.trim()) return
  busy.value = true
  try {
    await api(`/api/v1/projects/${projectId.value}/cron`, {
      body: { name: name.value.trim(), schedule: schedule.value.trim(), command: command.value.trim() },
    })
    ui.toast('Cron job created', 'ok')
    open.value = false
    name.value = ''
    command.value = ''
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not create the job', 'error')
  } finally {
    busy.value = false
  }
}

async function toggle(job: CronJob): Promise<void> {
  const next = job.status === 'active' ? 'paused' : 'active'
  try {
    await api(`/api/v1/projects/${job.project_id}/cron/${job.id}`, { method: 'PATCH', body: { status: next } })
    ui.toast(`Job ${next}`, 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Update failed', 'error')
  }
}

async function remove(job: CronJob): Promise<void> {
  if (!window.confirm(`Delete cron job ${job.name}?`)) return
  try {
    await api(`/api/v1/projects/${job.project_id}/cron/${job.id}`, { method: 'DELETE' })
    ui.toast('Cron job deleted', 'ok')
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
        <h1>Cron &amp; Automations</h1>
        <p>
          Scheduled commands per project. Each run is a one-shot unit inside the project cgroup, executed by maleod and
          recorded with its exit status.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
        <MButton size="sm" :disabled="!data?.projects.length" @click="open = true">
          <template #icon><Plus :size="15" /></template>
          New job
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-else-if="data && !data.scheduler.connected" class="alert alert--warn">
      <Clock :size="15" />
      <span>{{ data.scheduler.note }} No daemon is attached to this host, so jobs are stored but will not fire yet.</span>
    </p>

    <div class="grid grid-4">
      <MStat label="Jobs" :value="data?.jobs.length ?? 0" />
      <MStat label="Active" :value="activeCount" tone="blue" hint="will run on schedule" />
      <MStat label="Paused" :value="(data?.jobs.length ?? 0) - activeCount" tone="gold" hint="kept, not scheduled" />
      <MStat label="Scheduler" :value="data?.scheduler.connected ? 'maleod' : 'offline'" hint="one-shot units per run" />
    </div>

    <MCard title="Scheduled jobs" subtitle="Standard five-field cron expressions" flush>
      <MEmpty
        v-if="!loading && !data?.jobs.length"
        title="No cron jobs"
        description="Schedule a queue worker, a cleanup task or a nightly backup."
      >
        <template #action>
          <MButton size="sm" :disabled="!data?.projects.length" @click="open = true">Create job</MButton>
        </template>
      </MEmpty>
      <div v-else class="table-wrap">
        <table class="lg">
          <thead>
            <tr>
              <th>Job</th>
              <th>Project</th>
              <th>Schedule</th>
              <th>Command</th>
              <th>Status</th>
              <th>Last run</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="job in data?.jobs ?? []" :key="job.id">
              <td data-label="Job"><span class="strong small">{{ job.name }}</span></td>
              <td data-label="Project"><RouterLink :to="`/projects/${job.project_id}`" class="small">{{ job.project_name }}</RouterLink></td>
              <td data-label="Schedule"><span class="mono small">{{ job.schedule }}</span></td>
              <td data-label="Command"><span class="mono tiny">{{ job.command }}</span></td>
              <td data-label="Status"><MPill :status="job.status" /></td>
              <td data-label="Last run"><span class="tiny faint">{{ job.last_run_at ? timeAgo(job.last_run_at) : 'never' }}</span></td>
              <td data-label="">
                <div class="row" style="gap: 2px; justify-content: flex-end">
                  <MButton size="sm" variant="ghost" @click="toggle(job)">
                    <template #icon>
                      <Pause v-if="job.status === 'active'" :size="13" />
                      <Play v-else :size="13" />
                    </template>
                    {{ job.status === 'active' ? 'Pause' : 'Resume' }}
                  </MButton>
                  <MButton size="sm" variant="ghost" @click="remove(job)">
                    <template #icon><Trash2 :size="13" /></template>
                  </MButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MSheet :open="open" title="New cron job" subtitle="Runs inside the project cgroup" @close="open = false">
      <div class="stack-sm">
        <MField label="Project" for-id="cron-project">
          <select id="cron-project" v-model="projectId" class="select">
            <option v-for="project in data?.projects ?? []" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
        </MField>
        <MField label="Name" for-id="cron-name">
          <input id="cron-name" v-model="name" class="input" placeholder="nightly-cleanup" />
        </MField>
        <MField label="Schedule" for-id="cron-schedule" hint="minute hour day-of-month month day-of-week">
          <input id="cron-schedule" v-model="schedule" class="input mono" placeholder="0 2 * * *" />
        </MField>
        <div class="row wrap" style="gap: 6px">
          <button
            v-for="preset in PRESETS"
            :key="preset.value"
            type="button"
            class="chip preset"
            @click="schedule = preset.value"
          >
            {{ preset.label }}
          </button>
        </div>
        <MField label="Command" for-id="cron-command" hint="Executed without a shell wrapper">
          <input id="cron-command" v-model="command" class="input mono" placeholder="php artisan schedule:run" @keyup.enter="create" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="open = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="name.trim().length < 2 || !command.trim()" @click="create">Create job</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.preset {
  cursor: pointer;
  font-family: inherit;
  border: 1px solid rgba(11, 94, 215, 0.14);
}

.preset:hover {
  background: var(--maleo-blue-soft);
}
</style>
