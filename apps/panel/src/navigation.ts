import {
  Activity,
  Boxes,
  CalendarClock,
  Clock,
  Cpu,
  CreditCard,
  Database,
  Gauge,
  GitBranch,
  Globe,
  LayoutDashboard,
  ListChecks,
  Mail,
  Network,
  ServerCog,
  ShieldCheck,
  Store,
  Terminal,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-vue-next'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  section: 'Workspace' | 'Platform' | 'Operations'
  permission?: string
  internal?: boolean
  mobile?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/overview', label: 'Overview', icon: LayoutDashboard, section: 'Workspace', mobile: true },
  { to: '/projects', label: 'Projects & Apps', icon: Boxes, section: 'Workspace', permission: 'project:read', mobile: true },
  { to: '/runtimes', label: 'Runtimes & Languages', icon: Cpu, section: 'Platform', permission: 'runtime:read' },
  { to: '/databases', label: 'Databases', icon: Database, section: 'Platform', permission: 'database:read' },
  { to: '/domains', label: 'Domains & DNS', icon: Globe, section: 'Platform', permission: 'domain:read' },
  { to: '/cron', label: 'Cron & Automations', icon: Clock, section: 'Platform', permission: 'runtime:read' },
  { to: '/email', label: 'Email Services', icon: Mail, section: 'Platform', permission: 'domain:read' },
  { to: '/terminal', label: 'Terminal', icon: Terminal, section: 'Platform', permission: 'runtime:read' },
  { to: '/marketplace', label: 'Marketplace', icon: Store, section: 'Platform', permission: 'project:read' },
  { to: '/gungnir', label: 'Gungnir Edge', icon: Network, section: 'Platform', permission: 'gungnir:read' },
  { to: '/observability', label: 'Observability', icon: Activity, section: 'Platform', permission: 'runtime:read' },
  { to: '/billing', label: 'Billing & Plans', icon: CreditCard, section: 'Platform', permission: 'billing:read', mobile: true },
  { to: '/community', label: 'Community Plan', icon: UserCheck, section: 'Platform', permission: 'community:submit' },
  { to: '/team', label: 'Team & Security', icon: Users, section: 'Platform', permission: 'team:read' },
  { to: '/audit', label: 'Audit Log', icon: ShieldCheck, section: 'Platform', permission: 'audit:read' },
  { to: '/ops', label: 'Executive Overview', icon: Gauge, section: 'Operations', internal: true, mobile: true },
  { to: '/ops/nodes', label: 'Nodes & Daemon', icon: ServerCog, section: 'Operations', internal: true, permission: 'ops:read' },
  { to: '/ops/tasks', label: 'Tasks Board', icon: ListChecks, section: 'Operations', internal: true },
  { to: '/ops/timelines', label: 'Timelines & Incidents', icon: GitBranch, section: 'Operations', internal: true },
  { to: '/ops/shifts', label: 'Schedules & Shifts', icon: CalendarClock, section: 'Operations', internal: true },
  { to: '/ops/kpi', label: 'KPI Scorecard', icon: Gauge, section: 'Operations', internal: true },
  { to: '/ops/finance', label: 'Finance Ops', icon: Wallet, section: 'Operations', internal: true },
  { to: '/ops/community', label: 'Community Queue', icon: UserCheck, section: 'Operations', internal: true },
  { to: '/ops/settings', label: 'Platform Settings', icon: Globe, section: 'Operations', internal: true, permission: 'platform:admin' },
]

export const MOBILE_ITEMS: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/overview', label: 'Home', icon: LayoutDashboard },
  { to: '/projects', label: 'Projects', icon: Boxes },
  { to: '/gungnir', label: 'Edge', icon: Network },
  { to: '/ops', label: 'Ops', icon: ShieldCheck },
  { to: '/settings', label: 'Menu', icon: Users },
]
