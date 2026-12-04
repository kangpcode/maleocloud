<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { BadgeCheck, Github, GraduationCap, Sparkles } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import { api, ApiError } from '../api.ts'
import { timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Verification {
  id: string
  path: string
  status: string
  auto_check_detail: string | null
  review_note: string | null
  created_at: string
  renew_at: string | null
}

const ui = useUi()
const loading = ref(true)
const current = ref<Verification | null>(null)
const history = ref<Verification[]>([])
const busy = ref(false)
const error = ref('')

const path = ref<'open_source' | 'academic' | 'ecosystem'>('open_source')
const repositoryUrl = ref('')
const institutionEmail = ref('')
const statement = ref('')
const autoCheck = ref<{ passed: boolean; detail: string } | null>(null)

const canSubmit = computed(() => {
  if (statement.value.trim().length < 30) return false
  if (path.value === 'open_source') return /github\.com\/.+\/.+/.test(repositoryUrl.value)
  if (path.value === 'academic') return institutionEmail.value.includes('@')
  return true
})

const approved = computed(() => current.value?.status === 'approved')

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ current: Verification | null; history: Verification[] }>('/api/v1/community/status')
    current.value = result.current
    history.value = result.history
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load Community status'
  } finally {
    loading.value = false
  }
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  busy.value = true
  autoCheck.value = null
  try {
    const result = await api<{ verification: Verification; autoCheck: { passed: boolean; detail: string } }>(
      '/api/v1/community/submit',
      {
        body: {
          path: path.value,
          statement: statement.value,
          ...(path.value === 'open_source' ? { repositoryUrl: repositoryUrl.value } : {}),
          ...(path.value === 'academic' ? { institutionEmail: institutionEmail.value } : {}),
        },
      },
    )
    autoCheck.value = result.autoCheck
    ui.toast('Application submitted for review', 'ok')
    await load()
  } catch (caught) {
    if (caught instanceof ApiError) {
      error.value = caught.message
      const details = caught.details as { unavailable?: boolean } | undefined
      if (details?.unavailable) ui.toast('GitHub unreachable — queued for manual review', 'info')
    } else {
      error.value = 'Submission failed'
    }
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
        <h1>Community Plan</h1>
        <p>2 vCPU / 2 GB / 15 GB with priority build cache — free for open source, students and the RuFast/Papastro ecosystem.</p>
      </div>
      <div class="page-head__actions">
        <MPill v-if="current" :status="current.status" />
        <span v-else class="chip neutral">not applied</span>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div v-if="approved" class="alert alert--ok">
      <BadgeCheck :size="16" />
      <div>
        <strong>Community is active.</strong> Verified {{ timeAgo(current?.created_at) }} · re-verify by
        {{ timeAgo(current?.renew_at) }}. Keep the MaleoCloud attribution header on deployed apps.
      </div>
    </div>

    <div class="grid grid-3">
      <MCard :accent="path === 'open_source' ? 'blue' : 'none'" title="Open source">
        <button class="criteria" :class="{ active: path === 'open_source' }" type="button" @click="path = 'open_source'">
          <Github :size="18" />
          <span>A public OSI-licensed repository with organic commits, deployed here.</span>
        </button>
      </MCard>
      <MCard :accent="path === 'academic' ? 'blue' : 'none'" title="Academic / community">
        <button class="criteria" :class="{ active: path === 'academic' }" type="button" @click="path = 'academic'">
          <GraduationCap :size="18" />
          <span>Student ID or institutional email (.ac.id / .edu), or a registered tech community.</span>
        </button>
      </MCard>
      <MCard :accent="path === 'ecosystem' ? 'blue' : 'none'" title="Kangpcode ecosystem">
        <button class="criteria" :class="{ active: path === 'ecosystem' }" type="button" @click="path = 'ecosystem'">
          <Sparkles :size="18" />
          <span>An active RuFast or Papastro project built openly or for education.</span>
        </button>
      </MCard>
    </div>

    <div class="split">
      <MCard title="Apply" subtitle="Automated checks run immediately; a human reviews the rest">
        <div class="stack-sm">
          <MField v-if="path === 'open_source'" label="Repository URL" hint="Must be public, licensed and pushed within 12 months">
            <input v-model="repositoryUrl" class="input mono" placeholder="https://github.com/kangpcode/rufast" />
          </MField>
          <MField v-if="path === 'academic'" label="Institutional email" hint=".ac.id / .edu domains verify instantly">
            <input v-model="institutionEmail" class="input" type="email" placeholder="you@student.ac.id" />
          </MField>
          <MField label="What are you building?" :hint="`${statement.length}/1200 characters`">
            <textarea v-model="statement" class="textarea" rows="5" placeholder="Describe the project, its license and how it uses MaleoCloud…" />
          </MField>
          <p v-if="autoCheck" class="alert" :class="autoCheck.passed ? 'alert--ok' : 'alert--warn'">{{ autoCheck.detail }}</p>
          <div class="row" style="justify-content: flex-end">
            <MButton :loading="busy" :disabled="!canSubmit || Boolean(current && current.status === 'pending')" @click="submit">
              Submit application
            </MButton>
          </div>
        </div>
      </MCard>

      <MCard title="Applications" subtitle="Every verification attempt is kept">
        <div v-if="!history.length" class="muted small">No applications yet.</div>
        <div v-for="entry in history" :key="entry.id" class="list-row">
          <div class="grow">
            <div class="row" style="gap: 8px">
              <span class="chip">{{ entry.path.replace('_', ' ') }}</span>
              <MPill :status="entry.status" />
            </div>
            <div class="tiny faint" style="margin-top: 3px">{{ entry.auto_check_detail }}</div>
            <div v-if="entry.review_note" class="tiny" style="margin-top: 3px">Reviewer: {{ entry.review_note }}</div>
          </div>
          <span class="tiny faint nowrap">{{ timeAgo(entry.created_at) }}</span>
        </div>
      </MCard>
    </div>
  </div>
</template>

<style scoped>
.criteria {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  width: 100%;
  text-align: left;
  padding: 12px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-quiet);
  color: var(--ink-soft);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.5;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-swift);
}
.criteria.active {
  border-color: rgba(11, 94, 215, 0.4);
  color: var(--ink);
  background: rgba(11, 94, 215, 0.06);
}
.criteria svg {
  color: var(--maleo-blue);
  flex: 0 0 auto;
  margin-top: 2px;
}
</style>
