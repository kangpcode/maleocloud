import Fastify from 'fastify'

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer
  }
}
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { env, isProduction } from './env.ts'
import { logger } from './logger.ts'
import { migrate } from './db/index.ts'
import { seedReference } from './db/seed.ts'
import { ensureBootstrapUser, pruneSessions } from './auth/service.ts'
import { registerAuthRoutes } from './modules/auth.routes.ts'
import { registerProjectRoutes } from './modules/projects.routes.ts'
import { registerFileRoutes } from './modules/files.routes.ts'
import { registerDeploymentRoutes } from './modules/deployments.routes.ts'
import { registerEdgeRoutes } from './modules/edge.routes.ts'
import { registerBillingRoutes } from './modules/billing.routes.ts'
import { registerBillingEvents } from './modules/billing.events.ts'
import { registerCommunityRoutes } from './modules/community.routes.ts'
import { registerTeamRoutes } from './modules/team.routes.ts'
import { registerOpsRoutes } from './modules/ops.routes.ts'
import { registerSystemRoutes } from './modules/system.routes.ts'
import { registerPlatformRoutes } from './modules/platform.routes.ts'
import { registerMailRoutes } from './modules/mail.routes.ts'
import { AppError } from './lib/errors.ts'
import { recordHttpRequest, startMetrics, stopMetrics } from './lib/metrics.ts'
import { GUNGNIR_VERSION } from './lib/gungnir-version.ts'
import { drainOutbox } from './lib/events.ts'

const app = Fastify({
  logger: false,
  trustProxy: true,
  bodyLimit: 16 * 1024 * 1024,
  disableRequestLogging: true,
})

await app.register(cookie)
await app.register(multipart, {
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 6 },
})

/* -------------------------------------------------------------------------- */
/* Raw body capture (needed for HMAC verification of git webhooks)             */
/* -------------------------------------------------------------------------- */

app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
  request.rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '')
  if (!body || (Buffer.isBuffer(body) && body.length === 0)) {
    done(null, {})
    return
  }
  try {
    done(null, JSON.parse(request.rawBody.toString('utf8')))
  } catch {
    done(new AppError(400, 'invalid_json', 'Request body is not valid JSON'), undefined)
  }
})

/* -------------------------------------------------------------------------- */
/* Rate limiting (edge limits live in Gungnir; this is the origin backstop)    */
/* -------------------------------------------------------------------------- */

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()
const limiterSweep = setInterval(() => {
  const now = Date.now()
  for (const [key, bucket] of buckets) if (bucket.resetAt < now) buckets.delete(key)
}, 60_000)
limiterSweep.unref?.()

function rateLimit(key: string, max: number, windowMs: number): { allowed: boolean; retryAfter: number } {
  const now = Date.now()
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, retryAfter: 0 }
  }
  bucket.count += 1
  if (bucket.count > max) {
    return { allowed: false, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) }
  }
  return { allowed: true, retryAfter: 0 }
}

/* -------------------------------------------------------------------------- */
/* Edge hooks                                                                 */
/* -------------------------------------------------------------------------- */

const ALLOWED_ORIGINS = new Set(
  [env.MALEO_PUBLIC_ORIGIN, 'http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173', 'http://localhost:4321'].filter(
    Boolean,
  ),
)

app.addHook('onRequest', async (request, reply) => {
  const started = process.hrtime.bigint()
  ;(request as unknown as { startedAt: bigint }).startedAt = started

  const isAuth = request.url.startsWith('/api/v1/auth/')
  const limit = rateLimit(
    `${request.ip}:${isAuth ? 'auth' : 'api'}`,
    isAuth ? 30 : 600,
    isAuth ? 60_000 : 60_000,
  )
  if (!limit.allowed) {
    reply.header('retry-after', String(limit.retryAfter))
    throw new AppError(429, 'rate_limited', 'Too many requests, slow down')
  }

  const origin = request.headers.origin
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    reply.header('access-control-allow-origin', origin)
    reply.header('access-control-allow-credentials', 'true')
    reply.header('vary', 'origin')
  }
  if (request.method === 'OPTIONS') {
    reply
      .header('access-control-allow-methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS')
      .header('access-control-allow-headers', 'content-type,authorization,x-maleo-csrf,x-maleo-token')
      .status(204)
      .send()
    return
  }

  // MaleoCloud / Gungnir technology identity (see packages/wappalyzer-signatures).
  reply.header('x-powered-by', 'MaleoCloud')
  reply.header('x-served-by', 'Gungnir')
  reply.header('server', `Gungnir/${GUNGNIR_VERSION} (MaleoCloud)`)
  reply.header('x-maleocloud-region', env.MALEO_REGION)
  reply.header('x-maleocloud-deployment', process.env.MALEO_DEPLOYMENT_ID ?? 'local')
  reply.header('x-maleocloud-panel', `panel/${'0.2.0'}`)
})

app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('x-content-type-options', 'nosniff')
  reply.header('referrer-policy', 'strict-origin-when-cross-origin')
  reply.header('x-frame-options', 'SAMEORIGIN')
  reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()')
  reply.header('cross-origin-opener-policy', 'same-origin')
  if (isProduction) {
    reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains')
  }
  return payload
})

app.addHook('onResponse', async (request, reply) => {
  const started = (request as unknown as { startedAt?: bigint }).startedAt
  const durationMs = started ? Number(process.hrtime.bigint() - started) / 1_000_000 : 0
  recordHttpRequest(durationMs, reply.statusCode)
  if (reply.statusCode >= 500) {
    logger.error('request failed', {
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      durationMs: Math.round(durationMs),
    })
  }
})

app.setErrorHandler((error, request, reply) => {
  if (error instanceof AppError) {
    reply.status(error.status).send({
      error: { code: error.code, message: error.message, details: error.details ?? undefined },
    })
    return
  }
  const err = error as { message?: string; statusCode?: number; validation?: unknown; stack?: string }
  if (err.statusCode === 413) {
    reply.status(413).send({ error: { code: 'payload_too_large', message: 'Upload exceeds the configured limit' } })
    return
  }
  if (err.validation) {
    reply.status(400).send({ error: { code: 'invalid_request', message: err.message ?? 'Invalid request' } })
    return
  }
  logger.error('unhandled error', {
    method: request.method,
    url: request.url,
    message: err.message ?? String(error),
    stack: err.stack?.split('\n').slice(0, 4).join(' | '),
  })
  reply.status(500).send({ error: { code: 'internal_error', message: 'Something went wrong on our side' } })
})

app.setNotFoundHandler((request, reply) => {
  reply.status(404).send({
    error: { code: 'not_found', message: `No route for ${request.method} ${request.url}` },
  })
})

/* -------------------------------------------------------------------------- */
/* Bootstrap                                                                  */
/* -------------------------------------------------------------------------- */

// Any unhandled rejection must never take the process down: log and continue.
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled rejection', { reason: reason instanceof Error ? reason.message : String(reason) })
})
process.on('uncaughtException', (error) => {
  logger.error('uncaught exception', { message: error.message, stack: error.stack?.split('\n').slice(0, 4).join(' | ') })
  void shutdown('uncaughtException', 1)
})

try {
  migrate()
  seedReference()
  ensureBootstrapUser()
  registerBillingEvents()
} catch (error) {
  logger.error('bootstrap failed', { message: error instanceof Error ? error.message : String(error) })
  process.exit(1)
}

registerSystemRoutes(app)
registerAuthRoutes(app)
registerProjectRoutes(app)
registerFileRoutes(app)
registerDeploymentRoutes(app)
registerEdgeRoutes(app)
registerBillingRoutes(app)
registerCommunityRoutes(app)
registerTeamRoutes(app)
registerOpsRoutes(app)
registerPlatformRoutes(app)
registerMailRoutes(app)

startMetrics()
try {
  await drainOutbox()
} catch (error) {
  logger.error('outbox drain failed', { message: error instanceof Error ? error.message : String(error) })
}

const sessionSweep = setInterval(pruneSessions, 60 * 60_000)
sessionSweep.unref?.()

try {
  await app.listen({ port: env.MALEO_API_PORT, host: '0.0.0.0' })
} catch (error) {
  logger.error('failed to listen', {
    port: env.MALEO_API_PORT,
    message: error instanceof Error ? error.message : String(error),
  })
  process.exit(1)
}
logger.info('core-api listening', {
  port: env.MALEO_API_PORT,
  region: env.MALEO_REGION,
  origin: env.MALEO_PUBLIC_ORIGIN,
  environment: env.NODE_ENV,
})

async function shutdown(signal: string, code = 0): Promise<void> {
  logger.info('shutting down', { signal })
  clearInterval(limiterSweep)
  clearInterval(sessionSweep)
  stopMetrics()
  try {
    await app.close()
  } catch {
    /* ignore */
  }
  process.exit(code)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
