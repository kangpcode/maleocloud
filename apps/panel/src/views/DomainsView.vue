<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, Globe, Plus, RefreshCw, Trash2 } from 'lucide-vue-next'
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

interface Zone {
  id: string
  project_id: string
  project_name: string
  domain: string
  created_at: string
}

interface RecordRow {
  id: string
  zone_id: string
  type: string
  name: string
  value: string
  ttl: number
  priority: number | null
}

interface Payload {
  routes: { id: string; hostname: string; path_prefix: string; tls: number; project_id: string; project_name: string; deployment_status: string | null; created_at: string }[]
  zones: Zone[]
  records: RecordRow[]
  certificates: { id: string; hostname: string; issuer: string; status: string; issued_at: string | null; expires_at: string | null }[]
  plan: { name: string; max_domains: number }
  usage: { domains: number }
  gives: { acme: string; nameservers: string[]; serverIp?: string; serverIpSource?: string; instructions?: string }
}

const ui = useUi()
const data = ref<Payload | null>(null)
const projects = ref<{ id: string; name: string }[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)

async function copy(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    ui.toast('Copied', 'info')
  } catch {
    ui.toast('Clipboard unavailable', 'error')
  }
}

const serverIpSourceLabel = computed(() => {
  switch (data.value?.gives.serverIpSource) {
    case 'settings':
      return 'set by administrator'
    case 'detected':
      return 'auto-detected'
    case 'env':
      return 'from server config'
    default:
      return 'not configured'
  }
})

const zoneOpen = ref(false)
const zoneProject = ref('')
const zoneDomain = ref('')

const recordOpen = ref(false)
const recordZone = ref('')
const recordType = ref('A')
const recordName = ref('@')
const recordValue = ref('')
const recordTtl = ref(3600)
const recordPriority = ref<number | null>(null)

const zoneGroups = computed(() =>
  (data.value?.zones ?? []).map((zone) => ({
    zone,
    records: (data.value?.records ?? []).filter((record) => record.zone_id === zone.id),
  })),
)

async function load(): Promise<void> {
  loading.value = true
  try {
    const [domains, projectResult] = await Promise.all([
      api<Payload>('/api/v1/domains'),
      api<{ projects: { id: string; name: string }[] }>('/api/v1/projects'),
    ])
    data.value = domains
    projects.value = projectResult.projects
    zoneProject.value ||= projectResult.projects[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load domains'
  } finally {
    loading.value = false
  }
}

async function addZone(): Promise<void> {
  if (!zoneProject.value || !zoneDomain.value.trim()) return
  busy.value = true
  try {
    await api(`/api/v1/projects/${zoneProject.value}/dns`, { body: { domain: zoneDomain.value.trim().toLowerCase() } })
    ui.toast('DNS zone created', 'ok')
    zoneOpen.value = false
    zoneDomain.value = ''
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not create the zone', 'error')
  } finally {
    busy.value = false
  }
}

function openRecord(zone: Zone): void {
  recordZone.value = zone.id
  recordType.value = 'A'
  recordName.value = '@'
  recordValue.value = ''
  recordTtl.value = 3600
  recordPriority.value = null
  recordOpen.value = true
}

async function addRecord(): Promise<void> {
  if (!recordZone.value || !recordValue.value.trim()) return
  busy.value = true
  try {
    await api(`/api/v1/dns/${recordZone.value}/records`, {
      body: {
        type: recordType.value,
        name: recordName.value.trim() || '@',
        value: recordValue.value.trim(),
        ttl: recordTtl.value,
        ...(recordPriority.value !== null ? { priority: recordPriority.value } : {}),
      },
    })
    ui.toast('DNS record added', 'ok')
    recordOpen.value = false
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not add the record', 'error')
  } finally {
    busy.value = false
  }
}

async function removeRecord(record: RecordRow): Promise<void> {
  if (!window.confirm(`Delete ${record.type} ${record.name}?`)) return
  try {
    await api(`/api/v1/dns/records/${record.id}`, { method: 'DELETE' })
    ui.toast('Record deleted', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Delete failed', 'error')
  }
}

async function exportZone(zone: Zone): Promise<void> {
  try {
    const result = await api<{ zoneFile: string }>(`/api/v1/dns/${zone.id}/export`)
    await navigator.clipboard.writeText(result.zoneFile)
    ui.toast('Zone file copied to clipboard', 'info')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Export failed', 'error')
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Domains &amp; DNS</h1>
        <p>
          Hostnames routed by Gungnir, authoritative DNS zones and the certificates issued for them. Records written by
          the Mail module (SPF, DKIM, DMARC) appear here too.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>
          Refresh
        </MButton>
        <MButton size="sm" :disabled="!projects.length" @click="zoneOpen = true">
          <template #icon><Plus :size="15" /></template>
          New zone
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <MCard
      v-if="data"
      title="Point your domain to MaleoCloud"
      subtitle="Add these DNS records at your provider so your custom domain reaches our edge"
    >
      <div v-if="data.gives.serverIp" class="stack-sm">
        <p class="muted small">{{ data.gives.instructions }}</p>
        <div class="table-wrap">
          <table class="lg">
            <thead><tr><th>Type</th><th>Name</th><th>Value</th><th>TTL</th><th /></tr></thead>
            <tbody>
              <tr>
                <td data-label="Type"><span class="chip">A</span></td>
                <td data-label="Name"><span class="mono small">@</span></td>
                <td data-label="Value"><span class="mono small strong">{{ data.gives.serverIp }}</span></td>
                <td data-label="TTL"><span class="mono tiny">3600</span></td>
                <td data-label=""><MButton size="sm" variant="ghost" @click="copy(data.gives.serverIp!)"><Copy :size="13" /></MButton></td>
              </tr>
              <tr>
                <td data-label="Type"><span class="chip">CNAME</span></td>
                <td data-label="Name"><span class="mono small">www</span></td>
                <td data-label="Value"><span class="mono small">your-project.maleo.app</span></td>
                <td data-label="TTL"><span class="mono tiny">3600</span></td>
                <td data-label=""><MButton size="sm" variant="ghost" @click="copy('your-project.maleo.app')"><Copy :size="13" /></MButton></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="hint">Server IP: {{ serverIpSourceLabel }}. A CNAME to your project's MaleoCloud subdomain also works and follows the edge automatically.</p>
      </div>
      <MEmpty
        v-else
        compact
        title="Server IP not set"
        description="The administrator must set the server IP in Platform Settings (or set MALEO_SERVER_IP) before custom domains can resolve."
      />
    </MCard>

    <div class="grid grid-4">
      <MStat label="Edge routes" :value="data?.routes.length ?? 0" tone="blue" :hint="`${data?.routes.filter((route) => route.tls).length ?? 0} with TLS`" />
      <MStat label="DNS zones" :value="data?.zones.length ?? 0" :hint="`limit ${data?.plan.max_domains || '∞'}`" />
      <MStat label="Records" :value="data?.records.length ?? 0" tone="gold" hint="A, AAAA, CNAME, MX, TXT, SRV, CAA" />
      <MStat label="Certificates" :value="data?.certificates.length ?? 0" hint="ACME issued" />
    </div>

    <MCard title="Zones &amp; records" subtitle="Authoritative for nameservers served by MaleoCloud" flush>
      <MEmpty
        v-if="!loading && !zoneGroups.length"
        title="No DNS zones"
        description="Create a zone for a domain you own, then point its NS records at MaleoCloud."
      >
        <template #action>
          <MButton size="sm" :disabled="!projects.length" @click="zoneOpen = true">Create zone</MButton>
        </template>
      </MEmpty>

      <div v-else class="stack-sm" style="padding: 16px">
        <section v-for="group in zoneGroups" :key="group.zone.id" class="zone glass-quiet">
          <header class="row-between">
            <div class="row" style="gap: 8px">
              <Globe :size="15" class="muted" />
              <div>
                <div class="strong mono small">{{ group.zone.domain }}</div>
                <div class="tiny faint">{{ group.zone.project_name }} · created {{ timeAgo(group.zone.created_at) }}</div>
              </div>
            </div>
            <div class="row" style="gap: 6px">
              <MButton size="sm" variant="ghost" @click="exportZone(group.zone)">
                <template #icon><Copy :size="13" /></template>
                Zone file
              </MButton>
              <MButton size="sm" variant="ghost" @click="openRecord(group.zone)">
                <template #icon><Plus :size="13" /></template>
                Record
              </MButton>
            </div>
          </header>

          <div class="table-wrap" style="margin-top: 10px">
            <table class="lg">
              <thead>
                <tr><th>Type</th><th>Name</th><th>Value</th><th>TTL</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                <tr v-for="record in group.records" :key="record.id">
                  <td data-label="Type"><span class="chip">{{ record.type }}</span></td>
                  <td data-label="Name"><span class="mono small">{{ record.name }}</span></td>
                  <td data-label="Value"><span class="mono tiny break">{{ record.value }}</span></td>
                  <td data-label="TTL"><span class="mono tiny">{{ record.ttl }}</span></td>
                  <td data-label="">
                    <MButton size="sm" variant="ghost" @click="removeRecord(record)">
                      <template #icon><Trash2 :size="13" /></template>
                    </MButton>
                  </td>
                </tr>
                <tr v-if="!group.records.length">
                  <td colspan="5" class="tiny faint">No records in this zone yet.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </MCard>

    <div class="split">
      <MCard title="Edge routes" subtitle="Hostnames Gungnir terminates for this organization" flush>
        <MEmpty v-if="!loading && !data?.routes.length" title="No hostnames" description="Attach a hostname from Gungnir Edge." compact />
        <div v-else class="table-wrap">
          <table class="lg">
            <thead>
              <tr><th>Hostname</th><th>Project</th><th>TLS</th><th>Deployment</th></tr>
            </thead>
            <tbody>
              <tr v-for="route in data?.routes ?? []" :key="route.id">
                <td data-label="Hostname"><span class="mono small">{{ route.hostname }}</span></td>
                <td data-label="Project"><RouterLink :to="`/projects/${route.project_id}`" class="small">{{ route.project_name }}</RouterLink></td>
                <td data-label="TLS"><MPill :status="route.tls ? 'active' : 'draft'" :label="route.tls ? 'on' : 'off'" /></td>
                <td data-label="Deployment"><MPill :status="route.deployment_status ?? 'pending'" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </MCard>

      <div class="stack">
        <MCard title="Certificates" subtitle="Issued by the Gungnir ACME client">
          <MEmpty v-if="!loading && !data?.certificates.length" title="No certificates yet" description="Certificates appear after the ACME challenge completes for a hostname." compact />
          <div v-else class="stack-sm">
            <div v-for="certificate in data?.certificates ?? []" :key="certificate.id" class="list-row">
              <div class="grow">
                <div class="mono small">{{ certificate.hostname }}</div>
                <div class="tiny faint">{{ certificate.issuer }} · expires {{ certificate.expires_at ? timeAgo(certificate.expires_at) : '—' }}</div>
              </div>
              <MPill :status="certificate.status" />
            </div>
          </div>
        </MCard>

        <MCard title="Nameservers" subtitle="Point the registrar at these">
          <div class="stack-sm">
            <div v-for="ns in data?.gives.nameservers ?? []" :key="ns" class="list-row">
              <span class="mono small grow">{{ ns }}</span>
            </div>
            <p class="tiny faint">{{ data?.gives.acme }}</p>
          </div>
        </MCard>
      </div>
    </div>

    <MSheet :open="zoneOpen" title="New DNS zone" subtitle="A default A record is created for @" @close="zoneOpen = false">
      <div class="stack-sm">
        <MField label="Project" for-id="zone-project">
          <select id="zone-project" v-model="zoneProject" class="select">
            <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
        </MField>
        <MField label="Domain" for-id="zone-domain" hint="example.com — without a trailing dot">
          <input id="zone-domain" v-model="zoneDomain" class="input mono" placeholder="example.com" @keyup.enter="addZone" />
        </MField>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="zoneOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!zoneDomain.trim() || !zoneProject" @click="addZone">Create zone</MButton>
      </template>
    </MSheet>

    <MSheet :open="recordOpen" title="New DNS record" @close="recordOpen = false">
      <div class="stack-sm">
        <div class="grid grid-2">
          <MField label="Type" for-id="rec-type">
            <select id="rec-type" v-model="recordType" class="select">
              <option v-for="type in ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS']" :key="type" :value="type">{{ type }}</option>
            </select>
          </MField>
          <MField label="Name" for-id="rec-name" hint="@ for the zone apex">
            <input id="rec-name" v-model="recordName" class="input mono" placeholder="@" />
          </MField>
        </div>
        <MField label="Value" for-id="rec-value">
          <input id="rec-value" v-model="recordValue" class="input mono" placeholder="203.0.113.10" @keyup.enter="addRecord" />
        </MField>
        <div class="grid grid-2">
          <MField label="TTL" for-id="rec-ttl" hint="60 – 86400 seconds">
            <input id="rec-ttl" v-model.number="recordTtl" class="input" type="number" min="60" max="86400" />
          </MField>
          <MField label="Priority" for-id="rec-priority" hint="MX and SRV only">
            <input id="rec-priority" v-model.number="recordPriority" class="input" type="number" min="0" max="65535" placeholder="—" />
          </MField>
        </div>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="recordOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!recordValue.trim()" @click="addRecord">Add record</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.zone {
  padding: 14px 16px;
}
.break {
  word-break: break-all;
}
</style>
