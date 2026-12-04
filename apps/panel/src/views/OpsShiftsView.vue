<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ArrowLeftRight, CalendarClock, LogIn, LogOut, NotebookPen, Plus, Trash2 } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { dateTime, shortDate, timeAgo } from '../format.ts'
import { useAuth, useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Template {
  id: string
  name: string
  start_time: string
  end_time: string
  kind: string
}

interface Schedule {
  id: string
  date: string
  status: string
  user_id: string
  template_name: string
  start_time: string
  end_time: string
  kind: string
  user_name: string
  check_in_at: string | null
  check_out_at: string | null
}

interface Swap {
  id: string
  status: string
  from_name: string
  to_name: string
  date: string
  reason: string
  created_at: string
}

interface Handover {
  id: string
  body: string
  author_name: string
  date: string
  created_at: string
}

interface Payload {
  from: string
  to: string
  templates: Template[]
  schedules: Schedule[]
  handovers: Handover[]
  swaps: Swap[]
  staff: { id: string; name: string; staff_role: string | null }[]
  me: { id: string; isStaff: boolean }
}

const auth = useAuth()
const ui = useUi()
const data = ref<Payload | null>(null)
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const from = ref(new Date().toISOString().slice(0, 10))
const to = ref(new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10))

const assignOpen = ref(false)
const assignTemplate = ref('')
const assignUser = ref('')
const assignDate = ref(new Date().toISOString().slice(0, 10))

const handoverOpen = ref(false)
const handoverSchedule = ref('')
const handoverBody = ref('')

const swapOpen = ref(false)
const swapSchedule = ref('')
const swapUser = ref('')
const swapReason = ref('')

const grouped = computed(() => {
  const map = new Map<string, Schedule[]>()
  for (const schedule of data.value?.schedules ?? []) {
    const list = map.get(schedule.date) ?? []
    list.push(schedule)
    map.set(schedule.date, list)
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
})

const pendingSwaps = computed(() => (data.value?.swaps ?? []).filter((swap) => swap.status === 'pending'))

async function load(): Promise<void> {
  loading.value = true
  try {
    data.value = await api<Payload>(`/api/v1/ops/shifts?from=${from.value}&to=${to.value}`)
    assignTemplate.value ||= data.value.templates[0]?.id ?? ''
    assignUser.value ||= data.value.staff[0]?.id ?? ''
    swapUser.value ||= data.value.staff[1]?.id ?? data.value.staff[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the roster'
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

async function assign(): Promise<void> {
  await run(
    () => api('/api/v1/ops/shifts/assign', { body: { templateId: assignTemplate.value, userId: assignUser.value, date: assignDate.value } }),
    'Shift assigned',
  )
  assignOpen.value = false
}

async function checkIn(schedule: Schedule): Promise<void> {
  await run(() => api('/api/v1/ops/shifts/check-in', { body: { scheduleId: schedule.id } }), 'Checked in')
}

async function checkOut(schedule: Schedule): Promise<void> {
  await run(() => api('/api/v1/ops/shifts/check-out', { body: { scheduleId: schedule.id } }), 'Checked out')
}

async function submitHandover(): Promise<void> {
  await run(
    () => api('/api/v1/ops/shifts/handover', { body: { scheduleId: handoverSchedule.value, body: handoverBody.value } }),
    'Handover recorded',
  )
  handoverOpen.value = false
  handoverBody.value = ''
}

async function submitSwap(): Promise<void> {
  await run(
    () => api('/api/v1/ops/shifts/swap', { body: { scheduleId: swapSchedule.value, toUserId: swapUser.value, reason: swapReason.value } }),
    'Swap requested',
  )
  swapOpen.value = false
  swapReason.value = ''
}

async function reviewSwap(swap: Swap, decision: 'approve' | 'reject'): Promise<void> {
  await run(() => api(`/api/v1/ops/shifts/swap/${swap.id}/review`, { body: { decision } }), `Swap ${decision}d`)
}

async function removeShift(schedule: Schedule): Promise<void> {
  if (!window.confirm(`Delete the ${schedule.template_name} shift for ${schedule.user_name} on ${schedule.date}?`)) return
  await run(() => api(`/api/v1/ops/shifts/${schedule.id}`, { method: 'DELETE' }), 'Shift deleted')
}

function openHandover(schedule: Schedule): void {
  handoverSchedule.value = schedule.id
  handoverBody.value = ''
  handoverOpen.value = true
}

function openSwap(schedule: Schedule): void {
  swapSchedule.value = schedule.id
  swapReason.value = ''
  swapOpen.value = true
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Schedules &amp; Shifts</h1>
        <p>Pagi, Siang, Malam and on-call backup. Check-ins feed incident routing; handovers carry open issues forward.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" variant="secondary" :loading="loading" @click="load">Refresh</MButton>
        <MButton size="sm" @click="assignOpen = true">
          <template #icon><Plus :size="14" /></template>
          Assign shift
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="row wrap" style="gap: 10px">
      <MField label="From"><input v-model="from" type="date" class="input" @change="load" /></MField>
      <MField label="To"><input v-model="to" type="date" class="input" @change="load" /></MField>
      <div class="row wrap template-chips" style="gap: 6px; align-self: flex-end; padding-bottom: 2px; min-width: 0">
        <span v-for="template in data?.templates ?? []" :key="template.id" class="chip neutral">
          {{ template.name }} {{ template.start_time }}–{{ template.end_time }}
        </span>
      </div>
    </div>

    <div class="split">
      <MCard title="Roster" subtitle="Check-in is restricted to the assigned engineer" flush>
        <div v-if="loading" class="skeleton" style="height: 120px; margin: 16px" />
        <MEmpty v-else-if="!grouped.length" title="No shifts in this window" description="Assign a shift to start the roster." />
        <div v-for="[date, schedules] in grouped" :key="date">
          <div class="date-head">{{ shortDate(date) }} <span class="tiny faint">· {{ schedules.length }} shift(s)</span></div>
          <div v-for="schedule in schedules" :key="schedule.id" class="shift-row">
            <CalendarClock :size="15" class="muted" />
            <div class="grow" style="min-width: 0">
              <div class="row" style="gap: 8px">
                <span class="small strong">{{ schedule.template_name }}</span>
                <span class="mono tiny">{{ schedule.start_time }}–{{ schedule.end_time }}</span>
                <MPill :status="schedule.status" />
              </div>
              <div class="tiny faint">
                {{ schedule.user_name }}
                <span v-if="schedule.check_in_at"> · in {{ dateTime(schedule.check_in_at) }}</span>
                <span v-if="schedule.check_out_at"> · out {{ dateTime(schedule.check_out_at) }}</span>
              </div>
            </div>
            <div class="row" style="gap: 4px; flex-wrap: wrap; justify-content: flex-end">
              <MButton v-if="schedule.user_id === auth.user?.id && !schedule.check_in_at" size="sm" variant="secondary" :loading="busy" @click="checkIn(schedule)">
                <template #icon><LogIn :size="12" /></template>In
              </MButton>
              <MButton v-if="schedule.user_id === auth.user?.id && schedule.check_in_at && !schedule.check_out_at" size="sm" variant="secondary" :loading="busy" @click="checkOut(schedule)">
                <template #icon><LogOut :size="12" /></template>Out
              </MButton>
              <MButton size="sm" variant="ghost" title="Handover" @click="openHandover(schedule)">
                <NotebookPen :size="13" />
              </MButton>
              <MButton size="sm" variant="ghost" title="Request swap" @click="openSwap(schedule)">
                <ArrowLeftRight :size="13" />
              </MButton>
              <MButton size="sm" variant="ghost" title="Delete shift" @click="removeShift(schedule)">
                <Trash2 :size="13" />
              </MButton>
            </div>
          </div>
        </div>
      </MCard>

      <div class="stack">
        <MCard title="Handover notes" subtitle="Carried to the next shift">
          <MEmpty v-if="!data?.handovers.length" compact title="No handovers yet" />
          <div v-for="handover in data?.handovers ?? []" :key="handover.id" class="list-row">
            <div class="grow">
              <div class="small">{{ handover.body }}</div>
              <div class="tiny faint">{{ handover.author_name }} · {{ shortDate(handover.date) }} · {{ timeAgo(handover.created_at) }}</div>
            </div>
          </div>
        </MCard>

        <MCard title="Swap requests" subtitle="Approval by the ops manager">
          <MEmpty v-if="!pendingSwaps.length" compact title="No pending swaps" />
          <div v-for="swap in pendingSwaps" :key="swap.id" class="list-row">
            <div class="grow">
              <div class="small strong">{{ swap.from_name }} → {{ swap.to_name }}</div>
              <div class="tiny faint">{{ shortDate(swap.date) }} · {{ swap.reason }}</div>
            </div>
            <MButton size="sm" variant="secondary" :loading="busy" @click="reviewSwap(swap, 'approve')">Approve</MButton>
            <MButton size="sm" variant="ghost" :loading="busy" @click="reviewSwap(swap, 'reject')">Reject</MButton>
          </div>
        </MCard>
      </div>
    </div>

    <MSheet :open="assignOpen" title="Assign shift" @close="assignOpen = false">
      <div class="stack-sm">
        <MField label="Shift template">
          <select v-model="assignTemplate" class="select">
            <option v-for="template in data?.templates ?? []" :key="template.id" :value="template.id">
              {{ template.name }} ({{ template.start_time }}–{{ template.end_time }})
            </option>
          </select>
        </MField>
        <MField label="Engineer">
          <select v-model="assignUser" class="select">
            <option v-for="person in data?.staff ?? []" :key="person.id" :value="person.id">{{ person.name }}</option>
          </select>
        </MField>
        <MField label="Date"><input v-model="assignDate" type="date" class="input" /></MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="assignOpen = false">Cancel</MButton>
        <MButton :loading="busy" @click="assign">Assign</MButton>
      </template>
    </MSheet>

    <MSheet :open="handoverOpen" title="Shift handover" subtitle="Open issues, pending changes and warnings" @close="handoverOpen = false">
      <MField label="Notes">
        <textarea v-model="handoverBody" class="textarea" rows="5" placeholder="Open incidents, verification backlog, maintenance window at 02:00…" />
      </MField>
      <template #footer>
        <MButton variant="secondary" @click="handoverOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="handoverBody.trim().length < 10" @click="submitHandover">Record handover</MButton>
      </template>
    </MSheet>

    <MSheet :open="swapOpen" title="Request shift swap" subtitle="Sent to the ops manager for approval" @close="swapOpen = false">
      <div class="stack-sm">
        <MField label="Swap with">
          <select v-model="swapUser" class="select">
            <option v-for="person in data?.staff ?? []" :key="person.id" :value="person.id">{{ person.name }}</option>
          </select>
        </MField>
        <MField label="Reason">
          <textarea v-model="swapReason" class="textarea" rows="3" placeholder="Exam schedule conflict…" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="swapOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="swapReason.trim().length < 10" @click="submitSwap">Send request</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.date-head {
  padding: 10px 16px 6px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-muted);
  background: var(--glass-quiet);
  border-top: 1px solid var(--glass-hairline);
}
.shift-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 16px;
  border-bottom: 1px solid rgba(11, 94, 215, 0.07);
}
.shift-row > .grow {
  min-width: 0;
}

@media (max-width: 720px) {
  .template-chips {
    align-self: stretch;
  }
  .shift-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    row-gap: 8px;
  }
  .shift-row > .grow {
    grid-column: 2;
  }
  .shift-row > .row {
    grid-column: 2;
    justify-content: flex-start;
    flex-wrap: wrap;
  }
}
</style>
