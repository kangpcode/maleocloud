<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { LogOut, Moon, ShieldCheck, Smartphone, Sun } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import { api, ApiError } from '../api.ts'
import { dateTime, initials } from '../format.ts'
import { useAuth, useUi } from '../stores.ts'

interface SessionRow {
  id: string
  created_at: string
  ip: string | null
  user_agent: string | null
}

const auth = useAuth()
const ui = useUi()
const router = useRouter()

const sessions = ref<SessionRow[]>([])
const setup = ref<{ secret: string; otpauth: string } | null>(null)
const code = ref('')
const busy = ref(false)
const totpEnabled = ref(Boolean(auth.user?.totpEnabled))

async function loadSessions(): Promise<void> {
  try {
    const result = await api<{ sessions: SessionRow[]; user: { totpEnabled: boolean } }>('/api/v1/auth/me')
    sessions.value = result.sessions
    totpEnabled.value = result.user.totpEnabled
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Unable to load sessions', 'error')
  }
}

async function startSetup(): Promise<void> {
  busy.value = true
  try {
    setup.value = await api<{ secret: string; otpauth: string }>('/api/v1/auth/2fa/setup', { body: {} })
    ui.toast('Scan the secret in your authenticator app', 'info')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Setup failed', 'error')
  } finally {
    busy.value = false
  }
}

async function enable(): Promise<void> {
  busy.value = true
  try {
    await api('/api/v1/auth/2fa/enable', { body: { code } })
    totpEnabled.value = true
    setup.value = null
    code.value = ''
    ui.toast('Two-factor authentication enabled', 'ok')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Invalid code', 'error')
  } finally {
    busy.value = false
  }
}

async function disable(): Promise<void> {
  busy.value = true
  try {
    await api('/api/v1/auth/2fa/disable', { body: { code } })
    totpEnabled.value = false
    code.value = ''
    ui.toast('Two-factor authentication disabled', 'ok')
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Invalid code', 'error')
  } finally {
    busy.value = false
  }
}

async function revokeOthers(): Promise<void> {
  try {
    await api('/api/v1/auth/sessions/revoke', { body: {} })
    ui.toast('Other sessions revoked', 'ok')
    await loadSessions()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Revoke failed', 'error')
  }
}

async function logout(): Promise<void> {
  await auth.logout()
  void router.replace('/login')
}

onMounted(loadSessions)
</script>

<template>
  <div class="stack">
    <div class="page-head">
      <div class="page-head__titles">
        <h1>Settings</h1>
        <p>Account, authenticator, session hygiene and the appearance of your glass workspace.</p>
      </div>
    </div>

    <div class="split">
      <div class="stack">
        <MCard title="Account" accent="blue">
          <div class="row" style="gap: 14px">
            <div class="avatar" style="width: 52px; height: 52px; font-size: 17px">{{ initials(auth.user?.name) }}</div>
            <div class="grow">
              <div class="strong">{{ auth.user?.name }}</div>
              <div class="small muted">{{ auth.user?.email }}</div>
              <div class="row wrap" style="gap: 5px; margin-top: 7px">
                <span v-for="role in auth.user?.roles ?? []" :key="role" class="chip">{{ role }}</span>
                <span v-if="auth.user?.internal" class="chip gold">internal</span>
              </div>
            </div>
            <MPill :status="totpEnabled ? 'active' : 'draft'" :label="totpEnabled ? '2FA on' : '2FA off'" />
          </div>
          <hr class="glass-line" style="margin: 14px 0" />
          <div class="row-between small">
            <span class="muted">Organization</span>
            <span>{{ auth.user?.organizationName ?? '—' }}</span>
          </div>
        </MCard>

        <MCard title="Two-factor authentication" subtitle="TOTP · RFC 6238, 30s window, one step of drift">
          <div v-if="totpEnabled" class="stack-sm">
            <p class="small muted">2FA is active. Enter a current code to disable it.</p>
            <div class="row" style="gap: 8px; flex-wrap: wrap">
              <input v-model="code" class="input mono" maxlength="6" placeholder="000000" style="max-width: 150px" />
              <MButton size="sm" variant="danger" :loading="busy" @click="disable">Disable 2FA</MButton>
            </div>
          </div>
          <div v-else-if="setup" class="stack-sm">
            <MField label="Secret" hint="Add this to Google Authenticator, 1Password, Aegis or similar">
              <input :value="setup.secret" readonly class="input mono" />
            </MField>
            <div class="tiny faint mono truncate">{{ setup.otpauth }}</div>
            <div class="row" style="gap: 8px; flex-wrap: wrap">
              <input v-model="code" class="input mono" maxlength="6" placeholder="000000" style="max-width: 150px" />
              <MButton size="sm" :loading="busy" :disabled="code.length !== 6" @click="enable">Verify &amp; enable</MButton>
            </div>
          </div>
          <div v-else class="stack-sm">
            <p class="small muted">Protect the panel and the CLI device flow with an authenticator code.</p>
            <div class="row">
              <MButton size="sm" :loading="busy" @click="startSetup">
                <template #icon><ShieldCheck :size="14" /></template>
                Start setup
              </MButton>
            </div>
          </div>
        </MCard>

        <MCard title="Sessions" subtitle="Every active panel session for this account" flush>
          <div v-if="!sessions.length" class="muted small" style="padding: 16px">No sessions recorded.</div>
          <div v-for="session in sessions" :key="session.id" class="list-row" style="padding: 11px 16px">
            <Smartphone :size="15" class="muted" />
            <div class="grow" style="min-width: 0">
              <div class="small truncate">{{ session.user_agent ?? 'Unknown client' }}</div>
              <div class="tiny faint mono">{{ session.ip ?? '—' }} · {{ dateTime(session.created_at) }}</div>
            </div>
          </div>
          <div style="padding: 12px 16px; border-top: 1px solid var(--glass-hairline)">
            <MButton size="sm" variant="secondary" :disabled="sessions.length < 2" @click="revokeOthers">Revoke other sessions</MButton>
          </div>
        </MCard>
      </div>

      <div class="stack">
        <MCard title="Appearance" accent="gold">
          <div class="stack-sm">
            <button class="theme-card" :class="{ active: ui.theme === 'light' }" type="button" @click="ui.theme !== 'light' && ui.toggleTheme()">
              <Sun :size="17" />
              <div class="grow">
                <strong class="small">Daylight glass</strong>
                <div class="tiny faint">White canvas, blue and gold ambient mesh</div>
              </div>
            </button>
            <button class="theme-card" :class="{ active: ui.theme === 'dark' }" type="button" @click="ui.theme !== 'dark' && ui.toggleTheme()">
              <Moon :size="17" />
              <div class="grow">
                <strong class="small">Deep cobalt glass</strong>
                <div class="tiny faint">Night mode on #071329 with blue and gold accents</div>
              </div>
            </button>
          </div>
        </MCard>

        <MCard title="Device authorization" subtitle="CLI and IDE sign-in uses a device code">
          <p class="small muted">
            Run <span class="mono">maleo login</span> in your terminal, then approve the eight-character code it prints.
          </p>
          <RouterLink to="/device">
            <MButton size="sm" variant="secondary" style="margin-top: 10px">
              <template #icon><Smartphone :size="14" /></template>
              Open device approval
            </MButton>
          </RouterLink>
        </MCard>

        <MCard title="Sign out">
          <p class="small muted">Ends this browser session. API tokens stay valid until revoked.</p>
          <MButton size="sm" variant="danger" style="margin-top: 10px" @click="logout">
            <template #icon><LogOut :size="14" /></template>
            Sign out
          </MButton>
        </MCard>
      </div>
    </div>
  </div>
</template>

<style scoped>
.theme-card {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  text-align: left;
  padding: 12px;
  border-radius: var(--r-sm);
  border: 1px solid var(--glass-hairline);
  background: var(--glass-quiet);
  color: var(--ink);
  font-family: inherit;
  cursor: pointer;
}
.theme-card.active {
  border-color: rgba(11, 94, 215, 0.4);
  background: rgba(11, 94, 215, 0.07);
}
.theme-card svg {
  color: var(--maleo-blue);
}
</style>
