export class ApiError extends Error {
  status: number
  code: string
  details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)maleo_csrf=([^;]+)/)
  return match?.[1] ? decodeURIComponent(match[1]) : ''
}

interface RequestOptions {
  method?: string
  body?: unknown
  signal?: AbortSignal
  headers?: Record<string, string>
}

async function handle<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    if (!response.ok) throw new ApiError(response.status, 'http_error', `Request failed with ${response.status}`)
    return (await response.text()) as unknown as T
  }
  const payload = (await response.json()) as Record<string, unknown>
  if (!response.ok) {
    const error = (payload.error ?? {}) as { code?: string; message?: string; details?: unknown }
    throw new ApiError(
      response.status,
      error.code ?? 'request_failed',
      error.message ?? `Request failed with ${response.status}`,
      error.details,
    )
  }
  return payload as T
}

export async function api<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers }
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const csrf = csrfToken()
  if (csrf) headers['x-maleo-csrf'] = csrf

  const response = await fetch(path, {
    method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: 'include',
    signal: options.signal,
  })
  return handle<T>(response)
}

export async function upload<T = unknown>(path: string, form: FormData): Promise<T> {
  const csrf = csrfToken()
  const response = await fetch(path, {
    method: 'POST',
    headers: csrf ? { 'x-maleo-csrf': csrf } : undefined,
    body: form,
    credentials: 'include',
  })
  return handle<T>(response)
}

export async function download(path: string, filename: string): Promise<void> {
  const response = await fetch(path, { credentials: 'include' })
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: { message?: string } }
    throw new ApiError(response.status, 'download_failed', payload.error?.message ?? 'Download failed')
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
