import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
  ROLE_LABELS,
  INTERNAL_ROLES,
  type PlanDefinition,
} from '@maleo/shared-types'
import { all, one, run, tx } from './index.ts'
import { logger } from '../logger.ts'
import { STARTERS } from '../lib/starters.ts'

const PERMISSION_DESCRIPTIONS: Record<string, string> = {
  'project:read': 'Read projects and deployments',
  'project:write': 'Create and update projects',
  'project:delete': 'Delete projects',
  'deploy:read': 'Read deployment history and logs',
  'deploy:create': 'Upload and build new deployments',
  'deploy:promote': 'Promote a deployment to production',
  'deploy:rollback': 'Roll production back to an earlier deployment',
  'env:read': 'Read masked environment variables',
  'env:write': 'Create and rotate environment variables',
  'gungnir:read': 'Read virtual hosts and the Gungnirfile',
  'gungnir:write': 'Modify routes, TLS and reload Gungnir',
  'domain:read': 'Read DNS zones and records',
  'domain:write': 'Manage DNS zones and records',
  'database:read': 'Browse managed databases',
  'database:write': 'Provision and delete managed databases',
  'runtime:read': 'Read runtime metrics',
  'runtime:write': 'Change runtimes, cron and workers',
  'billing:read': 'Read invoices and subscription',
  'billing:manage': 'Checkout, upload proofs and cancel invoices',
  'billing:verify': 'Verify manual transfers',
  'community:submit': 'Apply for the Community plan',
  'community:review': 'Review Community applications',
  'team:read': 'Read team members',
  'team:manage': 'Invite and change team roles',
  'token:manage': 'Create and revoke API tokens',
  'audit:read': 'Read audit logs',
  'ops:read': 'Read operational dashboards',
  'ops:write': 'Manage tasks and operational data',
  'ops:shift': 'Check in and hand over shifts',
  'ops:kpi': 'Record KPI definitions and values',
  'ops:timeline': 'Manage timelines and incidents',
  'ops:finance': 'Read revenue and finance operations',
  'node:read': 'Read node inventory and live telemetry',
  'node:manage': 'Manage nodes and global Gungnir',
  'tenant:manage': 'Suspend, unsuspend and impersonate tenants',
  'platform:admin': 'Full platform administration',
}

export const PLANS: PlanDefinition[] = [
  {
    code: 'hobby',
    name: 'Hobby',
    priceIdr: 0,
    vcpu: 0.5,
    ramMb: 512,
    diskGb: 2,
    bandwidthGb: 25,
    maxProjects: 2,
    maxDomains: 0,
    maxDatabases: 1,
    buildPriority: 'standard',
    sla: 'Community forum',
    sortOrder: 1,
    badge: null,
    features: [
      '0.5 vCPU / 512 MB / 2 GB NVMe',
      '2 projects (sleep after 30m idle)',
      '*.maleo.app subdomain',
      '1 database (256 MB)',
      'IDE / CLI auto-deploy',
      'Manual backups',
    ],
  },
  {
    code: 'community',
    name: 'Community',
    priceIdr: 0,
    vcpu: 2,
    ramMb: 2048,
    diskGb: 15,
    bandwidthGb: 100,
    maxProjects: 6,
    maxDomains: 3,
    maxDatabases: 3,
    buildPriority: 'priority',
    sla: 'Forum + priority community',
    sortOrder: 2,
    badge: 'Verified',
    features: [
      '2 vCPU / 2 GB / 15 GB NVMe',
      '6 projects, always-on',
      '3 custom domains + auto SSL',
      '3 databases (2 GB total)',
      'Priority RuFast & Papastro build cache',
      'Weekly backups, 2 retained',
      'Requires Community eligibility',
    ],
  },
  {
    code: 'pro',
    name: 'Pro',
    priceIdr: 79_000,
    vcpu: 2,
    ramMb: 4096,
    diskGb: 40,
    bandwidthGb: 500,
    maxProjects: 15,
    maxDomains: 0,
    maxDatabases: 10,
    buildPriority: 'priority',
    sla: 'Email & ticket, 24h',
    sortOrder: 3,
    badge: null,
    features: [
      '2 vCPU / 4 GB / 40 GB NVMe',
      '15 projects, always-on',
      'Unlimited custom domains',
      '10 databases (15 GB)',
      'Preview URLs on every deploy',
      'Daily backups, 7 retained',
    ],
  },
  {
    code: 'plus',
    name: 'Plus',
    priceIdr: 249_000,
    vcpu: 4,
    ramMb: 8192,
    diskGb: 100,
    bandwidthGb: 2000,
    maxProjects: 40,
    maxDomains: 0,
    maxDatabases: 25,
    buildPriority: 'dedicated',
    sla: 'Priority ticket, 4h',
    sortOrder: 4,
    badge: 'Popular',
    features: [
      '4 vCPU / 8 GB / 100 GB NVMe',
      '40 projects, team RBAC',
      'Dedicated build worker',
      'Staging + production environments',
      '25 databases (50 GB)',
      'Daily backups, 30 retained',
    ],
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    priceIdr: 1_499_000,
    vcpu: 16,
    ramMb: 32768,
    diskGb: 500,
    bandwidthGb: 10000,
    maxProjects: 0,
    maxDomains: 0,
    maxDatabases: 0,
    buildPriority: 'isolated',
    sla: '99.99% SLA + dedicated NOC shift',
    sortOrder: 5,
    badge: null,
    features: [
      '16+ vCPU / 32+ GB / 500 GB+ dedicated',
      'Unlimited projects',
      'Dedicated IP + wildcard SSL',
      'Isolated build cluster',
      'Hourly, multi-region backups',
      'Private Git + SSO',
      'Stealth mode header policy',
    ],
  },
  {
    code: 'custom',
    name: 'Custom',
    priceIdr: 49_000,
    vcpu: 1,
    ramMb: 1024,
    diskGb: 20,
    bandwidthGb: 100,
    maxProjects: 5,
    maxDomains: 5,
    maxDatabases: 2,
    buildPriority: 'priority',
    sla: 'Negotiated',
    sortOrder: 6,
    badge: null,
    features: [
      'Resource sliders: vCPU, RAM, NVMe, bandwidth',
      'Quoted monthly price',
      'Choose any supported runtime',
      'Custom SLA available',
    ],
  },
]

const BANKS = [
  { id: 'bnk_bca', bank: 'BCA', accountNumber: '0000000000', accountName: 'MALEO CLOUD (configure in admin)' },
  { id: 'bnk_mandiri', bank: 'Mandiri', accountNumber: '0000000000', accountName: 'MALEO CLOUD (configure in admin)' },
]

const SHIFT_TEMPLATES = [
  { id: 'stp_morning', name: 'Pagi', startTime: '06:00', endTime: '14:00', kind: 'morning' },
  { id: 'stp_afternoon', name: 'Siang', startTime: '14:00', endTime: '22:00', kind: 'afternoon' },
  { id: 'stp_night', name: 'Malam', startTime: '22:00', endTime: '06:00', kind: 'night' },
  { id: 'stp_oncall', name: 'On-call Backup', startTime: '00:00', endTime: '23:59', kind: 'oncall' },
]

const KPI_DEFINITIONS = [
  { code: 'uptime_sla', name: 'Uptime SLA', unit: 'percent', target: 99.9, division: 'infrastructure', direction: 'higher' },
  { code: 'gungnir_p95', name: 'Gungnir p95 response time', unit: 'ms', target: 120, division: 'infrastructure', direction: 'lower' },
  { code: 'build_success_rate', name: 'Build success rate', unit: 'percent', target: 97, division: 'engineering', direction: 'higher' },
  { code: 'mttr', name: 'Mean time to recovery', unit: 'ms', target: 60, division: 'infrastructure', direction: 'lower' },
  { code: 'mrr', name: 'Monthly recurring revenue', unit: 'idr', target: 50_000_000, division: 'business', direction: 'higher' },
  { code: 'conversion_rate', name: 'Paid conversion rate', unit: 'percent', target: 8, division: 'business', direction: 'higher' },
  { code: 'churn_rate', name: 'Churn rate', unit: 'percent', target: 3, division: 'business', direction: 'lower' },
  { code: 'manual_verify_time', name: 'Manual verification time', unit: 'count', target: 2, division: 'support', direction: 'lower' },
]

export function seedReference(): void {
  tx(() => {
    for (const code of PERMISSIONS) {
      run(
        'INSERT INTO identity_permissions (code, description) VALUES (?, ?) ON CONFLICT(code) DO NOTHING',
        code,
        PERMISSION_DESCRIPTIONS[code] ?? code,
      )
    }
    for (const role of ROLES) {
      run(
        'INSERT INTO identity_roles (code, name, scope) VALUES (?, ?, ?) ON CONFLICT(code) DO NOTHING',
        role,
        ROLE_LABELS[role],
        INTERNAL_ROLES.includes(role) ? 'internal' : 'customer',
      )
      for (const permission of ROLE_PERMISSIONS[role]) {
        run(
          'INSERT INTO identity_role_permissions (role_code, permission_code) VALUES (?, ?) ON CONFLICT DO NOTHING',
          role,
          permission,
        )
      }
    }
    for (const plan of PLANS) {
      run(
        `INSERT INTO billing_plans
           (code, name, price_idr, vcpu, ram_mb, disk_gb, bandwidth_gb, max_projects, max_domains,
            max_databases, build_priority, sla, badge, sort_order, features, is_public)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(code) DO NOTHING`,
        plan.code,
        plan.name,
        plan.priceIdr,
        plan.vcpu,
        plan.ramMb,
        plan.diskGb,
        plan.bandwidthGb,
        plan.maxProjects,
        plan.maxDomains,
        plan.maxDatabases,
        plan.buildPriority,
        plan.sla,
        plan.badge,
        plan.sortOrder,
        JSON.stringify(plan.features),
      )
    }
    for (const starter of STARTERS) {
      run(
        `INSERT INTO hosting_starters (code, name, framework, tagline, description, category, first_class, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           name = excluded.name, framework = excluded.framework, tagline = excluded.tagline,
           description = excluded.description, category = excluded.category,
           first_class = excluded.first_class, sort_order = excluded.sort_order`,
        starter.code,
        starter.name,
        starter.framework,
        starter.tagline,
        starter.description,
        starter.category,
        starter.firstClass ? 1 : 0,
        starter.sortOrder,
      )
    }
    for (const bank of BANKS) {
      run(
        'INSERT INTO billing_bank_accounts (id, bank, account_number, account_name, is_active) VALUES (?, ?, ?, ?, 1) ON CONFLICT(id) DO NOTHING',
        bank.id,
        bank.bank,
        bank.accountNumber,
        bank.accountName,
      )
    }
    for (const template of SHIFT_TEMPLATES) {
      run(
        'INSERT INTO ops_shift_templates (id, name, start_time, end_time, kind) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
        template.id,
        template.name,
        template.startTime,
        template.endTime,
        template.kind,
      )
    }
    for (const kpi of KPI_DEFINITIONS) {
      run(
        `INSERT INTO ops_kpi_definitions (code, name, unit, target, division, direction) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(code) DO NOTHING`,
        kpi.code,
        kpi.name,
        kpi.unit,
        kpi.target,
        kpi.division,
        kpi.direction,
      )
    }
  })

  const existing = one<{ total: number }>('SELECT COUNT(*) AS total FROM hosting_nodes')?.total ?? 0
  if (!existing) {
    run(
      `INSERT INTO hosting_nodes (id, name, region, address, status, role, capacity_vcpu, capacity_ram_mb, last_seen_at, meta)
       VALUES (?, ?, ?, ?, 'online', 'control-plane', ?, ?, ?, ?)`,
      'nod_id_bdg_1',
      'id-bdg-1 control plane',
      'id-bdg-1',
      'local',
      Number(process.env.MALEO_NODE_VCPU ?? 4),
      Number(process.env.MALEO_NODE_RAM_MB ?? 8192),
      new Date().toISOString(),
      JSON.stringify({ gungnir: '0.9', maleod: 'not-connected' }),
    )
  }

  const counts = all<{ role: string; total: number }>('SELECT code AS role, 1 AS total FROM identity_roles')
  logger.info('reference data ready', { roles: counts.length, plans: PLANS.length })
}
