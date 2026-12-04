<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { Save, RefreshCw, Globe, ShieldAlert } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import { api, ApiError } from '../api.ts'
import { useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Settings {
  mainDomain: string
  panelDomain: string
  apiDomain: string
  fallbackDomain: string
  projectDomain: string
  serverIp: string
  region: string
  acmeEmail: string
  updatedAt: string
}

const ui = useUi()
const settings = reactive<Settings>({
  mainDomain: '',
  panelDomain: '',
  apiDomain: '',
  fallbackDomain: '',
  projectDomain: '',
  serverIp: '',
  region: '',
  acmeEmail: '',
  updatedAt: '',
})
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const result = ref<{ gungnirfileHash: string; routeCount: number } | null>(null)

const license = ref<{ plan: string; status: string; provider: string; key: string; activatedAt: string; expiresAt: string } | null>(null)
const licenseKey = ref('')
const activating = ref(false)

async function load(): Promise<void> {
  loading.value = true
  try {
    const data = await api<Settings>('/api/v1/system/settings')
    Object.assign(settings, data)
    license.value = await api<{ plan: string; status: string; provider: string; key: string; activatedAt: string; expiresAt: string }>(
      '/api/v1/system/license',
    ).catch(() => null)
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load settings'
  } finally {
    loading.value = false
  }
}

async function activate(): Promise<void> {
  if (licenseKey.value.trim().length < 3) return
  activating.value = true
  try {
    const result = await api<{ license: NonNullable<typeof license.value> }>('/api/v1/system/license', {
      method: 'POST',
      body: { key: licenseKey.value.trim() },
    })
    license.value = result.license
    licenseKey.value = ''
    ui.toast(`License activated · ${result.license.plan}`, 'ok')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Activation failed', 'error')
  } finally {
    activating.value = false
  }
}

async function save(): Promise<void> {
  saving.value = true
  error.value = ''
  result.value = null
  try {
    const data = await api<{ settings: Settings; gungnirfileHash: string; routeCount: number }>(
      '/api/v1/system/settings',
      {
        method: 'PUT',
        body: {
          mainDomain: settings.mainDomain.trim(),
          panelDomain: settings.panelDomain.trim(),
          apiDomain: settings.apiDomain.trim(),
          fallbackDomain: settings.fallbackDomain.trim(),
          projectDomain: settings.projectDomain.trim(),
          serverIp: settings.serverIp.trim(),
          region: settings.region.trim(),
          acmeEmail: settings.acmeEmail.trim(),
        },
      },
    )
    Object.assign(settings, data.settings)
    result.value = { gungnirfileHash: data.gungnirfileHash, routeCount: data.routeCount }
    ui.toast('Platform settings saved and Gungnirfile regenerated', 'ok')
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Could not save settings'
  } finally {
    saving.value = false
  }
}

onMounted(load)
useRefresh(load)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Platform Settings</h1>
        <p>Superadmin control of the edge identity: main domain, service domains, fallback host and ACME contact.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" variant="ghost" :loading="loading" @click="load">
          <RefreshCw :size="14" /> Reload
        </MButton>
        <MButton size="sm" :loading="saving" @click="save">
          <Save :size="14" /> Save &amp; regenerate
        </MButton>
      </div>
    </div>

    <div class="alert alert--info">
      <ShieldAlert :size="16" />
      Saving regenerates the live Gungnirfile and hot-reloads Gungnir (SIGHUP). The main domain is the canonical
      portal host; the fallback domain serves a branded page for unmatched hosts; the default project domain is the
      base for automatic per-project subdomains (e.g. <code>my-app.maleo.app</code>).
    </div>

    <MCard v-if="error" class="pad">
      <p class="alert alert--error">{{ error }}</p>
    </MCard>

    <MCard class="pad" title="License" subtitle="Free Hobby is active by default · activate Pro/Enterprise">
      <div v-if="license" class="stack-sm">
        <div class="row" style="gap: 8px; flex-wrap: wrap">
          <MPill :status="license.status === 'active' ? 'active' : 'draft'" :label="license.plan" />
          <span class="tiny faint">provider: {{ license.provider }}</span>
          <span v-if="license.key" class="mono tiny">{{ license.key }}</span>
          <span v-if="license.expiresAt" class="tiny faint">expires {{ license.expiresAt.slice(0, 10) }}</span>
        </div>
        <div class="row" style="gap: 8px">
          <input v-model="licenseKey" class="input mono grow" placeholder="maleo_... or phx_..." />
          <MButton size="sm" :loading="activating" :disabled="licenseKey.trim().length < 3" @click="activate">Activate</MButton>
        </div>
      </div>
    </MCard>

    <MCard class="pad">
      <div class="grid">
        <MField label="Main domain" for-id="main-domain" hint="Canonical portal domain, e.g. maleocloud.id">
          <input id="main-domain" v-model="settings.mainDomain" class="input mono" placeholder="maleocloud.id" />
        </MField>
        <MField label="Panel domain" for-id="panel-domain" hint="Control panel host">
          <input id="panel-domain" v-model="settings.panelDomain" class="input mono" placeholder="panel.maleocloud.id" />
        </MField>
        <MField label="API domain" for-id="api-domain" hint="Control-plane API host">
          <input id="api-domain" v-model="settings.apiDomain" class="input mono" placeholder="api.maleocloud.id" />
        </MField>
        <MField label="Fallback domain" for-id="fallback-domain" hint="Branded catch-all page for unmatched hosts">
          <input id="fallback-domain" v-model="settings.fallbackDomain" class="input mono" placeholder="fallback.maleocloud.id" />
        </MField>
        <MField label="Default project domain" for-id="project-domain" hint="Base domain for automatic project subdomains, e.g. my-app.maleo.app">
          <input id="project-domain" v-model="settings.projectDomain" class="input mono" placeholder="maleo.app" />
        </MField>
        <MField label="Server IP (custom domains)" for-id="server-ip" hint="Leave blank to auto-detect. Users point A records here.">
          <input id="server-ip" v-model="settings.serverIp" class="input mono" placeholder="auto-detect (e.g. 203.0.113.10)" />
        </MField>
        <MField label="Region" for-id="region" hint="Edge region code, e.g. id-bdg-1">
          <input id="region" v-model="settings.region" class="input mono" placeholder="id-bdg-1" />
        </MField>
        <MField label="ACME email" for-id="acme-email" hint="Let's Encrypt contact for auto-TLS">
          <input id="acme-email" v-model="settings.acmeEmail" class="input" type="email" placeholder="ops@maleocloud.id" />
        </MField>
      </div>

      <div v-if="result" class="result">
        <Globe :size="15" />
        Gungnirfile regenerated · {{ result.routeCount }} route(s) · hash
        <code>{{ result.gungnirfileHash.slice(0, 12) }}</code>
      </div>
      <p v-if="settings.updatedAt" class="hint">Last updated {{ settings.updatedAt }}</p>
    </MCard>
  </div>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 14px;
}
.pad {
  padding: 18px;
}
.result {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: var(--r-sm);
  background: rgba(16, 185, 129, 0.1);
  color: #065f46;
  font-size: 13px;
}
.hint {
  margin-top: 10px;
  font-size: 12px;
  color: var(--ink-faint);
}
</style>