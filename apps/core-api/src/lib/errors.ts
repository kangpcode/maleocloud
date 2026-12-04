import type { ZodTypeAny, z } from 'zod'

export class AppError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'bad_request', message, details)

export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, 'unauthorized', message)

export const forbidden = (message = 'You do not have permission for this action') =>
  new AppError(403, 'forbidden', message)

export const notFound = (what = 'Resource') => new AppError(404, 'not_found', `${what} not found`)

export const conflict = (message: string, details?: unknown) =>
  new AppError(409, 'conflict', message, details)

export const unprocessable = (message: string, details?: unknown) =>
  new AppError(422, 'unprocessable', message, details)

export const tooManyRequests = (message = 'Too many requests, slow down') =>
  new AppError(429, 'rate_limited', message)

export const unavailable = (message: string, details?: unknown) =>
  new AppError(503, 'unavailable', message, details)

export function parse<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value)
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }))
    throw new AppError(422, 'validation_failed', details[0]?.message ?? 'Invalid payload', details)
  }
  return result.data
}
