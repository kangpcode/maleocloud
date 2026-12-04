<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Bell,
  CheckCheck,
  ChevronRight,
  Command,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  Smartphone,
  Sun,
  X,
} from 'lucide-vue-next'
import MSheet from '@maleo/ui/components/MSheet.vue'
import MButton from '@maleo/ui/components/MButton.vue'
import CommandPalette from './CommandPalette.vue'
import { MOBILE_ITEMS, NAV_ITEMS } from '../navigation.ts'
import { useAuth, useUi } from '../stores.ts'
import { requestRefresh } from '../refresh.ts'
import { initials, timeAgo } from '../format.ts'

const route = useRoute()
const router = useRouter()
const auth = useAuth()
const ui = useUi()

const notificationOpen = ref(false)
const mobileMenuOpen = ref(false)
const pullDistance = ref(0)
const refreshing = ref(false)
let touchStart = 0
let pulling = false

const visibleNav = computed(() =>
  NAV_ITEMS.filter((item) => {
    if (item.internal && !auth.isInternal) return false
    if (item.permission && !auth.has(item.permission)) return false
    return true
  }),
)

const sections = computed(() => {
  const groups: Record<string, typeof visibleNav.value> = {}
  for (const item of visibleNav.value) (groups[item.section] ??= []).push(item)
  return groups
})

const currentTitle = computed(() => (route.meta.title as string | undefined) ?? 'MaleoCloud')
const currentSubtitle = computed(() => (route.meta.subtitle as string | undefined) ?? '')

function isActive(path: string): boolean {
  if (path === '/projects') return route.path === '/projects' || route.path.startsWith('/projects/')
  if (path === '/ops') return route.path === '/ops'
  return route.path === path || route.path.startsWith(`${path}/`)
}

function onKey(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    ui.paletteOpen = !ui.paletteOpen
  }
  if (event.key === 'Escape') {
    ui.paletteOpen = false
    notificationOpen.value = false
    mobileMenuOpen.value = false
  }
}

function touchStartHandler(event: TouchEvent): void {
  if (window.scrollY > 0 || ui.paletteOpen) return
  touchStart = event.touches[0]?.clientY ?? 0
  pulling = touchStart > 0
}

function touchMoveHandler(event: TouchEvent): void {
  if (!pulling) return
  const current = event.touches[0]?.clientY ?? 0
  const delta = current - touchStart
  if (delta <= 0) {
    pullDistance.value = 0
    return
  }
  pullDistance.value = Math.min(96, delta * 0.55)
}

function touchEndHandler(): void {
  if (pullDistance.value > 52 && !refreshing.value) {
    refreshing.value = true
    requestRefresh()
    void ui.refreshNotifications()
    window.setTimeout(() => {
      refreshing.value = false
    }, 900)
  }
  pullDistance.value = 0
  pulling = false
}

async function openNotifications(): Promise<void> {
  notificationOpen.value = true
  await ui.refreshNotifications()
}

async function markRead(): Promise<void> {
  await ui.markNotificationsRead()
}

async function logout(): Promise<void> {
  await auth.logout()
  void router.replace('/login')
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  const main = document.querySelector('.page')
  main?.addEventListener('touchstart', touchStartHandler as EventListener, { passive: true })
  main?.addEventListener('touchmove', touchMoveHandler as EventListener, { passive: true })
  main?.addEventListener('touchend', touchEndHandler as EventListener, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  const main = document.querySelector('.page')
  main?.removeEventListener('touchstart', touchStartHandler as EventListener)
  main?.removeEventListener('touchmove', touchMoveHandler as EventListener)
  main?.removeEventListener('touchend', touchEndHandler as EventListener)
})
</script>

<template>
  <div class="shell" :class="{ 'shell--collapsed': ui.sidebarCollapsed }">
    <aside class="sidebar" aria-label="Primary">
      <div class="sidebar__brand">
        <div class="sidebar__mark">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
            <path d="M4 18V8.6c0-.9 1-1.4 1.7-.9L12 12.6l6.3-4.9c.7-.5 1.7 0 1.7.9V18" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
            <circle cx="12" cy="17.4" r="1.5" fill="currentColor" />
          </svg>
        </div>
        <div class="sidebar__wordmark">
          <strong>MaleoCloud</strong>
          <span>Control panel</span>
        </div>
      </div>

      <button class="sidebar__search" type="button" @click="ui.paletteOpen = true">
        <Search :size="15" />
        <span>Search or jump to…</span>
        <kbd>⌘K</kbd>
      </button>

      <nav class="sidebar__nav scroll-thin">
        <template v-for="(items, section) in sections" :key="section">
          <div class="sidebar__group">{{ section }}</div>
          <RouterLink
            v-for="item in items"
            :key="item.to"
            :to="item.to"
            :class="['nav-item', { active: isActive(item.to) }]"
            :title="item.label"
          >
            <component :is="item.icon" :size="17" :stroke-width="1.9" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </template>
      </nav>

      <div class="sidebar__footer">
        <button class="nav-item" type="button" @click="ui.toggleSidebar()">
          <PanelLeftClose v-if="!ui.sidebarCollapsed" :size="17" :stroke-width="1.9" />
          <PanelLeftOpen v-else :size="17" :stroke-width="1.9" />
          <span>Collapse</span>
        </button>
        <button class="nav-item" type="button" @click="ui.toggleTheme()">
          <Moon v-if="ui.theme === 'light'" :size="17" :stroke-width="1.9" />
          <Sun v-else :size="17" :stroke-width="1.9" />
          <span>{{ ui.theme === 'light' ? 'Dark glass' : 'Daylight glass' }}</span>
        </button>
        <RouterLink to="/settings" class="sidebar__user">
          <div class="avatar">{{ initials(auth.user?.name) }}</div>
          <div class="sidebar__user-meta">
            <strong>{{ auth.user?.name }}</strong>
            <span>{{ auth.user?.organizationName ?? auth.user?.email }}</span>
          </div>
        </RouterLink>
      </div>
    </aside>

    <div class="shell__main">
      <header class="topbar">
        <button class="icon-btn icon-btn--ghost" type="button" aria-label="Menu" @click="mobileMenuOpen = true">
          <Menu :size="19" />
        </button>
        <div class="topbar__title">
          <h1>{{ currentTitle }}</h1>
          <span>{{ currentSubtitle }}</span>
        </div>
        <div class="topbar__actions">
          <button class="icon-btn" type="button" aria-label="Command palette" @click="ui.paletteOpen = true">
            <Command :size="17" />
          </button>
          <button class="icon-btn" type="button" aria-label="Notifications" @click="openNotifications">
            <Bell :size="17" />
            <span v-if="ui.unread" class="icon-btn__dot" />
          </button>
          <button class="icon-btn" type="button" aria-label="Toggle theme" @click="ui.toggleTheme()">
            <Moon v-if="ui.theme === 'light'" :size="17" />
            <Sun v-else :size="17" />
          </button>
        </div>
      </header>

      <main class="page">
        <RouterView v-slot="{ Component }">
          <Transition name="page" mode="out-in">
            <component :is="Component" />
          </Transition>
        </RouterView>
      </main>
    </div>

    <nav class="mobile-nav" aria-label="Mobile navigation">
      <RouterLink
        v-for="item in MOBILE_ITEMS.filter((entry) => entry.to !== '/ops' || auth.isInternal)"
        :key="item.to"
        :to="item.to"
        :class="['mobile-nav__item', { active: isActive(item.to) }]"
      >
        <component :is="item.icon" :stroke-width="1.9" />
        <span>{{ item.label }}</span>
      </RouterLink>
    </nav>

    <div class="pull-indicator" :class="{ visible: pullDistance > 20 || refreshing }">
      {{ refreshing ? 'Refreshing…' : pullDistance > 52 ? 'Release to refresh' : 'Pull to refresh' }}
    </div>

    <MSheet :open="notificationOpen" title="Notifications" subtitle="Deployments, payments and incidents" size="sm" @close="notificationOpen = false">
      <div class="row-between" style="margin-bottom: 10px">
        <span class="muted small">{{ ui.unread }} unread</span>
        <MButton size="sm" variant="ghost" @click="markRead">
          <template #icon><CheckCheck :size="13" /></template>
          Mark all read
        </MButton>
      </div>
      <div v-if="!ui.notifications.length" class="muted small center" style="padding: 26px 0">
        Nothing yet. Deployment and billing events appear here.
      </div>
      <div v-for="item in ui.notifications" :key="item.id" class="list-row">
        <span class="dot" :class="item.read_at ? 'dot--low' : 'dot--medium'" />
        <div class="grow">
          <div class="strong small">{{ item.title }}</div>
          <div class="muted tiny">{{ item.body }}</div>
          <div class="faint tiny" style="margin-top: 2px">{{ timeAgo(item.read_at ?? undefined) }}</div>
        </div>
        <RouterLink v-if="item.link" :to="item.link" class="muted" @click="notificationOpen = false">
          <ChevronRight :size="15" />
        </RouterLink>
      </div>
    </MSheet>

    <MSheet :open="mobileMenuOpen" title="Menu" :subtitle="auth.user?.organizationName ?? ''" @close="mobileMenuOpen = false">
      <div class="stack-sm">
        <RouterLink
          v-for="item in visibleNav"
          :key="item.to"
          :to="item.to"
          class="nav-item"
          :class="{ active: isActive(item.to) }"
          @click="mobileMenuOpen = false"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.9" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </div>
      <hr class="glass-line" style="margin: 14px 0" />
      <div class="stack-sm">
        <RouterLink to="/device" class="nav-item" @click="mobileMenuOpen = false">
          <Smartphone :size="17" /> <span>Authorize device</span>
        </RouterLink>
        <RouterLink to="/team" class="nav-item" @click="mobileMenuOpen = false">
          <ShieldCheck :size="17" /> <span>Team &amp; security</span>
        </RouterLink>
        <button class="nav-item" type="button" @click="logout(); mobileMenuOpen = false">
          <LogOut :size="17" /> <span>Sign out</span>
        </button>
      </div>
    </MSheet>

    <CommandPalette v-model:open="ui.paletteOpen" />

    <div class="toasts" aria-live="polite">
      <div v-for="toast in ui.toasts" :key="toast.id" :class="['toast', `toast--${toast.tone}`]">
        {{ toast.message }}
        <button type="button" aria-label="Dismiss" @click="ui.toasts = ui.toasts.filter((entry) => entry.id !== toast.id)">
          <X :size="13" />
        </button>
      </div>
    </div>
  </div>
</template>

<style>
.toasts {
  position: fixed;
  right: 18px;
  bottom: calc(18px + env(safe-area-inset-bottom, 0px));
  z-index: 80;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(360px, calc(100vw - 36px));
}

@media (max-width: 1023px) {
  .toasts {
    bottom: calc(84px + env(safe-area-inset-bottom, 0px));
    left: 12px;
    right: 12px;
    max-width: none;
  }
}

.toast {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 13px;
  border-radius: 14px;
  font-size: 12.5px;
  font-weight: 560;
  background: var(--glass-strong);
  backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-lg);
  color: var(--ink);
  line-height: 1.4;
}

.toast button {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--ink-faint);
  cursor: pointer;
  padding: 0;
  line-height: 1;
}

.toast--ok {
  border-color: rgba(16, 185, 129, 0.35);
}
.toast--error {
  border-color: rgba(239, 68, 68, 0.4);
}
.toast--info {
  border-color: rgba(11, 94, 215, 0.3);
}
</style>
