<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, KeyRound, ShieldCheck, Terminal, Zap } from 'lucide-vue-next'
import MButton from '@maleo/ui/components/MButton.vue'
import MField from '@maleo/ui/components/MField.vue'
import { useAuth } from '../stores.ts'
import { ApiError } from '../api.ts'

const auth = useAuth()
const router = useRouter()
const route = useRoute()

const mode = ref<'login' | 'register'>('login')
const email = ref('')
const password = ref('')
const name = ref('')
const organization = ref('')
const totp = ref('')
const busy = ref(false)
const error = ref('')

const isDev = import.meta.env.DEV
const canSubmit = computed(() =>
  mode.value === 'login'
    ? email.value.includes('@') && password.value.length > 0
    : email.value.includes('@') && password.value.length >= 10 && name.value.trim().length >= 2,
)

async function submit(): Promise<void> {
  if (!canSubmit.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (mode.value === 'login') {
      await auth.login(email.value, password.value, auth.pendingTotp ? totp.value : undefined)
    } else {
      await auth.register({
        email: email.value,
        password: password.value,
        name: name.value,
        ...(organization.value ? { organization: organization.value } : {}),
      })
    }
    const next = typeof route.query.next === 'string' ? route.query.next : '/overview'
    await router.replace(next)
  } catch (caught) {
    error.value =
      caught instanceof ApiError ? caught.message : caught instanceof Error ? caught.message : 'Sign in failed'
  } finally {
    busy.value = false
  }
}

function useDemo(): void {
  email.value = 'founder@maleocloud.id'
  password.value = 'MaleoCloud-Dev-2026'
}
</script>

<template>
  <div class="auth">
    <section class="auth__story">
      <div class="auth__brand">
        <div class="sidebar__mark" style="width: 42px; height: 42px">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true">
            <path d="M4 18V8.6c0-.9 1-1.4 1.7-.9L12 12.6l6.3-4.9c.7-.5 1.7 0 1.7.9V18" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
            <circle cx="12" cy="17.4" r="1.5" fill="currentColor" />
          </svg>
        </div>
        <div>
          <strong style="font-family: var(--font-display); font-size: 17px">MaleoCloud</strong>
          <div class="tiny faint" style="letter-spacing: 0.14em; text-transform: uppercase">Control plane</div>
        </div>
      </div>

      <h1 class="auth__headline">One control plane for every runtime you ship.</h1>
      <p class="auth__lede">
        Gungnir at the edge, maleod on the node, and a single modular core for projects, deployments,
        billing and 24/7 operations. Built for RuFast and Papastro first — and every other stack you
        already run.
      </p>

      <ul class="auth__points">
        <li>
          <Zap :size="16" />
          <span><strong>Zero-config deploys</strong> from the CLI, IDE or git with atomic cutover.</span>
        </li>
        <li>
          <ShieldCheck :size="16" />
          <span><strong>Tenant isolation</strong> with RBAC, audit trail and encrypted secrets.</span>
        </li>
        <li>
          <Terminal :size="16" />
          <span><strong>Polyglot by default</strong> — Rust, PHP, Node, Python, Go, Java, .NET, Docker.</span>
        </li>
      </ul>

      <div class="auth__chip">
        <span class="dot dot--medium" />
        <span class="small">Gungnir/0.9 · region id-bdg-1 · HTTP/2 + Brotli</span>
      </div>
    </section>

    <section class="auth__panel">
      <div class="glass auth__card">
        <header style="margin-bottom: 18px">
          <h2 style="font-size: 1.18rem">{{ mode === 'login' ? 'Sign in' : 'Create your workspace' }}</h2>
          <p class="muted small" style="margin-top: 4px">
            {{ mode === 'login' ? 'Use your MaleoCloud account to reach the panel.' : 'Hobby tier is free and ready in seconds.' }}
          </p>
        </header>

        <form class="stack-sm" @submit.prevent="submit">
          <MField v-if="mode === 'register'" label="Full name" for-id="name">
            <input id="name" v-model="name" class="input" autocomplete="name" placeholder="Dhafa Nazula Permadi" />
          </MField>

          <MField label="Email" for-id="email">
            <input id="email" v-model="email" class="input" type="email" autocomplete="email" placeholder="you@company.id" />
          </MField>

          <MField
            label="Password"
            for-id="password"
            :hint="mode === 'register' ? 'At least 10 characters. Hashed with Argon2id.' : undefined"
          >
            <input
              id="password"
              v-model="password"
              class="input"
              type="password"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              placeholder="••••••••••"
            />
          </MField>

          <MField v-if="mode === 'register'" label="Organization (optional)" for-id="org">
            <input id="org" v-model="organization" class="input" placeholder="Kangpcode Studio" />
          </MField>

          <MField v-if="auth.pendingTotp" label="Authenticator code" for-id="totp" hint="Six digits from your TOTP app">
            <input id="totp" v-model="totp" class="input mono" inputmode="numeric" maxlength="6" placeholder="000000" />
          </MField>

          <p v-if="error || auth.error" class="alert alert--error" role="alert">
            {{ error || auth.error }}
          </p>

          <MButton type="submit" size="lg" block :loading="busy" :disabled="!canSubmit">
            {{ mode === 'login' ? 'Sign in to panel' : 'Create account' }}
            <template #icon><ArrowRight :size="16" /></template>
          </MButton>
        </form>

        <div class="row-between" style="margin-top: 14px">
          <button type="button" class="link-button" @click="mode = mode === 'login' ? 'register' : 'login'; error = ''">
            {{ mode === 'login' ? 'Create an account' : 'I already have an account' }}
          </button>
          <span class="tiny faint">Argon2id · CSRF · rate limited</span>
        </div>

        <div v-if="isDev" class="alert alert--info" style="margin-top: 16px; align-items: center">
          <KeyRound :size="15" />
          <div class="grow">
            <strong>Local bootstrap account</strong>
            <div class="tiny">founder@maleocloud.id · MaleoCloud-Dev-2026</div>
          </div>
          <MButton size="sm" variant="secondary" @click="useDemo">Fill</MButton>
        </div>
      </div>
      <p class="tiny faint center" style="margin-top: 14px">
        Served by Gungnir · X-Powered-By: MaleoCloud
      </p>
    </section>
  </div>
</template>

<style scoped>
.auth {
  min-height: 100vh;
  min-height: 100dvh;
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: clamp(24px, 5vw, 72px);
  align-items: center;
  padding: clamp(24px, 5vw, 64px);
  max-width: 1320px;
  margin: 0 auto;
}

.auth__story {
  max-width: 560px;
}

.auth__brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: clamp(26px, 5vh, 54px);
}

.auth__headline {
  font-size: clamp(2rem, 4vw, 2.9rem);
  line-height: 1.08;
  letter-spacing: -0.035em;
  margin-bottom: 16px;
}

.auth__lede {
  color: var(--ink-soft);
  font-size: 14.5px;
  line-height: 1.65;
  max-width: 52ch;
}

.auth__points {
  list-style: none;
  padding: 0;
  margin: 26px 0 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.auth__points li {
  display: flex;
  gap: 11px;
  align-items: flex-start;
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.5;
}

.auth__points svg {
  color: var(--maleo-blue);
  flex: 0 0 auto;
  margin-top: 2px;
}

.auth__points strong {
  color: var(--ink);
}

.auth__chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 30px;
  padding: 6px 12px;
  border-radius: var(--r-pill);
  background: var(--glass-quiet);
  border: 1px solid var(--glass-hairline);
  color: var(--ink-muted);
}

.auth__panel {
  width: 100%;
  max-width: 460px;
  justify-self: end;
}

.auth__card {
  padding: clamp(22px, 3vw, 32px);
  border-radius: var(--r-xl);
  box-shadow: var(--shadow-lg);
}

.link-button {
  border: 0;
  background: transparent;
  color: var(--maleo-blue);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 620;
  cursor: pointer;
  padding: 0;
}

@media (max-width: 960px) {
  .auth {
    grid-template-columns: minmax(0, 1fr);
    padding: 22px 18px 40px;
    gap: 26px;
  }
  .auth__story {
    order: 2;
  }
  .auth__panel {
    justify-self: stretch;
    max-width: none;
    order: 1;
  }
  .auth__headline {
    font-size: 1.7rem;
  }
  .auth__brand {
    margin-bottom: 20px;
  }
}
</style>
