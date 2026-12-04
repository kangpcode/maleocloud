<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Check, ExternalLink, X } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Application {
  id: string
  path: string
  repository_url: string | null
  institution_email: string | null
  statement: string
  auto_check: string
  auto_check_detail: string | null
  created_at: string
  user_email: string
  user_name: string
  org_name: string
  plan_code: string
}

const ui = useUi()
const queue = ref<Application[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const reviewOpen = ref(false)
const active = ref<Application | null>(null)
const decision = ref<'approve' | 'reject'>('approve')
const note = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ queue: Application[] }>('/api/v1/community/queue')
    queue.value = result.queue
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the queue'
  } finally {
    loading.value = false
  }
}

function open(application: Application, choice: 'approve' | 'reject'): void {
  active.value = application
  decision.value = choice
  note.value = ''
  reviewOpen.value = true
}

async function submit(): Promise<void> {
  if (!active.value) return
  busy.value = true
  try {
    await api(`/api/v1/community/${active.value.id}/review`, {
      body: { decision: decision.value, note: note.value || undefined },
    })
    ui.toast(decision.value === 'approve' ? 'Community plan approved' : 'Application rejected', 'ok')
    reviewOpen.value = false
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Review failed', 'error')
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
        <h1>Community Queue</h1>
        <p>Automated evidence is attached to every application. Approval upgrades the organization to Community for six months.</p>
      </div>
      <div class="page-head__actions">
        <span class="chip" :class="queue.length ? 'gold' : 'ok'">{{ queue.length }} pending</span>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div v-if="loading" class="skeleton" style="height: 140px" />
    <MEmpty v-else-if="!queue.length" title="Queue is clear" description="No Community applications are waiting." />

    <div v-else class="stack">
      <MCard v-for="application in queue" :key="application.id" :title="application.org_name" :subtitle="`${application.user_name} · ${application.user_email}`">
        <div class="row-between">
          <div class="row wrap" style="gap: 6px">
            <span class="chip">{{ application.path.replace('_', ' ') }}</span>
            <span class="chip" :class="application.auto_check === 'passed' ? 'ok' : 'gold'">{{ application.auto_check }}</span>
            <span class="chip neutral">{{ application.plan_code }}</span>
          </div>
          <span class="tiny faint">{{ timeAgo(application.created_at) }}</span>
        </div>
        <p class="small muted" style="margin-top: 9px">{{ application.statement }}</p>
        <p v-if="application.auto_check_detail" class="tiny faint" style="margin-top: 6px">{{ application.auto_check_detail }}</p>
        <a
          v-if="application.repository_url"
          :href="application.repository_url"
          target="_blank"
          rel="noopener"
          class="small mono"
          style="display: inline-flex; gap: 4px; align-items: center; margin-top: 8px"
        >
          {{ application.repository_url }}
          <ExternalLink :size="12" />
        </a>
        <div class="row" style="gap: 6px; justify-content: flex-end; margin-top: 12px">
          <MButton size="sm" variant="secondary" @click="open(application, 'reject')">
            <template #icon><X :size="13" /></template>Reject
          </MButton>
          <MButton size="sm" @click="open(application, 'approve')">
            <template #icon><Check :size="13" /></template>Approve
          </MButton>
        </div>
      </MCard>
    </div>

    <MSheet :open="reviewOpen" :title="decision === 'approve' ? 'Approve Community' : 'Reject application'" :subtitle="active?.org_name" @close="reviewOpen = false">
      <MField :label="decision === 'approve' ? 'Note (optional)' : 'Reason (sent to the applicant)'">
        <textarea v-model="note" class="textarea" rows="3" />
      </MField>
      <template #footer>
        <MButton variant="secondary" @click="reviewOpen = false">Cancel</MButton>
        <MButton :variant="decision === 'approve' ? 'primary' : 'danger'" :loading="busy" @click="submit">
          Confirm {{ decision }}
        </MButton>
      </template>
    </MSheet>
  </div>
</template>
