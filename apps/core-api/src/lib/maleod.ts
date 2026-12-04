import { existsSync } from 'node:fs'
import { connect } from 'node:net'

const SOCKET = process.env.MALEO_SOCKET ?? '/run/maleocloud/maleod.sock'

export interface MaleodStatus {
  connected: boolean
  transport: string
  socket: string
  latencyMs?: number
  version?: string
  error?: string
}

/**
 * Probe the maleod host daemon over its Unix-domain JSON-RPC socket with a
 * `ping`. Resolves quickly when the socket is absent (the common case on a
 * control-plane-only host) and never throws.
 */
export async function maleodStatus(timeoutMs = 1500): Promise<MaleodStatus> {
  const base: MaleodStatus = { connected: false, transport: 'unix-jsonrpc', socket: SOCKET }
  if (!existsSync(SOCKET)) return { ...base, error: 'socket not present' }

  return new Promise<MaleodStatus>((resolve) => {
    const started = Date.now()
    let settled = false
    let buffer = ''
    const socket = connect(SOCKET)
    const finish = (status: MaleodStatus): void => {
      if (settled) return
      settled = true
      try {
        socket.destroy()
      } catch {
        /* ignore */
      }
      resolve(status)
    }

    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ id: '1', method: 'ping', params: {} })}\n`)
    })
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      try {
        const response = JSON.parse(buffer.slice(0, newline)) as { ok?: boolean; data?: { version?: string } }
        finish({
          ...base,
          connected: Boolean(response.ok),
          latencyMs: Date.now() - started,
          version: response.data?.version,
        })
      } catch {
        finish({ ...base, error: 'invalid response' })
      }
    })
    socket.on('error', (error) => finish({ ...base, error: (error as NodeJS.ErrnoException).code ?? 'connect error' }))
    setTimeout(() => finish({ ...base, error: 'timeout' }), timeoutMs)
  })
}

/**
 * Send a single JSON-RPC request to maleod and resolve with its `data`.
 * Throws when the daemon is unreachable, returns an error, or times out.
 */
export async function maleodCall<T = unknown>(method: string, params: unknown = {}, timeoutMs = 4000): Promise<T> {
  if (!existsSync(SOCKET)) throw new Error('maleod offline')
  const id = Math.random().toString(36).slice(2, 10)
  return new Promise<T>((resolve, reject) => {
    const socket = connect(SOCKET)
    let buffer = ''
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      try {
        socket.destroy()
      } catch {
        /* ignore */
      }
      fn()
    }
    socket.on('connect', () => socket.write(`${JSON.stringify({ id, method, params })}\n`))
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      try {
        const response = JSON.parse(buffer.slice(0, newline)) as { ok?: boolean; data?: T; error?: string }
        finish(() => (response.ok ? resolve(response.data as T) : reject(new Error(response.error ?? 'maleod error'))))
      } catch (error) {
        finish(() => reject(error instanceof Error ? error : new Error('invalid response')))
      }
    })
    socket.on('error', (error) => finish(() => reject(new Error((error as NodeJS.ErrnoException).code ?? 'connect error'))))
    setTimeout(() => finish(() => reject(new Error('timeout'))), timeoutMs)
  })
}