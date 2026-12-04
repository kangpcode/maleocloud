<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import { api, ApiError } from '../api.ts'
import { money, percent } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Definition {
  code: string
  name: string
  unit: 'percent' | 'ms' | 'idr' | 'count' | 'ratio'
  target: number
  division: string
  direction: 'higher' | 'lower'
}

interface RecordRow {
  id: string
  definition_code: string
  period: string
  value: number
  created_at: string
}

interface Live {
  value: number
  unit: string
  detail: string
}

const ui = useUi()
const definitions = ref<Definition[]>([])
const records = ref<RecordRow[]>([])
const live = ref<Record<string, Live>>({})
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const selected = ref('')
const period = ref(new Date().toISOString().slice(0, 7))
const value = ref<number | string>('')

const grouped = computed(() => {
  const map = new Map<string, Definition[]>()
  for (const definition of definitions.value) {
    const list = map.get(definition.division) ?? []
    list.push(definition)
    map.set(definition.division, list)
  }
  return [...map.entries()]
})

function format(unit: string, amount: number): string {
  if (unit === 'idr') return money(amount)
  if (unit === 'percent') return percent(amount, 1)
  if (unit === 'ms') return `${amount} ms`
  return String(amount)
}

function progress(definition: Definition): number {
  const actual = live.value[definition.code]?.value ?? 0
  if (!definition.target) return 0
  const ratio = definition.direction === 'lower' ? definition.target / Math.max(1, actual) : actual / definition.target
  return Math.max(0, Math.min(100, Math.round(ratio * 100)))
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await api<{ definitions: Definition[]; records: RecordRow[]; live: Record<string, Live>; period: string }>(
      '/api/v1/ops/kpi',
    )
    definitions.value = result.definitions
    records.value = result.records
    live.value = result.live
    period.value = result.period
    selected.value ||= result.definitions[0]?.code ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load KPIs'
  } finally {
    loading.value = false
  }
}

async function record(): Promise<void> {
  if (!selected.value || value.value === '') return
  busy.value = true
  try {
    await api('/api/v1/ops/kpi/records', {
      body: { definitionCode: selected.value, period: period.value, value: Number(value.value) },
    })
    ui.toast('KPI value recorded', 'ok')
    value.value = ''
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Record failed', 'error')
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
        <h1>KPI Scorecard</h1>
        <p>Live values are computed from invoices, deployments, incidents and the metric collector — nothing is typed by hand except targets.</p>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div v-for="[division, items] in grouped" :key="division" class="stack">
      <h2 style="font-size: 0.95rem; text-transform: capitalize">{{ division }}</h2>
      <div class="grid grid-3">
        <MCard v-for="definition in items" :key="definition.code" :accent="progress(definition) >= 100 ? 'gold' : 'none'">
          <div class="row-between" style="align-items: flex-start">
            <div>
              <div class="small strong">{{ definition.name }}</div>
              <div class="tiny faint mono">{{ definition.code }}</div>
            </div>
            <span class="chip" :class="progress(definition) >= 100 ? 'ok' : 'neutral'">
              {{ progress(definition) }}%
            </span>
          </div>
          <div style="margin-top: 10px">
            <div class="row-between">
              <span class="strong" style="font-size: 1.25rem">
                {{ live[definition.code] ? format(definition.unit, live[definition.code]!.value) : '—' }}
              </span>
              <span class="tiny faint">target {{ format(definition.unit, definition.target) }}</span>
            </div>
            <div class="meter" :class="progress(definition) >= 100 ? '' : 'gold'" style="margin-top: 8px">
              <span :style="{ width: `${progress(definition)}%` }" />
            </div>
            <p class="tiny faint" style="margin-top: 7px">{{ live[definition.code]?.detail }}</p>
          </div>
        </MCard>
      </div>
    </div>

    <div class="split">
      <MCard title="Record a value" subtitle="Manual entries are stored alongside the live computed ones">
        <div class="grid grid-3" style="align-items: end">
          <MField label="Definition">
            <select v-model="selected" class="select">
              <option v-for="definition in definitions" :key="definition.code" :value="definition.code">{{ definition.name }}</option>
            </select>
          </MField>
          <MField label="Period"><input v-model="period" class="input mono" placeholder="2026-12" /></MField>
          <MField label="Value"><input v-model="value" class="input mono" type="number" step="0.01" /></MField>
        </div>
        <div class="row" style="justify-content: flex-end; margin-top: 12px">
          <MButton size="sm" :loading="busy" :disabled="value === ''" @click="record">Save record</MButton>
        </div>
      </MCard>

      <MCard title="Recorded history" subtitle="Most recent 200 entries" flush>
        <div v-if="!records.length" class="muted small" style="padding: 16px">No records yet.</div>
        <div class="table-wrap" v-else style="max-height: 360px; overflow-y: auto">
          <table class="lg">
            <thead><tr><th>Metric</th><th>Period</th><th>Value</th></tr></thead>
            <tbody>
              <tr v-for="row in records" :key="row.id">
                <td data-label="Metric"><span class="mono tiny">{{ row.definition_code }}</span></td>
                <td data-label="Period"><span class="mono tiny">{{ row.period }}</span></td>
                <td data-label="Value"><span class="mono small">{{ row.value }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </MCard>
    </div>
  </div>
</template>
