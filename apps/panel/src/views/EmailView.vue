<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, Mail, Plus, RefreshCw, Trash2 } from 'lucide-vue-next'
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

interface MailDomain {
  id: string
  project_id: string
  project_name: string
  domain: string
  dkim_selector: string
  dkim_public: string
  status: string
  created_at: string
  mailboxCount: number
  zoneFound: boolean
  dns: { type: string; name: string; value: string; priority?: number }[]
}

interface Mailbox {
  id: string
  mail_domain_id: string
  local_part: string
  quota_mb: number
  status: string
  created_at: string
}

interface Forwarder {
  id: string
  mail_domain_id: string
  source: string
  destination: string
  created_at: string
}

interface Payload {
  domains: MailDomain[]
  mailboxes: Mailbox[]
  forwarders: Forwarder[]
  projects: { id: string; name: string }[]
  transport: { mta: boolean; note: string }
}

const ui = useUi()
const data = ref<Payload | null>(null)
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const domainOpen = ref(false)
const domainProject = ref('')
const domainName = ref('')

const mailboxOpen = ref(false)
const mailboxDomain = ref('')
const localPart = ref('')
const password = ref('')
const quotaMb = ref(1024)

const forwardOpen = ref(false)
const forwardDomain = ref('')
const forwardSource = ref('')
const forwardDestination = ref('')

const totalMailboxes = computed(() => data.value?.mailboxes.length ?? 0)

function mailboxesFor(domainId: string): Mailbox[] {
  return (data.value?.mailboxes ?? []).filter((box) => box.mail_domain_id === domainId)
}

function forwardersFor(domainId: string): Forwarder[] {
  return (data.value?.forwarders ?? []).filter((row) => row.mail_domain_id === domainId)
}

async function load(): Promise<void> {
  loading.value = true
  try {
    data.value = await api<Payload>('/api/v1/mail')
    domainProject.value ||= data.value.projects[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load mail configuration'
  } finally {
    loading.value = false
  }
}

async function addDomain(): Promise<void> {
  if (!domainProject.value || !domainName.value.trim()) return
  busy.value = true
  try {
    await api(`/api/v1/projects/${domainProject.value}/mail/domains`, { body: { domain: domainName.value.trim().toLowerCase() } })
    ui.toast('Mail domain created with a fresh DKIM key', 'ok')
    domainOpen.value = false
    domainName.value = ''
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not create the mail domain', 'error')
  } finally {
    busy.value = false
  }
}

function openMailbox(domain: MailDomain): void {
  mailboxDomain.value = domain.id
  localPart.value = ''
  password.value = ''
  quotaMb.value = 1024
  mailboxOpen.value = true
}

async function addMailbox(): Promise<void> {
  if (!mailboxDomain.value || !localPart.value.trim() || password.value.length < 10) return
  busy.value = true
  try {
    const result = await api<{ address: string }>(`/api/v1/mail/domains/${mailboxDomain.value}/mailboxes`, {
      body: { localPart: localPart.value.trim(), password: password.value, quotaMb: quotaMb.value },
    })
    ui.toast(`Mailbox ${result.address} created`, 'ok')
    mailboxOpen.value = false
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not create the mailbox', 'error')
  } finally {
    busy.value = false
  }
}

function openForwarder(domain: MailDomain): void {
  forwardDomain.value = domain.id
  forwardSource.value = ''
  forwardDestination.value = ''
  forwardOpen.value = true
}

async function addForwarder(): Promise<void> {
  if (!forwardDomain.value || !forwardSource.value.trim() || !forwardDestination.value.trim()) return
  busy.value = true
  try {
    await api(`/api/v1/mail/domains/${forwardDomain.value}/forwarders`, {
      body: { source: forwardSource.value.trim(), destination: forwardDestination.value.trim() },
    })
    ui.toast('Forwarder created', 'ok')
    forwardOpen.value = false
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not create the forwarder', 'error')
  } finally {
    busy.value = false
  }
}

async function remove(path: string, label: string): Promise<void> {
  if (!window.confirm(`Delete ${label}?`)) return
  try {
    await api(path, { method: 'DELETE' })
    ui.toast('Deleted', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  }
}

async function copyDkim(domain: MailDomain): Promise<void> {
  try {
    const result = await api<{ recordName: string; recordValue: string }>(`/api/v1/mail/domains/${domain.id}/dkim`)
    await navigator.clipboard.writeText(`${result.recordName} TXT "${result.recordValue}"`)
    ui.toast('DKIM record copied', 'info')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not read the DKIM record', 'error')
  }
}

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    ui.toast('Copied', 'info')
  } catch {
    ui.toast('Clipboard unavailable', 'error')
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Email Services</h1>
        <p>
          Mail domains, mailboxes and forwarders with a real DKIM key pair per domain. SPF, DKIM and DMARC records are
          written into the matching DNS zone automatically.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
        <MButton size="sm" :disabled="!data?.projects.length" @click="domainOpen = true">
          <template #icon><Plus :size="15" /></template>
          New mail domain
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>
    <p v-else-if="data && !data.transport.mta" class="alert alert--warn">
      <Mail :size="15" />
      <span>{{ data.transport.note }}</span>
    </p>

    <div class="grid grid-4">
      <MStat label="Mail domains" :value="data?.domains.length ?? 0" />
      <MStat label="Mailboxes" :value="totalMailboxes" tone="blue" hint="Argon2id password hashes" />
      <MStat label="Forwarders" :value="data?.forwarders.length ?? 0" tone="gold" hint="local part → address" />
      <MStat label="Delivery" :value="data?.transport.mta ? 'online' : 'no MTA'" hint="Postfix / Dovecot on a node" />
    </div>

    <MEmpty
      v-if="!loading && !data?.domains.length"
      title="No mail domains"
      description="Add a domain to generate its DKIM key and mail DNS records."
    >
      <template #action>
        <MButton size="sm" :disabled="!data?.projects.length" @click="domainOpen = true">Add mail domain</MButton>
      </template>
    </MEmpty>

    <MCard
      v-for="domain in data?.domains ?? []"
      :key="domain.id"
      :title="domain.domain"
      :subtitle="`${domain.project_name} · DKIM selector ${domain.dkim_selector} · created ${timeAgo(domain.created_at)}`"
      flush
    >
      <template #actions>
        <div class="row" style="gap: 4px">
          <MPill :status="domain.status" />
          <MButton size="sm" variant="ghost" @click="copyDkim(domain)">
            <template #icon><Copy :size="13" /></template>
            DKIM
          </MButton>
          <MButton size="sm" variant="ghost" @click="openMailbox(domain)">
            <template #icon><Plus :size="13" /></template>
            Mailbox
          </MButton>
          <MButton size="sm" variant="ghost" @click="openForwarder(domain)">
            <template #icon><Plus :size="13" /></template>
            Forwarder
          </MButton>
          <MButton size="sm" variant="ghost" @click="remove(`/api/v1/mail/domains/${domain.id}`, `mail domain ${domain.domain}`)">
            <template #icon><Trash2 :size="13" /></template>
          </MButton>
        </div>
      </template>

      <div class="mail-grid">
        <div>
          <h3 class="section-title">Mailboxes</h3>
          <div v-if="!mailboxesFor(domain.id).length" class="tiny faint">No mailboxes yet.</div>
          <div v-for="box in mailboxesFor(domain.id)" :key="box.id" class="list-row">
            <div class="grow">
              <div class="mono small break">{{ box.local_part }}@{{ domain.domain }}</div>
              <div class="tiny faint">{{ box.quota_mb }} MB quota</div>
            </div>
            <MPill :status="box.status" />
            <MButton size="sm" variant="ghost" @click="remove(`/api/v1/mail/mailboxes/${box.id}`, `mailbox ${box.local_part}@${domain.domain}`)">
              <template #icon><Trash2 :size="13" /></template>
            </MButton>
          </div>
        </div>

        <div>
          <h3 class="section-title">Forwarders</h3>
          <div v-if="!forwardersFor(domain.id).length" class="tiny faint">No forwarders yet.</div>
          <div v-for="row in forwardersFor(domain.id)" :key="row.id" class="list-row">
            <div class="grow">
              <div class="mono small break">{{ row.source }}@{{ domain.domain }}</div>
              <div class="tiny faint">→ {{ row.destination }}</div>
            </div>
            <MButton size="sm" variant="ghost" @click="remove(`/api/v1/mail/forwarders/${row.id}`, `forwarder ${row.source}`)">
              <template #icon><Trash2 :size="13" /></template>
            </MButton>
          </div>
        </div>
      </div>

      <div class="dns-block">
        <div class="row-between">
          <h3 class="section-title" style="margin: 0">Required DNS</h3>
          <span :class="['chip', domain.zoneFound ? 'ok' : 'gold']">
            {{ domain.zoneFound ? 'zone found' : 'no zone in this organization' }}
          </span>
        </div>
        <div class="table-wrap" style="margin-top: 8px">
          <table class="lg">
            <thead>
              <tr><th>Type</th><th>Name</th><th>Value</th><th aria-label="Copy" /></tr>
            </thead>
            <tbody>
              <tr v-for="record in domain.dns" :key="`${record.type}-${record.name}`">
                <td data-label="Type"><span class="chip">{{ record.type }}</span></td>
                <td data-label="Name"><span class="mono small">{{ record.name }}</span></td>
                <td data-label="Value"><span class="mono tiny break">{{ record.value }}</span></td>
                <td data-label="">
                  <MButton
                    v-if="!record.name.endsWith('_domainkey')"
                    size="sm"
                    variant="ghost"
                    @click="copy(`${record.type} ${record.name} ${record.value}`)"
                  >
                    <template #icon><Copy :size="13" /></template>
                  </MButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </MCard>

    <MSheet :open="domainOpen" title="New mail domain" subtitle="Generates an RSA-2048 DKIM key pair" @close="domainOpen = false">
      <div class="stack-sm">
        <MField label="Project" for-id="mail-project">
          <select id="mail-project" v-model="domainProject" class="select">
            <option v-for="project in data?.projects ?? []" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
        </MField>
        <MField label="Domain" for-id="mail-domain" hint="Must be a domain you control">
          <input id="mail-domain" v-model="domainName" class="input mono" placeholder="example.com" @keyup.enter="addDomain" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="domainOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!domainName.trim() || !domainProject" @click="addDomain">Create domain</MButton>
      </template>
    </MSheet>

    <MSheet :open="mailboxOpen" title="New mailbox" @close="mailboxOpen = false">
      <div class="stack-sm">
        <MField label="Local part" for-id="mbox-local" hint="The part before @">
          <input id="mbox-local" v-model="localPart" class="input mono" placeholder="hello" />
        </MField>
        <MField label="Password" for-id="mbox-pass" hint="At least 10 characters, stored as Argon2id">
          <input id="mbox-pass" v-model="password" class="input" type="password" autocomplete="new-password" />
        </MField>
        <MField label="Quota (MB)" for-id="mbox-quota">
          <input id="mbox-quota" v-model.number="quotaMb" class="input" type="number" min="128" max="51200" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="mailboxOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!localPart.trim() || password.length < 10" @click="addMailbox">Create mailbox</MButton>
      </template>
    </MSheet>

    <MSheet :open="forwardOpen" title="New forwarder" @close="forwardOpen = false">
      <div class="stack-sm">
        <MField label="Source local part" for-id="fwd-source" hint="Matches the mail domain">
          <input id="fwd-source" v-model="forwardSource" class="input mono" placeholder="info" />
        </MField>
        <MField label="Destination address" for-id="fwd-dest">
          <input id="fwd-dest" v-model="forwardDestination" class="input mono" placeholder="you@example.org" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="forwardOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!forwardSource.trim() || !forwardDestination.trim()" @click="addForwarder">Add forwarder</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
/* The domain card carries up to five header actions; let them wrap instead of
   being clipped on narrow viewports. */
:deep(.m-card__head) {
  flex-wrap: wrap;
  gap: 10px;
}

:deep(.m-card__actions),
:deep(.m-card__actions .row) {
  flex-wrap: wrap;
  row-gap: 6px;
}

.mail-grid {
  display: grid;
  gap: 18px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 16px;
}

.section-title {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-faint);
  margin-bottom: 10px;
}

.dns-block {
  padding: 0 16px 16px;
}

.break {
  overflow-wrap: anywhere;
  word-break: normal;
}

@media (max-width: 900px) {
  .mail-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
