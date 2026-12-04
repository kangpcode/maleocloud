<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Search } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { dateTime } from '../format.ts'
import { useRefresh } from '../refresh.ts'

interface Entry {
  id: string
  actor_email: string | null
  actor_role: string | null
  action: string
  target_type: string | null
  target_id: string | null
  meta: Record<string, unknown> | null
  ip: string | null
  created_at: string
}

const entries = ref<Entry[]>([])
const loading = ref(true)
const error = ref('')
const query = ref('')
const limit = ref(100)

const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  if (!term) return entries.value
  return entries.value.filter((entry) =>
    [entry.action, entry.actor_email ?? '', entry.target_type ?? '', entry.target_id ?? ''].join(' ').toLowerCase().includes(term),
  )
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ entries: Entry[] }>(`/api/v1/audit?limit=${limit.value}`)
    entries.value = result.entries
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the audit log'
  } finally {
    loading.value = false
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Audit Log</h1>
        <p>Append-only trail written by the control plane for logins, deployments, role changes, payments and routing.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" variant="secondary" :loading="loading" @click="load">Reload</MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <MCard flush>
      <div class="row" style="padding: 14px 16px; gap: 10px; border-bottom: 1px solid var(--glass-hairline)">
        <div class="toolbar__search">
          <Search :size="15" />
          <input v-model="query" placeholder="Filter by action, actor or target" />
        </div>
        <select v-model.number="limit" class="select" style="max-width: 130px" @change="load">
          <option :value="50">50 rows</option>
          <option :value="100">100 rows</option>
          <option :value="200">200 rows</option>
        </select>
      </div>

      <div v-if="loading" class="skeleton" style="height: 120px; margin: 16px" />
      <MEmpty v-else-if="!filtered.length" title="Nothing recorded" description="Audited actions will appear here as soon as they happen." />
      <div v-else class="table-wrap">
        <table class="lg">
          <thead><tr><th>When</th><th>Action</th><th>Actor</th><th>Target</th><th>IP</th></tr></thead>
          <tbody>
            <tr v-for="entry in filtered" :key="entry.id">
              <td data-label="When"><span class="tiny faint nowrap">{{ dateTime(entry.created_at) }}</span></td>
              <td data-label="Action"><span class="mono small">{{ entry.action }}</span></td>
              <td data-label="Actor">
                <div class="small">{{ entry.actor_email ?? 'system' }}</div>
                <div class="tiny faint">{{ entry.actor_role ?? '—' }}</div>
              </td>
              <td data-label="Target">
                <div class="tiny">{{ entry.target_type ?? '—' }}</div>
                <div class="tiny faint mono">{{ entry.target_id?.slice(-12) ?? '' }}</div>
              </td>
              <td data-label="IP"><span class="mono tiny">{{ entry.ip ?? '—' }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>
  </div>
</template>

<style scoped>
.toolbar__search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 11px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
  color: var(--ink-faint);
  flex: 1 1 240px;
  max-width: 380px;
}
.toolbar__search input {
  border: 0;
  outline: none;
  background: transparent;
  font: inherit;
  font-size: 13px;
  color: var(--ink);
  width: 100%;
}
</style>
