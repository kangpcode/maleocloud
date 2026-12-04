import type { AuthUser, Deployment, DeploymentFile, DeploymentResult, DeviceCode, Project } from './types.ts'

export class MaleoApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'MaleoApiError'
    this.status = status
    this.code = code
  }
}

interface DeviceTokenApproved {
  status: 'approved'
  token: string
  user: AuthUser
}

interface DeviceTokenPending {
  status: 'pending'
}

export type DeviceTokenResult = DeviceTokenApproved | DeviceTokenPending

export class MaleoApi {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string | null,
  ) {}

  get apiBase(): string {
    return this.baseUrl.replace(/\/+$/, '')
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    }
    if (this.token) headers.authorization = `Bearer ${this.token}`

    let response: Response
    try {
      response = await fetch(`${this.apiBase}${path}`, { ...init, headers })
    } catch (error) {
      throw new MaleoApiError(
        0,
        'network_error',
        `Cannot reach ${this.apiBase} — ${error instanceof Error ? error.message : String(error)}`,
      )
    }

    if (response.status === 204) return undefined as T

    const text = await response.text()
    let payload: unknown = undefined
    if (text) {
      try {
        payload = JSON.parse(text)
      } catch {
        if (!response.ok) throw new MaleoApiError(response.status, 'http_error', text.slice(0, 200))
        return text as unknown as T
      }
    }

    if (!response.ok) {
      const error = (payload as { error?: { code?: string; message?: string } } | undefined)?.error
      throw new MaleoApiError(
        response.status,
        error?.code ?? 'request_failed',
        error?.message ?? `Request failed with ${response.status}`,
      )
    }
    return payload as T
  }

  async me(): Promise<AuthUser> {
    const result = await this.request<{ user: AuthUser }>('/api/v1/auth/me')
    return result.user
  }

  async projects(): Promise<Project[]> {
    const result = await this.request<{ projects: Project[] }>('/api/v1/projects')
    return result.projects
  }

  async deployments(projectId: string): Promise<Deployment[]> {
    const result = await this.request<{ deployments: Deployment[] }>(`/api/v1/projects/${projectId}/deployments`)
    return result.deployments
  }

  async deploy(
    projectId: string,
    input: { environment: 'preview' | 'production'; message?: string; files: DeploymentFile[] },
  ): Promise<DeploymentResult> {
    return this.request<DeploymentResult>(`/api/v1/projects/${projectId}/deployments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  }

  async rollback(projectId: string, deploymentId: string): Promise<{ deployment: Deployment }> {
    return this.request<{ deployment: Deployment }>(`/api/v1/projects/${projectId}/rollback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deploymentId }),
    })
  }

  /* ---------------------------------------------------------------------- */
  /* Device flow (unauthenticated by design: token is the result)           */
  /* ---------------------------------------------------------------------- */

  async requestDeviceCode(client = 'vscode-extension'): Promise<DeviceCode> {
    return this.request<DeviceCode>('/api/v1/auth/device/code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client }),
    })
  }

  async pollDeviceToken(deviceCode: string): Promise<DeviceTokenResult> {
    return this.request<DeviceTokenResult>('/api/v1/auth/device/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode }),
    })
  }

  /* ---------------------------------------------------------------------- */
  /* Build log stream (SSE)                                                 */
  /* ---------------------------------------------------------------------- */

  async streamLogs(
    deploymentId: string,
    onLine: (line: string) => void,
    signal: AbortSignal,
  ): Promise<{ status: string | null }> {
    const headers: Record<string, string> = { accept: 'text/event-stream' }
    if (this.token) headers.authorization = `Bearer ${this.token}`

    const response = await fetch(`${this.apiBase}/api/v1/deployments/${deploymentId}/logs/stream`, {
      headers,
      signal,
    })
    if (!response.ok) {
      const text = await response.text()
      throw new MaleoApiError(response.status, 'log_stream_failed', text.slice(0, 200) || 'Could not open the log stream')
    }
    if (!response.body) {
      throw new MaleoApiError(response.status, 'log_stream_empty', 'The log stream returned no body')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let finalStatus: string | null = null

    const consume = (chunk: string): void => {
      buffer += chunk
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        boundary = buffer.indexOf('\n\n')

        let event = 'message'
        const dataLines: string[] = []
        for (const rawLine of block.split('\n')) {
          const line = rawLine.trimEnd()
          if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
        }
        if (!dataLines.length) continue

        const data = dataLines.join('\n')
        if (event === 'done') {
          try {
            finalStatus = (JSON.parse(data) as { status?: string }).status ?? null
          } catch {
            finalStatus = null
          }
          continue
        }
        try {
          const parsed = JSON.parse(data) as { line?: string }
          if (parsed.line) onLine(parsed.line)
        } catch {
          onLine(data)
        }
      }
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      consume(decoder.decode(value, { stream: true }))
    }
    consume(decoder.decode())
    return { status: finalStatus }
  }
}
