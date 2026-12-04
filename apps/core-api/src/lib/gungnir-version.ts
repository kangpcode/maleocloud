import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Gungnir version MaleoCloud targets (kangpcode/gungnir). */
export const GUNGNIR_VERSION = '0.3.0'

export interface GungnirVersion {
  binary: string | null
  expected: string
  upToDate: boolean
}

/**
 * Read the installed `gungnir version` and compare it with the version
 * MaleoCloud targets. Never throws — returns `binary: null` when the binary is
 * absent (e.g. a control-plane-only host).
 */
export async function gungnirVersion(): Promise<GungnirVersion> {
  try {
    const { stdout } = await execFileAsync('gungnir', ['version'], { timeout: 3000 })
    const match = stdout.match(/(\d+\.\d+\.\d+)/)
    const binary = match?.[1] ?? null
    return { binary, expected: GUNGNIR_VERSION, upToDate: binary === GUNGNIR_VERSION }
  } catch {
    return { binary: null, expected: GUNGNIR_VERSION, upToDate: false }
  }
}