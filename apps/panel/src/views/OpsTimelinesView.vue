<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AlertTriangle, Plus } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { dateTime, shortDate, timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface TimelineEvent {
  id: string
  at: string
  title: string
  detail: string | null
}

interface Timeline {
  id: string
  title: string
  kind: string
  status: string
  visibility: string
  starts_at: string
  ends_at: string | null
  description: string | null
  events: TimelineEvent[]
}

interface Incident {
  id: string
  title: string
  severity: string
  status: string
  summary: string | null
  started_at: string
  resolved_at: string | null
}

const ui = useUi()
const timelines = ref<Timeline[]>([])
const incidents = ref<Incident[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const timelineOpen = ref(false)
const incidentOpen = ref(false)
const updateOpen = ref(false)
const activeIncident = ref<Incident | null>(null)

const title = ref('')
const kind = ref<'roadmap' | 'maintenance' | 'incident' | 'release'>('maintenance')
const visibility = ref<'internal' | 'public'>('public')
const startsAt = ref(new Date().toISOString().slice(0, 16))
const endsAt = ref('')
const description = ref('')

const incidentTitle = ref('')
const severity = ref<'minor' | 'major' | 'critical'>('minor')
const incidentSummary = ref('')

const updateStatus = ref<'investigating' | 'identified' | 'monitoring' | 'resolved'>('investigating')
const updateMessage = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ timelines: Timeline[]; incidents: Incident[] }>('/api/v1/ops/timelines')
    timelines.value = result.timelines
    incidents.value = result.incidents
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load timelines'
  } finally {
    loading.value = false
  }
}

async function run(fn: () => Promise<unknown>, message: string): Promise<void> {
  busy.value = true
  try {
    await fn()
    ui.toast(message, 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Action failed', 'error')
  } finally {
    busy.value = false
  }
}

async function createTimeline(): Promise<void> {
  await run(
    () =>
      api('/api/v1/ops/timelines', {
        body: {
          title: title.value,
          kind: kind.value,
          visibility: visibility.value,
          startsAt: startsAt.value,
          endsAt: endsAt.value || undefined,
          description: description.value || undefined,
        },
      }),
    'Timeline created',
  )
  timelineOpen.value = false
  title.value = ''
  description.value = ''
}

async function createIncident(): Promise<void> {
  await run(
    () => api('/api/v1/ops/incidents', { body: { title: incidentTitle.value, severity: severity.value, summary: incidentSummary.value || undefined } }),
    'Incident opened and published to the status page',
  )
  incidentOpen.value = false
  incidentTitle.value = ''
  incidentSummary.value = ''
}

function openUpdate(incident: Incident): void {
  activeIncident.value = incident
  updateStatus.value = (incident.status as typeof updateStatus.value) ?? 'investigating'
  updateMessage.value = ''
  updateOpen.value = true
}

async function submitUpdate(): Promise<void> {
  if (!activeIncident.value) return
  await run(
    () => api(`/api/v1/ops/incidents/${activeIncident.value!.id}/update`, { body: { status: updateStatus.value, message: updateMessage.value } }),
    'Incident updated',
  )
  updateOpen.value = false
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Timelines &amp; Incidents</h1>
        <p>Public maintenance windows and incident post-mortems feed the Astro status page; internal roadmaps stay private.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" variant="secondary" @click="incidentOpen = true">
          <template #icon><AlertTriangle :size="14" /></template>
          Open incident
        </MButton>
        <MButton size="sm" @click="timelineOpen = true">
          <template #icon><Plus :size="14" /></template>
          New timeline
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="split">
      <MCard title="Timelines" subtitle="Chronological, newest first" flush>
        <div v-if="loading" class="skeleton" style="height: 90px; margin: 16px" />
        <MEmpty v-else-if="!timelines.length" title="Nothing on the timeline" description="Create a maintenance window or a roadmap entry." />
        <div v-for="timeline in timelines" :key="timeline.id" class="timeline">
          <div class="row-between">
            <div class="row" style="gap: 8px">
              <span class="chip" :class="timeline.kind === 'incident' ? 'danger' : 'neutral'">{{ timeline.kind }}</span>
              <MPill :status="timeline.status" />
              <span class="chip" :class="timeline.visibility === 'public' ? 'gold' : 'neutral'">{{ timeline.visibility }}</span>
            </div>
            <span class="tiny faint">{{ shortDate(timeline.starts_at) }}</span>
          </div>
          <h4 style="margin-top: 7px">{{ timeline.title }}</h4>
          <p v-if="timeline.description" class="tiny muted">{{ timeline.description }}</p>
          <div v-if="timeline.events.length" class="events">
            <div v-for="event in timeline.events" :key="event.id" class="event">
              <span class="event__dot" />
              <div>
                <div class="tiny strong">{{ event.title }}</div>
                <div class="tiny faint">{{ event.detail }}</div>
                <div class="tiny faint mono">{{ dateTime(event.at) }}</div>
              </div>
            </div>
          </div>
        </div>
      </MCard>

      <MCard title="Incidents" subtitle="Status page feed" accent="gold">
        <MEmpty v-if="!incidents.length" compact title="No incidents recorded" />
        <div v-for="incident in incidents" :key="incident.id" class="list-row">
          <div class="grow" style="min-width: 0">
            <div class="row" style="gap: 7px">
              <span class="chip" :class="incident.severity === 'critical' ? 'danger' : 'gold'">{{ incident.severity }}</span>
              <MPill :status="incident.status" />
            </div>
            <div class="small strong truncate" style="margin-top: 4px">{{ incident.title }}</div>
            <div class="tiny faint">{{ timeAgo(incident.started_at) }}</div>
          </div>
          <MButton size="sm" variant="ghost" @click="openUpdate(incident)">Update</MButton>
        </div>
      </MCard>
    </div>

    <MSheet :open="timelineOpen" title="New timeline" subtitle="Maintenance windows marked public appear on maleocloud.id/status" @close="timelineOpen = false">
      <div class="stack-sm">
        <MField label="Title"><input v-model="title" class="input" placeholder="Gungnir edge upgrade — id-bdg-1" /></MField>
        <div class="grid grid-2">
          <MField label="Kind">
            <select v-model="kind" class="select">
              <option value="roadmap">Roadmap</option>
              <option value="maintenance">Maintenance</option>
              <option value="incident">Incident</option>
              <option value="release">Release</option>
            </select>
          </MField>
          <MField label="Visibility">
            <select v-model="visibility" class="select">
              <option value="public">Public</option>
              <option value="internal">Internal</option>
            </select>
          </MField>
        </div>
        <div class="grid grid-2">
          <MField label="Starts"><input v-model="startsAt" type="datetime-local" class="input" /></MField>
          <MField label="Ends"><input v-model="endsAt" type="datetime-local" class="input" /></MField>
        </div>
        <MField label="Description"><textarea v-model="description" class="textarea" rows="3" /></MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="timelineOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="title.trim().length < 3" @click="createTimeline">Create</MButton>
      </template>
    </MSheet>

    <MSheet :open="incidentOpen" title="Open incident" subtitle="Creates a public incident timeline immediately" @close="incidentOpen = false">
      <div class="stack-sm">
        <MField label="Title"><input v-model="incidentTitle" class="input" placeholder="Elevated 5xx on id-bdg-1" /></MField>
        <MField label="Severity">
          <select v-model="severity" class="select">
            <option value="minor">Minor</option>
            <option value="major">Major</option>
            <option value="critical">Critical</option>
          </select>
        </MField>
        <MField label="Summary"><textarea v-model="incidentSummary" class="textarea" rows="3" /></MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="incidentOpen = false">Cancel</MButton>
        <MButton variant="danger" :loading="busy" :disabled="incidentTitle.trim().length < 3" @click="createIncident">Declare incident</MButton>
      </template>
    </MSheet>

    <MSheet :open="updateOpen" :title="`Update · ${activeIncident?.title ?? ''}`" @close="updateOpen = false">
      <div class="stack-sm">
        <MField label="Status">
          <select v-model="updateStatus" class="select">
            <option value="investigating">Investigating</option>
            <option value="identified">Identified</option>
            <option value="monitoring">Monitoring</option>
            <option value="resolved">Resolved</option>
          </select>
        </MField>
        <MField label="Message"><textarea v-model="updateMessage" class="textarea" rows="3" placeholder="Root cause identified in the upstream pool…" /></MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="updateOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="updateMessage.trim().length < 3" @click="submitUpdate">Publish update</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.timeline {
  padding: 14px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}
.timeline:last-child {
  border-bottom: 0;
}
.events {
  margin-top: 10px;
  border-left: 2px solid var(--glass-hairline);
  padding-left: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.event {
  position: relative;
  display: flex;
  gap: 8px;
}
.event__dot {
  position: absolute;
  left: -17px;
  top: 4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--maleo-blue);
  box-shadow: 0 0 0 2px var(--canvas-raised);
}
</style>
