import { z } from 'zod'
import type { Role } from './rbac.js'

export * from './rbac.js'

/* -------------------------------------------------------------------------- */
/* Platform constants                                                          */
/* -------------------------------------------------------------------------- */

export const PLATFORM = {
  name: 'MaleoCloud',
  version: '0.2.0',
  engine: 'openpanel-native',
  region: 'id-bdg-1',
  panelPath: '/app',
} as const

export const SUPPORTED_FRAMEWORKS = [
  'rufast',
  'papastro',
  'astro',
  'vue',
  'react',
  'nextjs',
  'nuxt',
  'sveltekit',
  'php',
  'node',
  'bun',
  'deno',
  'python',
  'go',
  'rust',
  'java',
  'dotnet',
  'ruby',
  'static',
  'docker',
] as const

export type Framework = (typeof SUPPORTED_FRAMEWORKS)[number]

/** Sentinel option: resolve the runtime from the first artifact / repository. */
export const FRAMEWORK_AUTO = 'autodetect' as const
/** Sentinel option: user supplies a custom runtime name. */
export const FRAMEWORK_OTHER = 'other' as const

/** Options offered by the project-creation selector, in display order. */
export const SELECTABLE_FRAMEWORKS = [
  FRAMEWORK_AUTO,
  ...SUPPORTED_FRAMEWORKS,
  FRAMEWORK_OTHER,
] as const

export type SelectableFramework = (typeof SELECTABLE_FRAMEWORKS)[number]

export const FRAMEWORK_LABELS: Record<Framework, string> = {
  rufast: 'RuFast',
  papastro: 'Papastro',
  astro: 'Astro',
  vue: 'Vue',
  react: 'React',
  nextjs: 'Next.js',
  nuxt: 'Nuxt',
  sveltekit: 'SvelteKit',
  php: 'PHP',
  node: 'Node.js',
  bun: 'Bun',
  deno: 'Deno',
  python: 'Python',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  dotnet: '.NET',
  ruby: 'Ruby',
  static: 'Static',
  docker: 'Docker / OCI',
}

export const FIRST_CLASS_FRAMEWORKS: Framework[] = ['rufast', 'papastro']

export interface PlanDefinition {
  code: string
  name: string
  priceIdr: number
  vcpu: number
  ramMb: number
  diskGb: number
  bandwidthGb: number
  maxProjects: number
  maxDomains: number
  maxDatabases: number
  buildPriority: 'standard' | 'priority' | 'dedicated' | 'isolated'
  sla: string
  sortOrder: number
  badge: string | null
  features: string[]
}

/* -------------------------------------------------------------------------- */
/* Auth contracts                                                             */
/* -------------------------------------------------------------------------- */

export const emailSchema = z.string().trim().toLowerCase().email().max(254)
export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(200, 'Password is too long')

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(2).max(80),
  organization: z.string().trim().min(2).max(80).optional(),
})

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
  totp: z.string().trim().regex(/^\d{6}$/).optional(),
})

export const totpVerifySchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Six digit code required'),
})

export const apiTokenCreateSchema = z.object({
  name: z.string().trim().min(2).max(60),
  scopes: z.array(z.string().min(1)).min(1).max(20),
  expiresInDays: z.number().int().min(1).max(365).optional(),
})

export const deviceApproveSchema = z.object({
  userCode: z.string().trim().min(6).max(12).toUpperCase(),
})

/* -------------------------------------------------------------------------- */
/* Hosting contracts                                                          */
/* -------------------------------------------------------------------------- */

export const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'Lowercase letters, digits and dashes only')

export const createProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    slug: slugSchema.optional(),
    framework: z.enum(SELECTABLE_FRAMEWORKS).optional(),
    customFramework: z.string().trim().min(1).max(40).optional(),
    repository: z.string().trim().max(200).optional(),
  })
  .refine((value) => value.framework !== FRAMEWORK_OTHER || Boolean(value.customFramework), {
    message: 'Provide a runtime name for the custom framework',
    path: ['customFramework'],
  })

export const deploymentFileSchema = z.object({
  path: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .refine((value) => !value.includes('..') && !value.startsWith('/'), 'Unsafe artifact path'),
  sha256: z.string().trim().regex(/^[a-f0-9]{64}$/),
  content: z.string().optional(),
})

export const createDeploymentSchema = z.object({
  environment: z.enum(['production', 'preview']).default('preview'),
  commitRef: z.string().trim().max(120).optional(),
  message: z.string().trim().max(240).optional(),
  files: z.array(deploymentFileSchema).min(1).max(4000),
  healthPath: z.string().trim().max(120).optional(),
})

export const promoteSchema = z.object({
  deploymentId: z.string().trim().min(4).max(64),
})

export const envVarSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[A-Z_][A-Z0-9_]*$/, 'Use upper snake case'),
  value: z.string().max(8000),
  environment: z.enum(['production', 'preview']).default('production'),
})

export const routeSchema = z.object({
  hostname: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, 'Invalid hostname'),
  pathPrefix: z.string().trim().max(120).default('/'),
  deploymentId: z.string().trim().max(64).optional(),
  tls: z.boolean().default(true),
})

export const dnsRecordSchema = z.object({
  type: z.enum(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS']),
  name: z.string().trim().max(253).default('@'),
  value: z.string().trim().min(1).max(500),
  ttl: z.number().int().min(60).max(86400).default(3600),
  priority: z.number().int().min(0).max(65535).optional(),
})

export const cronJobSchema = z.object({
  name: z.string().trim().min(2).max(60),
  schedule: z
    .string()
    .trim()
    .min(9)
    .max(120)
    .regex(/^[\d*/,-\s]+$/, 'Cron expression may only contain digits, *, / , - and spaces'),
  command: z.string().trim().min(1).max(500),
})

/* -------------------------------------------------------------------------- */
/* Billing contracts                                                          */
/* -------------------------------------------------------------------------- */

export const checkoutSchema = z.object({
  planCode: z.string().trim().min(2).max(40),
  method: z.enum(['duitku', 'manual']),
  paymentMethod: z.string().trim().max(20).optional(),
  bankAccountId: z.string().trim().max(64).optional(),
})

export const manualProofSchema = z.object({
  senderName: z.string().trim().min(2).max(80),
  note: z.string().trim().max(240).optional(),
})

export const manualReviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(400).optional(),
})

export const communitySubmitSchema = z.object({
  path: z.enum(['open_source', 'academic', 'ecosystem']),
  repositoryUrl: z.string().trim().url().max(200).optional(),
  institutionEmail: emailSchema.optional(),
  statement: z.string().trim().min(30, 'Describe the project in at least 30 characters').max(1200),
})

export const customQuoteSchema = z.object({
  vcpu: z.number().int().min(1).max(64),
  ramGb: z.number().int().min(1).max(256),
  diskGb: z.number().int().min(10).max(4000),
  bandwidthGb: z.number().int().min(50).max(20000),
  databaseGb: z.number().int().min(0).max(2000),
})

/* -------------------------------------------------------------------------- */
/* Operations contracts                                                       */
/* -------------------------------------------------------------------------- */

export const taskCreateSchema = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().max(4000).optional(),
  status: z.enum(['backlog', 'in_progress', 'review', 'done']).default('backlog'),
  priority: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  assigneeId: z.string().trim().max(64).optional(),
  dueAt: z.string().trim().max(40).optional(),
  sourceType: z.enum(['manual', 'incident', 'ticket', 'timeline', 'alert']).default('manual'),
  sourceId: z.string().trim().max(64).optional(),
})

export const taskUpdateSchema = taskCreateSchema.partial().extend({
  status: z.enum(['backlog', 'in_progress', 'review', 'done']).optional(),
})

export const kpiRecordSchema = z.object({
  definitionCode: z.string().trim().min(2).max(60),
  period: z.string().trim().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM'),
  value: z.number().finite(),
})

export const kpiDefinitionSchema = z.object({
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(120),
  unit: z.enum(['percent', 'ms', 'idr', 'count', 'ratio']),
  target: z.number().finite(),
  division: z.enum(['infrastructure', 'business', 'support', 'engineering']),
})

export const timelineSchema = z.object({
  title: z.string().trim().min(3).max(140),
  kind: z.enum(['roadmap', 'maintenance', 'incident', 'release']),
  visibility: z.enum(['internal', 'public']).default('internal'),
  startsAt: z.string().trim().min(4).max(40),
  endsAt: z.string().trim().max(40).optional(),
  description: z.string().trim().max(4000).optional(),
})

export const incidentSchema = z.object({
  title: z.string().trim().min(3).max(140),
  severity: z.enum(['minor', 'major', 'critical']),
  summary: z.string().trim().max(2000).optional(),
})

export const incidentUpdateSchema = z.object({
  status: z.enum(['investigating', 'identified', 'monitoring', 'resolved']),
  message: z.string().trim().min(3).max(1000),
})

export const shiftCheckInSchema = z.object({
  scheduleId: z.string().trim().min(4).max(64),
  note: z.string().trim().max(500).optional(),
})

export const shiftHandoverSchema = z.object({
  scheduleId: z.string().trim().min(4).max(64),
  body: z.string().trim().min(10).max(2000),
})

export const shiftSwapSchema = z.object({
  scheduleId: z.string().trim().min(4).max(64),
  toUserId: z.string().trim().min(4).max(64),
  reason: z.string().trim().min(10).max(500),
})

export const platformSettingsSchema = z.object({
  mainDomain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, 'Invalid main domain'),
  panelDomain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, 'Invalid panel domain'),
  apiDomain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, 'Invalid API domain'),
  fallbackDomain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, 'Invalid fallback domain'),
  projectDomain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/, 'Invalid project domain'),
  serverIp: z
    .string()
    .trim()
    .max(45)
    .refine((value) => value === '' || /^[0-9a-fA-F:.]+$/.test(value), 'Invalid server IP'),
  region: z.string().trim().min(3).max(40),
  acmeEmail: z.string().trim().email().max(254),
})

export const shiftSwapReviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
})

/* -------------------------------------------------------------------------- */
/* API envelope types                                                         */
/* -------------------------------------------------------------------------- */

export interface SessionUser {
  id: string
  email: string
  name: string
  roles: Role[]
  permissions: string[]
  internal: boolean
  organizationId: string | null
  organizationName: string | null
  totpEnabled: boolean
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown }
}
