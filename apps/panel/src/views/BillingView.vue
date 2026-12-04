<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Check, CreditCard, Download, Landmark, Receipt, Sparkles, Upload, Wallet } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import { api, ApiError, download, upload } from '../api.ts'
import { money, timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Plan {
  code: string
  name: string
  price_idr: number
  vcpu: number
  ram_mb: number
  disk_gb: number
  bandwidth_gb: number
  max_projects: number
  max_domains: number
  max_databases: number
  build_priority: string
  sla: string
  badge: string | null
  features: string[]
}

interface Bank {
  id: string
  bank: string
  account_number: string
  account_name: string
}

interface Invoice {
  id: string
  number: string
  plan_code: string
  amount_idr: number
  unique_code: number
  status: string
  provider: string
  payment_url: string | null
  va_number: string | null
  qr_string: string | null
  expires_at: string
  paid_at: string | null
  created_at: string
  proof_count?: number
}

const ui = useUi()
const plans = ref<Plan[]>([])
const banks = ref<Bank[]>([])
const duitku = ref<{ enabled: boolean; mode: string }>({ enabled: false, mode: 'sandbox' })
const subscription = ref<{ plan_code: string; status: string; period_end: string } | null>(null)
const invoices = ref<Invoice[]>([])
const usage = ref({ projects: 0, databases: 0, domains: 0 })
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const checkoutOpen = ref(false)
const selectedPlan = ref<Plan | null>(null)
const method = ref<'manual' | 'duitku'>('manual')
const bankId = ref('')
const duitkuMethod = ref('VC')
const instructions = ref<Record<string, unknown> | null>(null)
const activeInvoice = ref<Invoice | null>(null)

const proofOpen = ref(false)
const proofInvoice = ref<Invoice | null>(null)
const proofFile = ref<File | null>(null)
const senderName = ref('')
const proofNote = ref('')

const quote = ref({ vcpu: 2, ramGb: 4, diskGb: 40, bandwidthGb: 500, databaseGb: 15 })
const quoteResult = ref<{ monthlyIdr: number; annualIdr: number; breakdown: { label: string; amount: number }[] } | null>(null)
const quoting = ref(false)

const paidTotal = computed(() =>
  invoices.value.filter((invoice) => invoice.status === 'paid').reduce((sum, invoice) => sum + invoice.amount_idr + invoice.unique_code, 0),
)
const pending = computed(() => invoices.value.filter((invoice) => invoice.status === 'pending'))

async function load(): Promise<void> {
  loading.value = true
  try {
    const [planResult, overview] = await Promise.all([
      api<{ plans: Plan[]; banks: Bank[]; duitku: { enabled: boolean; mode: string } }>('/api/v1/billing/plans'),
      api<{
        subscription: { plan_code: string; status: string; period_end: string } | null
        invoices: Invoice[]
        usage: { projects: number; databases: number; domains: number }
      }>('/api/v1/billing/overview'),
    ])
    plans.value = planResult.plans
    banks.value = planResult.banks
    duitku.value = planResult.duitku
    subscription.value = overview.subscription
    invoices.value = overview.invoices
    usage.value = overview.usage
    bankId.value ||= planResult.banks[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load billing'
  } finally {
    loading.value = false
  }
}

function startCheckout(plan: Plan): void {
  selectedPlan.value = plan
  instructions.value = null
  activeInvoice.value = null
  method.value = duitku.value.enabled ? 'duitku' : 'manual'
  checkoutOpen.value = true
}

async function checkout(): Promise<void> {
  if (!selectedPlan.value) return
  busy.value = true
  try {
    const result = await api<{ invoice: Invoice; instructions: Record<string, unknown> }>('/api/v1/billing/checkout', {
      body: {
        planCode: selectedPlan.value.code,
        method: method.value,
        ...(method.value === 'manual' ? { bankAccountId: bankId.value } : { paymentMethod: duitkuMethod.value }),
      },
    })
    instructions.value = result.instructions
    activeInvoice.value = result.invoice
    ui.toast('Invoice created', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Checkout failed', 'error')
  } finally {
    busy.value = false
  }
}

function openProof(invoice: Invoice): void {
  proofInvoice.value = invoice
  proofFile.value = null
  senderName.value = ''
  proofNote.value = ''
  proofOpen.value = true
}

async function submitProof(): Promise<void> {
  if (!proofFile.value || !proofInvoice.value || senderName.value.trim().length < 2) return
  busy.value = true
  try {
    const form = new FormData()
    form.append('file', proofFile.value)
    form.append('senderName', senderName.value.trim())
    if (proofNote.value) form.append('note', proofNote.value)
    await upload(`/api/v1/billing/invoices/${proofInvoice.value.id}/proof`, form)
    ui.toast('Proof uploaded — the billing team will verify it', 'ok')
    proofOpen.value = false
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Upload failed', 'error')
  } finally {
    busy.value = false
  }
}

async function receipt(invoice: Invoice): Promise<void> {
  try {
    await download(`/api/v1/billing/invoices/${invoice.id}/receipt`, `${invoice.number}.pdf`)
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Receipt unavailable', 'error')
  }
}

async function cancel(invoice: Invoice): Promise<void> {
  try {
    await api(`/api/v1/billing/invoices/${invoice.id}/cancel`, { body: {} })
    ui.toast('Invoice cancelled', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Cancel failed', 'error')
  }
}

async function calculate(): Promise<void> {
  quoting.value = true
  try {
    quoteResult.value = await api('/api/v1/billing/quote', { body: quote.value })
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Quote failed', 'error')
  } finally {
    quoting.value = false
  }
}

function selectPlanForQuote(): void {
  const custom = plans.value.find((plan) => plan.code === 'custom')
  if (custom) startCheckout(custom)
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Billing &amp; Plans</h1>
        <p>
          Duitku for QRIS, virtual accounts and e-wallets; manual transfer for everything else. Paid invoices apply
          the plan immediately through the internal event bus.
        </p>
      </div>
      <div class="page-head__actions">
        <span class="chip" :class="duitku.enabled ? 'ok' : 'neutral'">
          Duitku {{ duitku.enabled ? duitku.mode : 'not configured' }}
        </span>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="Current plan" :value="subscription?.plan_code ?? '—'" :hint="`renews ${timeAgo(subscription?.period_end)}`" tone="blue" />
      <MStat label="Lifetime paid" :value="money(paidTotal)" />
      <MStat label="Pending invoices" :value="pending.length" tone="gold" hint="awaiting payment or verification" />
      <MStat label="Projects" :value="usage.projects" :hint="`${usage.databases} databases`" />
    </div>

    <MCard title="Plans" subtitle="Hobby and Community are free; Community requires verification">
      <div class="plans">
        <div
          v-for="plan in plans"
          :key="plan.code"
          class="plan"
          :class="{ 'plan--active': subscription?.plan_code === plan.code, 'plan--featured': plan.badge === 'Popular' }"
        >
          <div class="row-between">
            <div>
              <div class="row" style="gap: 8px">
                <strong style="font-family: var(--font-display); font-size: 15px">{{ plan.name }}</strong>
                <span v-if="plan.badge" class="chip gold">{{ plan.badge }}</span>
              </div>
              <div class="tiny faint">{{ plan.sla }}</div>
            </div>
            <div class="plan__price">
              <span class="strong">{{ plan.price_idr ? money(plan.price_idr) : 'Free' }}</span>
              <span class="tiny faint">{{ plan.price_idr ? '/ month' : '' }}</span>
            </div>
          </div>
          <ul class="plan__features">
            <li v-for="feature in plan.features" :key="feature"><Check :size="13" />{{ feature }}</li>
          </ul>
          <div class="row-between" style="margin-top: auto; padding-top: 12px">
            <span class="tiny faint">{{ plan.vcpu }} vCPU · {{ plan.ram_mb / 1024 }} GB · {{ plan.disk_gb }} GB</span>
            <MButton
              v-if="plan.price_idr > 0"
              size="sm"
              :variant="subscription?.plan_code === plan.code ? 'secondary' : 'primary'"
              @click="startCheckout(plan)"
            >
              {{ subscription?.plan_code === plan.code ? 'Renew' : 'Choose' }}
            </MButton>
            <RouterLink v-else-if="plan.code === 'community'" to="/community">
              <MButton size="sm" variant="secondary">Apply</MButton>
            </RouterLink>
            <span v-else class="chip neutral">included</span>
          </div>
        </div>
      </div>
    </MCard>

    <div class="split">
      <MCard title="Invoices" subtitle="Manual and Duitku transactions" flush>
        <div v-if="!invoices.length" class="muted small" style="padding: 18px">No invoices yet.</div>
        <div v-else class="table-wrap">
          <table class="lg">
            <thead><tr><th>Invoice</th><th>Plan</th><th>Provider</th><th>Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              <tr v-for="invoice in invoices" :key="invoice.id">
                <td data-label="Invoice">
                  <div class="mono small">{{ invoice.number }}</div>
                  <div class="tiny faint">{{ timeAgo(invoice.created_at) }}</div>
                </td>
                <td data-label="Plan"><span class="chip">{{ invoice.plan_code }}</span></td>
                <td data-label="Provider"><span class="tiny">{{ invoice.provider }}</span></td>
                <td data-label="Total">
                  <div class="mono small">{{ money(invoice.amount_idr + invoice.unique_code) }}</div>
                  <div v-if="invoice.unique_code" class="tiny faint">incl. {{ invoice.unique_code }} unique</div>
                </td>
                <td data-label="Status">
                  <MPill :status="invoice.status" />
                  <div v-if="invoice.proof_count" class="tiny faint">{{ invoice.proof_count }} proof</div>
                </td>
                <td data-label="">
                  <div class="row" style="gap: 2px; justify-content: flex-end; flex-wrap: wrap">
                    <MButton v-if="invoice.status === 'paid'" size="sm" variant="ghost" @click="receipt(invoice)">
                      <template #icon><Download :size="13" /></template>Receipt
                    </MButton>
                    <MButton
                      v-if="invoice.status === 'pending' && invoice.provider === 'manual'"
                      size="sm"
                      variant="secondary"
                      @click="openProof(invoice)"
                    >
                      <template #icon><Upload :size="13" /></template>Upload proof
                    </MButton>
                    <a v-if="invoice.payment_url" :href="invoice.payment_url" target="_blank" rel="noopener">
                      <MButton size="sm" variant="secondary">Pay</MButton>
                    </a>
                    <MButton v-if="invoice.status === 'pending'" size="sm" variant="ghost" @click="cancel(invoice)">Cancel</MButton>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </MCard>

      <div class="stack">
        <MCard title="Custom plan calculator" subtitle="Drag the resources; the quote is computed server-side" accent="gold">
          <div class="stack-sm">
            <MField :label="`vCPU — ${quote.vcpu}`"><input v-model.number="quote.vcpu" type="range" min="1" max="32" class="range" /></MField>
            <MField :label="`RAM — ${quote.ramGb} GB`"><input v-model.number="quote.ramGb" type="range" min="1" max="128" class="range" /></MField>
            <MField :label="`NVMe — ${quote.diskGb} GB`"><input v-model.number="quote.diskGb" type="range" min="10" max="1000" step="10" class="range" /></MField>
            <MField :label="`Bandwidth — ${quote.bandwidthGb} GB`"><input v-model.number="quote.bandwidthGb" type="range" min="50" max="5000" step="50" class="range" /></MField>
            <MField :label="`Database — ${quote.databaseGb} GB`"><input v-model.number="quote.databaseGb" type="range" min="0" max="500" step="5" class="range" /></MField>
            <div class="row-between">
              <span class="small muted">Monthly estimate</span>
              <strong class="mono">{{ quoteResult ? money(quoteResult.monthlyIdr) : money(49000) }}</strong>
            </div>
            <div class="row" style="gap: 8px; justify-content: flex-end">
              <MButton size="sm" variant="secondary" :loading="quoting" @click="calculate">Calculate</MButton>
              <MButton size="sm" @click="selectPlanForQuote">Order custom</MButton>
            </div>
            <div v-if="quoteResult" class="stack-sm">
              <hr class="glass-line" />
              <div v-for="line in quoteResult.breakdown" :key="line.label" class="row-between tiny">
                <span class="muted">{{ line.label }}</span>
                <span class="mono">{{ money(line.amount) }}</span>
              </div>
            </div>
          </div>
        </MCard>

        <MCard title="Bank accounts" subtitle="Destinations for manual transfer">
          <div v-for="bank in banks" :key="bank.id" class="list-row">
            <Landmark :size="15" class="muted" />
            <div class="grow">
              <div class="strong small">{{ bank.bank }}</div>
              <div class="tiny faint mono">{{ bank.account_number }} · {{ bank.account_name }}</div>
            </div>
          </div>
          <p v-if="!banks.length" class="muted small">No active bank accounts. Add them in the ops panel.</p>
        </MCard>
      </div>
    </div>

    <MSheet :open="checkoutOpen" :title="`Checkout · ${selectedPlan?.name ?? ''}`" subtitle="The invoice is created before any provider call" @close="checkoutOpen = false">
      <div class="stack-sm">
        <div class="grid grid-2">
          <MField label="Payment method">
            <select v-model="method" class="select">
              <option value="manual">Manual bank transfer</option>
              <option value="duitku" :disabled="!duitku.enabled">Duitku{{ duitku.enabled ? '' : ' (not configured)' }}</option>
            </select>
          </MField>
          <MField v-if="method === 'manual'" label="Destination bank">
            <select v-model="bankId" class="select">
              <option v-for="bank in banks" :key="bank.id" :value="bank.id">{{ bank.bank }}</option>
            </select>
          </MField>
          <MField v-else label="Duitku channel">
            <select v-model="duitkuMethod" class="select">
              <option value="VC">Virtual Account</option>
              <option value="QRIS">QRIS</option>
              <option value="OV">OVO</option>
              <option value="DA">DANA</option>
              <option value="SA">ShopeePay</option>
              <option value="LQ">LinkAja</option>
              <option value="A1">Alfamart</option>
              <option value="I1">Indomaret</option>
              <option value="CC">Credit card</option>
            </select>
          </MField>
        </div>
        <div class="row-between glass-quiet" style="padding: 11px 13px">
          <span class="small">Plan amount</span>
          <strong class="mono">{{ money(selectedPlan?.price_idr ?? 0) }}</strong>
        </div>

        <div v-if="instructions" class="alert alert--info" style="display: block">
          <strong>Payment instructions</strong>
          <div v-if="instructions.provider === 'manual'" class="stack-sm" style="margin-top: 8px">
            <div class="row-between small"><span>Transfer exactly</span><strong class="mono">{{ money(Number(instructions.totalIdr)) }}</strong></div>
            <div class="row-between small"><span>Unique code</span><span class="mono">{{ instructions.uniqueCode }}</span></div>
            <div class="row-between small"><span>Expires</span><span class="mono">{{ timeAgo(String(instructions.expiresAt)) }}</span></div>
            <p class="tiny">Upload the transfer proof from the invoice row once sent.</p>
          </div>
          <div v-else class="stack-sm" style="margin-top: 8px">
            <a v-if="instructions.paymentUrl" :href="String(instructions.paymentUrl)" target="_blank" rel="noopener" class="small">
              Open the Duitku payment page
            </a>
            <div v-if="instructions.vaNumber" class="row-between small"><span>Virtual account</span><span class="mono">{{ instructions.vaNumber }}</span></div>
            <div v-if="instructions.qrString" class="tiny mono" style="word-break: break-all">{{ instructions.qrString }}</div>
          </div>
        </div>
        <p v-if="!duitku.enabled" class="alert alert--warn">
          Duitku keys are not set on this deployment. Set <span class="mono">DUITKU_MERCHANT_CODE</span> and
          <span class="mono">DUITKU_API_KEY</span> to enable gateway checkout; manual transfer is fully live.
        </p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="checkoutOpen = false">Close</MButton>
        <MButton
          v-if="!activeInvoice"
          :loading="busy"
          :disabled="method === 'manual' && (selectedPlan?.price_idr ?? 0) <= 0"
          @click="checkout"
        >
          <template #icon><CreditCard :size="14" /></template>Create invoice
        </MButton>
        <MButton v-else variant="secondary" @click="checkoutOpen = false; openProof(activeInvoice!)">
          <template #icon><Wallet :size="14" /></template>Upload proof
        </MButton>
      </template>
    </MSheet>

    <MSheet :open="proofOpen" :title="`Transfer proof · ${proofInvoice?.number ?? ''}`" subtitle="JPG, PNG or PDF up to 5 MB" @close="proofOpen = false">
      <div class="stack-sm">
        <MField label="Proof file">
          <input type="file" accept="image/jpeg,image/png,application/pdf" class="input" @change="proofFile = ($event.target as HTMLInputElement).files?.[0] ?? null" />
        </MField>
        <MField label="Sender name" for-id="sender">
          <input id="sender" v-model="senderName" class="input" placeholder="Name on the transfer" />
        </MField>
        <MField label="Note (optional)">
          <input v-model="proofNote" class="input" placeholder="Transferred from BCA a.n. …" />
        </MField>
        <p class="tiny faint">
          Total due: <span class="mono">{{ money((proofInvoice?.amount_idr ?? 0) + (proofInvoice?.unique_code ?? 0)) }}</span>
        </p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="proofOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!proofFile || senderName.trim().length < 2" @click="submitProof">
          <template #icon><Receipt :size="14" /></template>Submit proof
        </MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.plans {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(258px, 1fr));
  gap: 12px;
}

.plan {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: var(--r-md);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-strong);
  min-height: 300px;
}

.plan--active {
  border-color: rgba(11, 94, 215, 0.4);
  box-shadow: 0 0 0 3px rgba(11, 94, 215, 0.08);
}

.plan--featured {
  background: linear-gradient(170deg, rgba(250, 204, 21, 0.12), var(--glass-strong) 60%);
}

.plan__price {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  line-height: 1.2;
}

.plan__features {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.plan__features li {
  display: flex;
  gap: 7px;
  align-items: flex-start;
  font-size: 12px;
  color: var(--ink-soft);
  line-height: 1.45;
}

.plan__features svg {
  color: var(--success);
  flex: 0 0 auto;
  margin-top: 2px;
}

.range {
  width: 100%;
  accent-color: var(--maleo-blue);
}

@media (max-width: 760px) {
  .grid.grid-4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
