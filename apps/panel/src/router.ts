import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { useAuth } from './stores.ts'

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('./views/LoginView.vue'),
    meta: { public: true, title: 'Sign in' },
  },
  {
    path: '/',
    redirect: '/overview',
  },
  {
    path: '/overview',
    name: 'overview',
    component: () => import('./views/OverviewView.vue'),
    meta: { title: 'Overview', subtitle: 'Projects, quota and live edge status' },
  },
  {
    path: '/projects',
    name: 'projects',
    component: () => import('./views/ProjectsView.vue'),
    meta: { title: 'Projects & Apps', subtitle: 'Deployments, preview URLs and build settings' },
  },
  {
    path: '/projects/:projectId',
    name: 'project',
    component: () => import('./views/ProjectView.vue'),
    meta: { title: 'Project', subtitle: 'Deployments, environment, routes and databases' },
  },
  {
    path: '/projects/:projectId/files',
    name: 'project-files',
    component: () => import('./views/FilesView.vue'),
    meta: { title: 'Files', subtitle: 'Project file store' },
  },
  {
    path: '/runtimes',
    name: 'runtimes',
    component: () => import('./views/RuntimesView.vue'),
    meta: { title: 'Runtimes & Languages', subtitle: 'Language versions, workers and process profiles', permission: 'runtime:read' },
  },
  {
    path: '/databases',
    name: 'databases',
    component: () => import('./views/DatabasesView.vue'),
    meta: { title: 'Databases', subtitle: 'Managed instances and the read-only query browser', permission: 'database:read' },
  },
  {
    path: '/domains',
    name: 'domains',
    component: () => import('./views/DomainsView.vue'),
    meta: { title: 'Domains & DNS', subtitle: 'Hostnames, authoritative zones and certificates', permission: 'domain:read' },
  },
  {
    path: '/cron',
    name: 'cron',
    component: () => import('./views/CronView.vue'),
    meta: { title: 'Cron & Automations', subtitle: 'Scheduled project commands', permission: 'runtime:read' },
  },
  {
    path: '/email',
    name: 'email',
    component: () => import('./views/EmailView.vue'),
    meta: { title: 'Email Services', subtitle: 'Mail domains, DKIM and forwarders', permission: 'domain:read' },
  },
  {
    path: '/marketplace',
    name: 'marketplace',
    component: () => import('./views/MarketplaceView.vue'),
    meta: { title: 'Marketplace', subtitle: 'One-click RuFast, Papastro and polyglot starters', permission: 'project:read' },
  },
  {
    path: '/terminal',
    name: 'terminal',
    component: () => import('./views/TerminalView.vue'),
    meta: { title: 'Terminal', subtitle: 'Read-only artifact console for the active deployment', permission: 'runtime:read' },
  },
  {
    path: '/gungnir',
    name: 'gungnir',
    component: () => import('./views/GungnirView.vue'),
    meta: { title: 'Gungnir Edge', subtitle: 'Virtual hosts, TLS, rate limits and the live Gungnirfile', permission: 'gungnir:read' },
  },
  {
    path: '/observability',
    name: 'observability',
    component: () => import('./views/ObservabilityView.vue'),
    meta: { title: 'Observability', subtitle: 'Real host telemetry and build health', permission: 'runtime:read' },
  },
  {
    path: '/billing',
    name: 'billing',
    component: () => import('./views/BillingView.vue'),
    meta: { title: 'Billing & Plans', subtitle: 'Subscription, invoices and payment channels', permission: 'billing:read' },
  },
  {
    path: '/community',
    name: 'community',
    component: () => import('./views/CommunityView.vue'),
    meta: { title: 'Community Plan', subtitle: 'Eligibility, evidence and six-month re-verification', permission: 'community:submit' },
  },
  {
    path: '/team',
    name: 'team',
    component: () => import('./views/TeamView.vue'),
    meta: { title: 'Team & Security', subtitle: 'Members, RBAC matrix and API tokens', permission: 'team:read' },
  },
  {
    path: '/audit',
    name: 'audit',
    component: () => import('./views/AuditView.vue'),
    meta: { title: 'Audit Log', subtitle: 'Immutable trail of sensitive actions', permission: 'audit:read' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('./views/SettingsView.vue'),
    meta: { title: 'Settings', subtitle: 'Account, two-factor authentication and sessions' },
  },
  {
    path: '/device',
    name: 'device',
    component: () => import('./views/DeviceView.vue'),
    meta: { title: 'Authorize device', subtitle: 'Approve a CLI or IDE sign-in' },
  },
  {
    path: '/ops',
    name: 'ops',
    component: () => import('./views/OpsOverviewView.vue'),
    meta: { title: 'Executive Overview', subtitle: 'Revenue, nodes, queues and the active shift', internal: true },
  },
  {
    path: '/ops/nodes',
    name: 'ops-nodes',
    component: () => import('./views/OpsNodesView.vue'),
    meta: { title: 'Nodes & Daemon', subtitle: 'Node fleet and the maleod runtime daemon', internal: true, permission: 'ops:read' },
  },
  {
    path: '/ops/tasks',
    name: 'ops-tasks',
    component: () => import('./views/OpsTasksView.vue'),
    meta: { title: 'Tasks Board', subtitle: 'Kanban across incidents, tickets and milestones', internal: true },
  },
  {
    path: '/ops/timelines',
    name: 'ops-timelines',
    component: () => import('./views/OpsTimelinesView.vue'),
    meta: { title: 'Timelines & Incidents', subtitle: 'Roadmap, maintenance and post-mortems', internal: true },
  },
  {
    path: '/ops/shifts',
    name: 'ops-shifts',
    component: () => import('./views/OpsShiftsView.vue'),
    meta: { title: 'Schedules & Shifts', subtitle: '24/7 roster, check-in and handover', internal: true },
  },
  {
    path: '/ops/kpi',
    name: 'ops-kpi',
    component: () => import('./views/OpsKpiView.vue'),
    meta: { title: 'KPI Scorecard', subtitle: 'Live platform metrics against targets', internal: true },
  },
  {
    path: '/ops/finance',
    name: 'ops-finance',
    component: () => import('./views/OpsFinanceView.vue'),
    meta: { title: 'Finance Ops', subtitle: 'Revenue and manual transfer verification', internal: true },
  },
  {
    path: '/ops/community',
    name: 'ops-community',
    component: () => import('./views/OpsCommunityView.vue'),
    meta: { title: 'Community Queue', subtitle: 'Eligibility review with automated evidence', internal: true },
  },
  {
    path: '/ops/settings',
    name: 'ops-settings',
    component: () => import('./views/PlatformSettingsView.vue'),
    meta: {
      title: 'Platform Settings',
      subtitle: 'Main domain, service domains, fallback and ACME contact',
      internal: true,
      permission: 'platform:admin',
    },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('./views/NotFoundView.vue'),
    meta: { title: 'Not found' },
  },
]

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior() {
    return { top: 0 }
  },
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  if (!auth.ready) await auth.bootstrap()

  if (to.meta.public) {
    if (auth.user) return { path: '/overview' }
    return true
  }
  if (!auth.user) {
    return { path: '/login', query: { next: to.fullPath } }
  }
  if (to.meta.internal && !auth.isInternal) {
    return { path: '/overview' }
  }
  const permission = to.meta.permission as string | undefined
  if (permission && !auth.has(permission)) {
    return { path: '/overview' }
  }
  return true
})

router.afterEach((to) => {
  const title = (to.meta.title as string | undefined) ?? 'Panel'
  document.title = `${title} · MaleoCloud`
})
