/**
 * MaleoCloud RBAC matrix — a single source of truth shared by the control
 * plane (enforcement) and the panel (rendering). Permissions are flat codes so
 * they can be stored in `identity_permissions` and attached to API tokens.
 */

export const PERMISSIONS = [
  'project:read',
  'project:write',
  'project:delete',
  'deploy:read',
  'deploy:create',
  'deploy:promote',
  'deploy:rollback',
  'env:read',
  'env:write',
  'gungnir:read',
  'gungnir:write',
  'domain:read',
  'domain:write',
  'database:read',
  'database:write',
  'runtime:read',
  'runtime:write',
  'billing:read',
  'billing:manage',
  'billing:verify',
  'community:submit',
  'community:review',
  'team:read',
  'team:manage',
  'token:manage',
  'audit:read',
  'ops:read',
  'ops:write',
  'ops:shift',
  'ops:kpi',
  'ops:timeline',
  'ops:finance',
  'node:read',
  'node:manage',
  'tenant:manage',
  'platform:admin',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export const ROLES = [
  'superadmin',
  'noc_sre',
  'support_billing',
  'ops_manager',
  'org_owner',
  'developer',
  'billing_viewer',
  'individual',
] as const

export type Role = (typeof ROLES)[number]

/** Roles that belong to the internal MaleoCloud team (ops panel access). */
export const INTERNAL_ROLES: Role[] = ['superadmin', 'noc_sre', 'support_billing', 'ops_manager']

export const ROLE_LABELS: Record<Role, string> = {
  superadmin: 'Superadmin / Principal',
  noc_sre: 'NOC / SRE Engineer',
  support_billing: 'Support & Billing Officer',
  ops_manager: 'Ops Manager / Team Lead',
  org_owner: 'Organization Owner',
  developer: 'Team Developer',
  billing_viewer: 'Billing & Finance Viewer',
  individual: 'Individual User',
}

const CUSTOMER_READ: Permission[] = [
  'project:read',
  'deploy:read',
  'env:read',
  'gungnir:read',
  'domain:read',
  'database:read',
  'runtime:read',
  'team:read',
  'billing:read',
  'community:submit',
  'token:manage',
]

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  superadmin: [...PERMISSIONS],
  noc_sre: [
    ...CUSTOMER_READ,
    'project:write',
    'deploy:create',
    'deploy:promote',
    'deploy:rollback',
    'gungnir:write',
    'runtime:write',
    'node:read',
    'node:manage',
    'ops:read',
    'ops:write',
    'ops:shift',
    'ops:timeline',
    'audit:read',
    'tenant:manage',
  ],
  support_billing: [
    ...CUSTOMER_READ,
    'billing:verify',
    'community:review',
    'ops:read',
    'ops:write',
    'ops:shift',
    'ops:finance',
    'audit:read',
    'tenant:manage',
  ],
  ops_manager: [
    ...CUSTOMER_READ,
    'deploy:read',
    'ops:read',
    'ops:write',
    'ops:shift',
    'ops:kpi',
    'ops:timeline',
    'ops:finance',
    'audit:read',
    'node:read',
  ],
  org_owner: [
    ...CUSTOMER_READ,
    'project:write',
    'project:delete',
    'deploy:create',
    'deploy:promote',
    'deploy:rollback',
    'env:write',
    'gungnir:write',
    'domain:write',
    'database:write',
    'runtime:write',
    'billing:manage',
    'team:manage',
    'audit:read',
  ],
  developer: [
    ...CUSTOMER_READ,
    'project:write',
    'deploy:create',
    'deploy:promote',
    'deploy:rollback',
    'env:write',
    'domain:write',
    'database:write',
    'runtime:write',
  ],
  billing_viewer: ['project:read', 'billing:read'],
  individual: [
    ...CUSTOMER_READ,
    'project:write',
    'project:delete',
    'deploy:create',
    'deploy:promote',
    'deploy:rollback',
    'env:write',
    'gungnir:write',
    'domain:write',
    'database:write',
    'runtime:write',
    'billing:manage',
    'team:manage',
  ],
}

export function permissionsForRoles(roles: readonly Role[]): Permission[] {
  const set = new Set<Permission>()
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role] ?? []) set.add(permission)
  }
  return [...set]
}

export function can(held: readonly Permission[], required: Permission | Permission[]): boolean {
  const list = Array.isArray(required) ? required : [required]
  return list.some((permission) => held.includes(permission))
}

export function isInternal(roles: readonly Role[]): boolean {
  return roles.some((role) => INTERNAL_ROLES.includes(role))
}
