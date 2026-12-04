<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Check, Receipt, X } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import { api, ApiError } from '../api.ts'
import { money, timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Proof {
  id: string
  invoice_id: string
  invoice_number: string
  sender_name: string
  note: string | null
  amount_idr: number
  unique_code: number
  plan_code: string
  user_email: string
  org_name: string
  file_name: string
  mime: string
  created_at: string
}

interface Revenue {
  totals: { mrr: number; count: number }
  byPlanMonth: { plan_code: string; total: number; month: string }[]
  pendingManual: number
}

interface Invoice {
  id: string
  number: string
  status: string
  amount_idr: number
  unique_code: number
  plan_code: string
  org_name: string
  user_email: string
  created_at: string
}

const ui = useUi()
const revenue = ref<Revenue | null>(null)
const proofs = ref<Proof[]>([])
const invoices = ref<Invoice[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const reviewOpen = ref(false)
const activeProof = ref<Proof | null>(null)
const decision = ref<'approve' | 'reject'>('approve')
const note = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    const [revenueResult, queue, invoiceList] = await Promise.all([
      api<Revenue>('/api/v1/billing/revenue'),
      api<{ proofs: Proof[] }>('/api/v1/billing/queue'),
      api<{ invoices: Invoice[] }>('/api/v1/billing/invoices'),
    ])
    revenue.value = revenueResult
    proofs.value = queue.proofs
    invoices.value = invoiceList.invoices
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load finance data'
  } finally {
    loading.value = false
  }
}

function openReview(proof: Proof, choice: 'approve' | 'reject'): void {
  activeProof.value = proof
  decision.value = choice
  note.value = ''
  reviewOpen.value = true
}

async function submit(): Promise<void> {
  if (!activeProof.value) return
  busy.value = true
  try {
    await api(`/api/v1/billing/proofs/${activeProof.value.id}/review`, {
      body: { decision: decision.value, note: note.value || undefined },
    })
    ui.toast(decision.value === 'approve' ? 'Payment approved — plan applied' : 'Proof rejected', 'ok')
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
        <h1>Finance Ops</h1>
        <p>Approving a transfer marks the invoice paid, issues the receipt and applies the plan through the event bus.</p>
      </div>
      <div class="page-head__actions">
        <span class="chip" :class="revenue?.pendingManual ? 'gold' : 'ok'">{{ revenue?.pendingManual ?? 0 }} pending</span>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="Collected" :value="revenue ? money(revenue.totals.mrr) : '—'" tone="blue" hint="paid invoices, all time" />
      <MStat label="Paid invoices" :value="revenue ? revenue.totals.count : '—'" />
      <MStat label="Manual queue" :value="revenue ? revenue.pendingManual : '—'" tone="gold" />
      <MStat
        label="Avg invoice"
        :value="revenue ? money(revenue.totals.count ? Math.round(revenue.totals.mrr / revenue.totals.count) : 0) : '—'"
      />
    </div>

    <div class="split">
      <MCard title="Manual verification queue" subtitle="FIFO by upload time" flush>
        <div v-if="loading" class="skeleton" style="height: 90px; margin: 16px" />
        <MEmpty v-else-if="!proofs.length" title="Queue is clear" description="No transfer proofs are waiting for review." />
        <div v-for="proof in proofs" :key="proof.id" class="proof">
          <div class="row-between proof__head">
            <div class="proof__who">
              <div class="strong small">{{ proof.sender_name }}</div>
              <div class="tiny faint">{{ proof.org_name }} · {{ proof.user_email }}</div>
            </div>
            <div class="proof__amount">
              <div class="mono small">{{ money(proof.amount_idr + proof.unique_code) }}</div>
              <div class="tiny faint mono">{{ proof.invoice_number }}</div>
            </div>
          </div>
          <div class="row-between proof__meta">
            <div class="row wrap proof__tags">
              <span class="chip">{{ proof.plan_code }}</span>
              <span class="chip neutral">{{ proof.mime }}</span>
              <span class="tiny faint proof__file" :title="proof.file_name">{{ proof.file_name }}</span>
            </div>
            <span class="tiny faint proof__time">{{ timeAgo(proof.created_at) }}</span>
          </div>
          <p v-if="proof.note" class="tiny muted" style="margin-top: 6px">{{ proof.note }}</p>
          <div class="row" style="gap: 6px; justify-content: flex-end; margin-top: 10px">
            <MButton size="sm" variant="secondary" :loading="busy" @click="openReview(proof, 'reject')">
              <template #icon><X :size="13" /></template>Reject
            </MButton>
            <MButton size="sm" :loading="busy" @click="openReview(proof, 'approve')">
              <template #icon><Check :size="13" /></template>Approve
            </MButton>
          </div>
        </div>
      </MCard>

      <MCard title="Revenue by plan" subtitle="Paid invoices grouped by month" accent="gold">
        <MEmpty v-if="!revenue?.byPlanMonth.length" compact title="No payments yet" />
        <div v-for="row in revenue?.byPlanMonth ?? []" :key="`${row.month}-${row.plan_code}`" class="list-row">
          <span class="mono tiny">{{ row.month }}</span>
          <span class="chip">{{ row.plan_code }}</span>
          <span class="grow" />
          <span class="mono small">{{ money(row.total) }}</span>
        </div>
        <hr class="glass-line" style="margin: 12px 0" />
        <div class="row" style="gap: 8px">
          <Receipt :size="15" class="muted" />
          <p class="tiny faint">
            Receipts are generated as single-page PDFs by the control plane and streamed from
            <span class="mono">/api/v1/billing/invoices/:id/receipt</span>.
          </p>
        </div>
      </MCard>
    </div>

    <MCard title="Recent invoices" subtitle="Latest 100 across all tenants" flush>
      <div class="table-wrap">
        <table class="lg">
          <thead>
            <tr><th>Number</th><th>Organization</th><th>Plan</th><th>Amount</th><th>Status</th><th>Receipt</th></tr>
          </thead>
          <tbody>
            <tr v-for="inv in invoices" :key="inv.id">
              <td data-label="Number"><span class="mono tiny">{{ inv.number }}</span></td>
              <td data-label="Organization"><span class="small">{{ inv.org_name }}</span><div class="tiny faint">{{ inv.user_email }}</div></td>
              <td data-label="Plan"><span class="chip">{{ inv.plan_code }}</span></td>
              <td data-label="Amount"><span class="mono small">{{ money(inv.amount_idr + inv.unique_code) }}</span></td>
              <td data-label="Status"><span class="chip" :class="inv.status === 'paid' ? 'ok' : ''">{{ inv.status }}</span></td>
              <td data-label="Receipt">
                <a v-if="inv.status === 'paid'" :href="`/api/v1/billing/invoices/${inv.id}/receipt`" target="_blank" rel="noopener">
                  <MButton size="sm" variant="ghost">PDF</MButton>
                </a>
                <span v-else class="tiny faint">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <MEmpty v-if="!invoices.length" compact title="No invoices yet" description="Invoices appear here once a subscription is checked out." />
    </MCard>

    <MSheet :open="reviewOpen" :title="decision === 'approve' ? 'Approve transfer' : 'Reject transfer'" :subtitle="activeProof?.invoice_number" @close="reviewOpen = false">
      <div class="stack-sm">
        <div class="glass-quiet" style="padding: 11px 13px">
          <div class="row-between small"><span>Sender</span><strong>{{ activeProof?.sender_name }}</strong></div>
          <div class="row-between small"><span>Amount</span><strong class="mono">{{ money((activeProof?.amount_idr ?? 0) + (activeProof?.unique_code ?? 0)) }}</strong></div>
        </div>
        <MField :label="decision === 'approve' ? 'Internal note (optional)' : 'Reason (sent to the customer)'">
          <textarea v-model="note" class="textarea" rows="3" :placeholder="decision === 'approve' ? 'Matched against BCA statement' : 'Amount does not match the unique code'" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="reviewOpen = false">Cancel</MButton>
        <MButton :variant="decision === 'approve' ? 'primary' : 'danger'" :loading="busy" @click="submit">
          Confirm {{ decision }}
        </MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.proof {
  padding: 13px 16px;
  border-bottom: 1px solid var(--glass-hairline);
}
.proof__who,
.proof__amount {
  min-width: 0;
}
.proof__amount {
  text-align: right;
}
.proof__meta {
  margin-top: 8px;
  align-items: flex-start;
}
.proof__tags {
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}
.proof__file {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 560px) {
  /* Stack sender and amount so a long filename or amount cannot clip. */
  .proof__head {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
  .proof__amount {
    text-align: left;
  }
  .proof__meta {
    flex-direction: column;
    gap: 4px;
  }
}

@media (max-width: 760px) {
  .grid.grid-4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.proof:last-child {
  border-bottom: 0;
}
</style>
