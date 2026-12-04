import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MALEO_API_PORT: z.coerce.number().int().min(1024).max(65535).default(8787),
  MALEO_PUBLIC_ORIGIN: z.string().url().default('http://localhost:3000'),
  MALEO_REGION: z.string().min(3).max(40).default('id-bdg-1'),
  MALEO_SECRET_KEY: z
    .string()
    .min(24, 'MALEO_SECRET_KEY must be at least 24 characters')
    .default('dev-only-change-me-0000000000000000000000000000'),
  MALEO_DB_PATH: z.string().min(1).default('.maleo/maleocloud.sqlite'),
  MALEO_DATABASE_URL: z.string().url().optional(),
  MALEO_ARTIFACT_ROOT: z.string().min(1).default('.maleo/artifacts'),
  MALEO_BOOTSTRAP_EMAIL: z.string().email().default('founder@maleocloud.id'),
  MALEO_BOOTSTRAP_PASSWORD: z.string().min(10).default('MaleoCloud#2026'),
  MALEO_BOOTSTRAP_NAME: z.string().min(2).default('Kangpcode'),
  MALEO_GIT_WEBHOOK_SECRET: z.string().optional(),
  MALEO_ACME_EMAIL: z.string().email().default('ops@maleocloud.id'),
  MALEO_GUNGNIR_PID: z.string().min(1).default('/run/maleocloud/gungnir.pid'),
  MALEO_GUNGNIR_CERT_DIR: z.string().min(1).default('/var/lib/gungnir/certs'),
  MALEO_SERVER_IP: z.string().trim().max(45).optional(),
  MALEO_CATALOG_URL: z.string().trim().url().default('https://api-phxserv.pcode.my.id'),
  MALEO_CATALOG_KEY: z.string().trim().optional(),
  MALEO_LICENSE_SECRET: z.string().trim().min(8).optional(),
  DUITKU_MERCHANT_CODE: z.string().optional(),
  DUITKU_API_KEY: z.string().optional(),
  DUITKU_SANDBOX: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  DUITKU_CALLBACK_URL: z.string().url().optional(),
  DUITKU_RETURN_URL: z.string().url().optional(),
})

const parsed = schema.safeParse(process.env)

if (!parsed.success) {
  const issues = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
  console.error(`[maleo] invalid environment configuration:\n${issues.join('\n')}`)
  process.exit(1)
}

export const env = parsed.data
export const isProduction = env.NODE_ENV === 'production'
export const duitkuEnabled = Boolean(env.DUITKU_MERCHANT_CODE && env.DUITKU_API_KEY)
