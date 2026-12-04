<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Copy, KeyRound, Plus, Trash2, UserPlus } from 'lucide-vue-next'
import MCard from '@maleo/ui/components/MCard.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MPill from '@maleo/ui/components/MPill.vue'
import { api, ApiError } from '../api.ts'
import { initials, timeAgo } from '../format.ts'
import { useAuth, useUi } from '../stores.ts'
import { useRefresh } from '../refresh.ts'

interface Member {
  user_id: string
  role_code: string
  name: string
  email: string
  totp_enabled: number
  last_login_at: string | null
  created_at: string
  isSelf: boolean
}

interface RoleEntry {
  code: string
  label: string
  permissions: string[]
}

interface Token {
  id: string
  name: string
  token_prefix: string
  scopes: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
}

const auth = useAuth()
const ui = useUi()
const members = ref<Member[]>([])
const roles = ref<RoleEntry[]>([])
const tokens = ref<Token[]>([])
const scopes = ref<string[]>([])
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const inviteOpen = ref(false)
const inviteEmail = ref('')
const inviteRole = ref('developer')

const tokenOpen = ref(false)
const tokenName = ref('')
const tokenScopes = ref<string[]>(['project:read', 'deploy:create'])
const issuedToken = ref('')

const inviteError = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    const [team, tokenResponse] = await Promise.all([
      api<{ members: Member[]; roles: RoleEntry[] }>('/api/v1/team'),
      api<{ tokens: Token[]; scopes: string[] }>('/api/v1/tokens'),
    ])
    members.value = team.members
    roles.value = team.roles
    tokens.value = tokenResponse.tokens
    scopes.value = tokenResponse.scopes
    error.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Unable to load the team'
  } finally {
    loading.value = false
  }
}

async function invite(): Promise<void> {
  if (!inviteEmail.value.includes('@')) return
  busy.value = true
  inviteError.value = ''
  try {
    await api('/api/v1/team/invite', { body: { email: inviteEmail.value.trim(), role: inviteRole.value } })
    inviteOpen.value = false
    inviteEmail.value = ''
    ui.toast('Member added', 'ok')
    await load()
  } catch (caught) {
    inviteError.value = caught instanceof ApiError ? caught.message : 'Invite failed'
  } finally {
    busy.value = false
  }
}

async function changeRole(member: Member, role: string): Promise<void> {
  try {
    await api(`/api/v1/team/members/${member.user_id}`, { method: 'PATCH', body: { role } })
    ui.toast('Role updated', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Update failed', 'error')
  }
}

async function remove(member: Member): Promise<void> {
  if (!window.confirm(`Remove ${member.name} from this organization?`)) return
  try {
    await api(`/api/v1/team/members/${member.user_id}`, { method: 'DELETE' })
    ui.toast('Member removed', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Remove failed', 'error')
  }
}

async function createToken(): Promise<void> {
  if (!tokenName.value.trim() || !tokenScopes.value.length) return
  busy.value = true
  try {
    const result = await api<{ token: string }>('/api/v1/tokens', {
      body: { name: tokenName.value.trim(), scopes: tokenScopes.value },
    })
    issuedToken.value = result.token
    ui.toast('Token created — copy it now', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Token creation failed', 'error')
  } finally {
    busy.value = false
  }
}

async function revoke(token: Token): Promise<void> {
  try {
    await api(`/api/v1/tokens/${token.id}`, { method: 'DELETE' })
    ui.toast('Token revoked', 'ok')
    await load()
  } catch (caught) {
    ui.toast(caught instanceof ApiError ? caught.message : 'Revoke failed', 'error')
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
        <h1>Team &amp; Security</h1>
        <p>Granular roles, scoped API tokens for the CLI and IDE, and seat-level audit of every permission change.</p>
      </div>
      <div class="page-head__actions">
        <MButton size="sm" variant="secondary" @click="tokenOpen = true">
          <template #icon><KeyRound :size="14" /></template>New token
        </MButton>
        <MButton v-if="auth.has('team:manage')" size="sm" @click="inviteOpen = true">
          <template #icon><UserPlus :size="14" /></template>Add member
        </MButton>
      </div>
    </div>

    <p v-if="error" class="alert alert--error">{{ error }}</p>

    <div class="split">
      <MCard title="Members" subtitle="Roles are additive with the organization role" flush>
        <div v-if="loading" class="skeleton" style="height: 60px; margin: 14px" />
        <div v-else class="table-wrap">
          <table class="lg">
            <thead><tr><th>Member</th><th>Role</th><th>2FA</th><th>Last login</th><th /></tr></thead>
            <tbody>
              <tr v-for="member in members" :key="member.user_id">
                <td data-label="Member">
                  <div class="row" style="gap: 9px">
                    <span class="avatar" style="width: 28px; height: 28px; font-size: 11px">{{ initials(member.name) }}</span>
                    <div>
                      <div class="small strong">{{ member.name }} <span v-if="member.isSelf" class="chip neutral">you</span></div>
                      <div class="tiny faint">{{ member.email }}</div>
                    </div>
                  </div>
                </td>
                <td data-label="Role">
                  <select
                    class="select"
                    style="max-width: 170px; padding: 5px 28px 5px 9px; font-size: 12px"
                    :value="member.role_code"
                    :disabled="!auth.has('team:manage') || member.user_id === members.find((entry) => entry.isSelf)?.user_id"
                    @change="changeRole(member, ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="role in ['org_owner', 'developer', 'billing_viewer']" :key="role" :value="role">{{ role }}</option>
                  </select>
                </td>
                <td data-label="2FA"><MPill :status="member.totp_enabled ? 'active' : 'draft'" :label="member.totp_enabled ? 'enabled' : 'off'" /></td>
                <td data-label="Last login"><span class="tiny faint">{{ timeAgo(member.last_login_at) }}</span></td>
                <td data-label="">
                  <MButton
                    v-if="!member.isSelf && auth.has('team:manage')"
                    size="sm"
                    variant="ghost"
                    @click="remove(member)"
                  >
                    <Trash2 :size="13" />
                  </MButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </MCard>

      <MCard title="Role matrix" subtitle="Effective permissions per role">
        <div class="stack-sm">
          <details v-for="role in roles" :key="role.code" class="role">
            <summary>
              <span class="strong small">{{ role.label }}</span>
              <span class="chip neutral">{{ role.permissions.length }}</span>
            </summary>
            <div class="permissions">
              <span v-for="permission in role.permissions" :key="permission" class="chip">{{ permission }}</span>
            </div>
          </details>
        </div>
      </MCard>
    </div>

    <MCard title="API tokens" subtitle="Bearer credentials for the CLI, IDE extension and automation" flush>
      <div v-if="!tokens.length" class="muted small" style="padding: 18px">No tokens yet.</div>
      <div v-else class="table-wrap">
        <table class="lg">
          <thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Created</th><th>Last used</th><th /></tr></thead>
          <tbody>
            <tr v-for="token in tokens" :key="token.id">
              <td data-label="Name"><span class="small strong">{{ token.name }}</span></td>
              <td data-label="Prefix"><span class="mono tiny">{{ token.token_prefix }}…</span></td>
              <td data-label="Scopes">
                <div class="row wrap" style="gap: 4px">
                  <span v-for="scope in token.scopes.split(',').slice(0, 3)" :key="scope" class="chip neutral">{{ scope }}</span>
                  <span v-if="token.scopes.split(',').length > 3" class="tiny faint">+{{ token.scopes.split(',').length - 3 }}</span>
                </div>
              </td>
              <td data-label="Created"><span class="tiny faint">{{ timeAgo(token.created_at) }}</span></td>
              <td data-label="Last used"><span class="tiny faint">{{ timeAgo(token.last_used_at) }}</span></td>
              <td data-label=""><MButton size="sm" variant="ghost" @click="revoke(token)">Revoke</MButton></td>
            </tr>
          </tbody>
        </table>
      </div>
    </MCard>

    <MSheet :open="inviteOpen" title="Add member" subtitle="The account must already exist" @close="inviteOpen = false">
      <div class="stack-sm">
        <MField label="Email" for-id="invite-email">
          <input id="invite-email" v-model="inviteEmail" class="input" type="email" placeholder="dev@company.id" />
        </MField>
        <MField label="Role">
          <select v-model="inviteRole" class="select">
            <option value="developer">Team Developer</option>
            <option value="billing_viewer">Billing &amp; Finance Viewer</option>
            <option value="org_owner">Organization Owner</option>
          </select>
        </MField>
        <p v-if="inviteError" class="alert alert--error">{{ inviteError }}</p>
        <p class="tiny faint">Email invitations need an SMTP provider; for now the person must sign up first.</p>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="inviteOpen = false">Cancel</MButton>
        <MButton :loading="busy" :disabled="!inviteEmail.includes('@')" @click="invite">
          <template #icon><Plus :size="14" /></template>Add
        </MButton>
      </template>
    </MSheet>

    <MSheet :open="tokenOpen" title="New API token" subtitle="Scopes are intersected with your own permissions" @close="tokenOpen = false; issuedToken = ''">
      <div class="stack-sm">
        <MField label="Name" for-id="token-name">
          <input id="token-name" v-model="tokenName" class="input" placeholder="CLI on laptop" />
        </MField>
        <MField label="Scopes">
          <div class="scope-grid">
            <label v-for="scope in scopes" :key="scope" class="scope">
              <input v-model="tokenScopes" type="checkbox" :value="scope" />
              <span class="mono">{{ scope }}</span>
            </label>
          </div>
        </MField>
        <div v-if="issuedToken" class="alert alert--warn" style="display: block">
          <strong>Copy this token now — it is shown once.</strong>
          <div class="row" style="margin-top: 6px; gap: 6px">
            <code class="mono small truncate" style="flex: 1">{{ issuedToken }}</code>
            <MButton size="sm" variant="secondary" @click="copy(issuedToken)"><Copy :size="13" /></MButton>
          </div>
        </div>
      </div>
      <template #footer>
        <MButton variant="secondary" @click="tokenOpen = false; issuedToken = ''">Close</MButton>
        <MButton :loading="busy" :disabled="!tokenName || !tokenScopes.length" @click="createToken">Create token</MButton>
      </template>
    </MSheet>
  </div>
</template>

<style scoped>
.role {
  border: 1px solid var(--glass-hairline);
  border-radius: var(--r-sm);
  padding: 9px 11px;
  background: var(--glass-quiet);
}
.role summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  list-style: none;
}
.permissions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 9px;
}
.scope-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 5px;
  max-height: 220px;
  overflow-y: auto;
}
.scope {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  padding: 4px 6px;
  border-radius: 6px;
}
.scope:hover {
  background: rgba(11, 94, 215, 0.06);
}
</style>
