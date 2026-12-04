<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Copy, Globe, Plus, RefreshCw, Trash2 } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import MEmpty from '@maleo/ui/components/MEmpty.vue'
import MStat from '@maleo/ui/components/MStat.vue'
import { api, ApiError } from '../api.ts'
import { timeAgo } from '../format.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface RouteRow {
  id: string
  hostname: string
  path_prefix: string
  tls: number
  project_id: string
  project_name: string
  project_slug: string
  framework: string
  deployment_status: string | null
  artifact_hash: string | null
  upstreamPort: number | null
  created_at: string
}

interface Payload {
  routes: RouteRow[]
  gungnirfile: { content: string; hash: string; path: string; routeCount: number }
  capabilities: { globalRouteCount: number; region: string; signatures: Record<string, string> }
}

const ui = useUi()
const data = ref<Payload | null>(null)
const projects = ref<{ id: string; name: string }[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)
const newHostname = ref('')
const newProject = ref('')
const version = ref<{ binary: string | null; expected: string; upToDate: boolean } | null>(null)

const tlsCount = computed(() => data.value?.routes.filter((route) => route.tls).length ?? 0)
const attachedCount = computed(() => data.value?.routes.filter((route) => route.artifact_hash).length ?? 0)

async function load(): Promise<void> {
  loading.value = true
  try {
    const [gungnir, projectResult, ver] = await Promise.all([
      api<Payload>('/api/v1/gungnir'),
      api<{ projects: { id: string; name: string }[] }>('/api/v1/projects'),
      api<{ binary: string | null; expected: string; upToDate: boolean }>('/api/v1/system/gungnir/version').catch(() => null),
    ])
    data.value = gungnir
    version.value = ver
    projects.value = projectResult.projects
    newProject.value ||= projectResult.projects[0]?.id ?? ''
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load Gungnir state'
  } finally {
    loading.value = false
  }
}

async function reload(): Promise<void> {
  busy.value = true
  try {
    const result = await api<{ hash: string; routeCount: number }>('/api/v1/gungnir/reload', { body: {} })
    ui.toast(`Gungnirfile ${result.hash.slice(0, 10)} applied to ${result.routeCount} routes`, 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Reload failed', 'error')
  } finally {
    busy.value = false
  }
}

async function validate(): Promise<void> {
  busy.value = true
  try {
    const result = await api<{ ok: boolean; output: string }>('/api/v1/system/gungnir/validate', { body: {} })
    ui.toast(result.ok ? `Gungnirfile valid · ${result.output}` : `Invalid: ${result.output}`, result.ok ? 'ok' : 'error')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Validation failed', 'error')
  } finally {
    busy.value = false
  }
}

async function attach(): Promise<void> {
  if (!newHostname.value.trim() || !newProject.value) return
  busy.value = true
  try {
    await api(`/api/v1/projects/${newProject.value}/routes`, {
      body: { hostname: newHostname.value.trim(), pathPrefix: '/', tls: true },
    })
    newHostname.value = ''
    ui.toast('Hostname attached', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Could not attach hostname', 'error')
  } finally {
    busy.value = false
  }
}

async function remove(route: RouteRow): Promise<void> {
  if (!window.confirm(`Detach ${route.hostname} from Gungnir?`)) return
  try {
    await api(`/api/v1/routes/${route.id}`, { method: 'DELETE' })
    ui.toast('Route detached', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Detach failed', 'error')
  }
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    ui.toast('Copied to clipboard', 'info')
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
        <h1>Gungnir Edge</h1>
        <p>
          Every hostname below is compiled into a single Gungnirfile. Reloads are atomic — in-flight connections
          drain instead of dropping.
        </p>
      </div>
      <div class="page-head__actions">
        <MButton variant="secondary" size="sm" :loading="loading" @click="load">
          <template #icon><RefreshCw :size="14" /></template>Refresh
        </MButton>
        <MButton variant="secondary" size="sm" :loading="busy" @click="validate">Validate</MButton>
        <MButton size="sm" :loading="busy" @click="reload">Hot reload</MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="grid grid-4">
      <MStat label="Virtual hosts" :value="data?.routes.length ?? 0" tone="blue" :hint="`${data?.capabilities.globalRouteCount ?? 0} cluster-wide`" />
      <MStat label="TLS (ACME)" :value="tlsCount" hint="HTTP-01 challenge" />
      <MStat label="Attached" :value="attachedCount" hint="routes bound to a deployment" tone="gold" />
      <MStat
        label="Gungnir"
        :value="version?.binary ?? '—'"
        tone="blue"
        :hint="version?.upToDate ? 'up to date' : version ? `target ${version.expected}` : 'detecting…'"
      />
    </div>

    <div class="split">
      <MCard title="Virtual hosts" subtitle="hostname → upstream → artifact root" flush>
        <MEmpty v-if="!loading && !data?.routes.length" title="No routes yet" description="Attach a hostname to any project below." />
        <div v-else class="table-wrap">
          <table class="lg">
            <thead>
              <tr><th>Hostname</th><th>Project</th><th>Upstream</th><th>TLS</th><th>Deployment</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="route in data?.routes ?? []" :key="route.id">
                <td data-label="Hostname">
                  <div class="mono small">{{ route.hostname }}</div>
                  <div class="tiny faint mono">{{ route.path_prefix }}</div>
                </td>
                <td data-label="Project">
                  <RouterLink :to="`/projects/${route.project_id}`" class="small">{{ route.project_name }}</RouterLink>
                  <div class="tiny faint">{{ route.framework }}</div>
                </td>
                <td data-label="Upstream"><span class="mono tiny">{{ route.upstreamPort ? `127.0.0.1:${route.upstreamPort}` : 'maintenance' }}</span></td>
                <td data-label="TLS"><MPill :status="route.tls ? 'active' : 'draft'" :label="route.tls ? 'on' : 'off'" /></td>
                <td data-label="Deployment"><MPill :status="route.deployment_status ?? 'pending'" /></td>
                <td data-label="">
                  <div class="row" style="gap: 2px; justify-content: flex-end">
                    <MButton size="sm" variant="ghost" @click="copy(route.hostname)"><Copy :size="13" /></MButton>
                    <MButton size="sm" variant="ghost" @click="remove(route)"><Trash2 :size="13" /></MButton>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="attach">
          <select v-model="newProject" class="select" style="max-width: 220px">
            <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
          <input v-model="newHostname" class="input mono" placeholder="app.example.com" style="max-width: 280px" />
          <MButton size="sm" :loading="busy" :disabled="!newHostname || !newProject" @click="attach">
            <template #icon><Plus :size="14" /></template>Attach
          </MButton>
        </div>
      </MCard>

      <div class="stack">
        <MCard title="Gungnirfile" subtitle="Live configuration on this node" accent="blue">
          <template #actions>
            <MButton size="sm" variant="ghost" @click="copy(data?.gungnirfile.content ?? '')"><template #icon><Copy :size="13" /></template>Copy</MButton>
          </template>
          <pre class="mono-block" style="max-height: 380px">{{ data?.gungnirfile.content || 'loading…' }}</pre>
          <p class="tiny faint" style="margin-top: 8px">
            {{ data?.gungnirfile.path }} · {{ data?.gungnirfile.routeCount }} sites · refreshed {{ timeAgo(new Date().toISOString()) }}
          </p>
        </MCard>

        <MCard title="Technology identity" subtitle="Headers emitted by Gungnir and the control plane">
          <div class="stack-sm">
            <div v-for="(value, key) in data?.capabilities.signatures ?? {}" :key="key" class="list-row">
              <Globe :size="14" class="muted" />
              <span class="small mono grow">{{ key }}</span>
              <span class="chip">{{ value }}</span>
            </div>
            <p class="tiny faint">
              Detected by Wappalyzer via <span class="mono">X-Powered-By</span>, <span class="mono">X-Served-By</span> and
              <span class="mono">Server</span>. Enterprise stealth mode drops the version token only.
            </p>
          </div>
        </MCard>
      </div>
    </div>
  </div>
</template>

<style scoped>
.attach {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  padding: 14px 16px;
  border-top: 1px solid var(--glass-hairline);
}
</style>
