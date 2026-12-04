import { getSettings } from './settings.ts'
import { env } from '../env.ts'

export type ServerIpSource = 'settings' | 'detected' | 'env' | 'unknown'

export interface ServerIpInfo {
  ip: string
  source: ServerIpSource
}

const PROVIDERS = ['https://api.ipify.org?format=json', 'https://ifconfig.me/ip', 'https://icanhazip.com']

/**
 * Best-effort public IP detection. Tries a few well-known endpoints with a short
 * timeout and returns the first valid answer. Never throws — returns null when
 * the host has no outbound access (e.g. an air-gapped control plane).
 */
export async function detectPublicIp(): Promise<string | null> {
  for (const url of PROVIDERS) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(2500),
        headers: { accept: 'application/json, text/plain' },
      })
      if (!response.ok) continue
      const raw = (await response.text()).trim()
      let candidate = raw
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as { ip?: string }
        candidate = parsed.ip ?? ''
      }
      candidate = candidate.trim()
      if (/^[0-9a-fA-F:.]+$/.test(candidate) && candidate.length <= 45) return candidate
    } catch {
      /* try the next provider */
    }
  }
  return null
}

/**
 * Effective server IP for "point your domain here" guidance, in priority order:
 * Superadmin setting → auto-detected public IP → MALEO_SERVER_IP env → unknown.
 */
export async function effectiveServerIp(): Promise<ServerIpInfo> {
  const configured = getSettings().serverIp?.trim()
  if (configured) return { ip: configured, source: 'settings' }

  const detected = await detectPublicIp()
  if (detected) return { ip: detected, source: 'detected' }

  const fromEnv = env.MALEO_SERVER_IP?.trim()
  if (fromEnv) return { ip: fromEnv, source: 'env' }

  return { ip: '', source: 'unknown' }
}