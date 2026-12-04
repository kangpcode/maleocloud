import { defineStore } from 'pinia'
import { api, ApiError } from './api.ts'

export interface Viewer {
  id: string
  email: string
  name: string
  roles: string[]
  permissions: string[]
  internal: boolean
  organizationId: string | null
  organizationName: string | null
  totpEnabled: boolean
}

interface AuthState {
  user: Viewer | null
  ready: boolean
  pendingTotp: boolean
  error: string
}

export const useAuth = defineStore('auth', {
  state: (): AuthState => ({ user: null, ready: false, pendingTotp: false, error: '' }),
  getters: {
    isInternal: (state) => Boolean(state.user?.internal),
    displayPlan(state): string {
      return state.user?.organizationName ?? 'Personal workspace'
    },
  },
  actions: {
    has(permission: string | string[]): boolean {
      if (!this.user) return false
      const list = Array.isArray(permission) ? permission : [permission]
      return list.some((code) => this.user!.permissions.includes(code))
    },
    async bootstrap(): Promise<void> {
      try {
        const result = await api<{ user: Viewer }>('/api/v1/auth/me')
        this.user = result.user
      } catch (error) {
        this.user = null
        if (!(error instanceof ApiError) || error.status !== 401) {
          this.error = error instanceof Error ? error.message : 'Unable to reach the control plane'
        }
      } finally {
        this.ready = true
      }
    },
    async login(email: string, password: string, totp?: string): Promise<void> {
      this.error = ''
      this.pendingTotp = false
      try {
        const result = await api<{ user: Viewer }>('/api/v1/auth/login', {
          body: { email, password, ...(totp ? { totp } : {}) },
        })
        this.user = result.user
      } catch (error) {
        if (error instanceof ApiError && error.code === 'totp_required') {
          this.pendingTotp = true
        }
        this.error = error instanceof Error ? error.message : 'Sign in failed'
        throw error
      }
    },
    async register(input: { email: string; password: string; name: string; organization?: string }): Promise<void> {
      this.error = ''
      const result = await api<{ user: Viewer }>('/api/v1/auth/register', { body: input })
      this.user = result.user
    },
    async logout(): Promise<void> {
      try {
        await api('/api/v1/auth/logout', { method: 'POST' })
      } finally {
        this.user = null
      }
    },
  },
})

interface UiState {
  theme: 'light' | 'dark'
  sidebarCollapsed: boolean
  paletteOpen: boolean
  mobileMenuOpen: boolean
  toasts: { id: number; message: string; tone: 'ok' | 'error' | 'info' }[]
  notifications: { id: string; title: string; body: string | null; link: string | null; read_at: string | null }[]
  unread: number
}

let toastSeq = 0

export const useUi = defineStore('ui', {
  state: (): UiState => ({
    theme: (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') ?? 'light',
    sidebarCollapsed: window.innerWidth < 1280,
    paletteOpen: false,
    mobileMenuOpen: false,
    toasts: [],
    notifications: [],
    unread: 0,
  }),
  actions: {
    toggleTheme(): void {
      this.theme = this.theme === 'light' ? 'dark' : 'light'
      document.documentElement.setAttribute('data-theme', this.theme)
      localStorage.setItem('maleo.theme', this.theme)
    },
    toggleSidebar(): void {
      this.sidebarCollapsed = !this.sidebarCollapsed
    },
    toast(message: string, tone: 'ok' | 'error' | 'info' = 'info'): void {
      toastSeq += 1
      const id = toastSeq
      this.toasts.push({ id, message, tone })
      window.setTimeout(() => {
        this.toasts = this.toasts.filter((toast) => toast.id !== id)
      }, 4200)
    },
    async refreshNotifications(): Promise<void> {
      try {
        const result = await api<{ notifications: UiState['notifications']; unread: number }>('/api/v1/notifications')
        this.notifications = result.notifications
        this.unread = result.unread
      } catch {
        this.notifications = []
      }
    },
    async markNotificationsRead(): Promise<void> {
      try {
        await api('/api/v1/notifications/read', { body: {} })
        this.unread = 0
        this.notifications = this.notifications.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() }))
      } catch {
        /* ignore */
      }
    },
  },
})
