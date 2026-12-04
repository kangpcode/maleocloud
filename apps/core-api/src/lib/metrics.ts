import { readFileSync, statfsSync } from 'node:fs'
import { cpus, loadavg, totalmem, freemem, uptime } from 'node:os'
import { performance } from 'node:perf_hooks'

export interface HostSample {
  at: number
  cpuPercent: number
  memUsedMb: number
  memTotalMb: number
  load1: number
  load5: number
  nodeUptimeSec: number
  processRssMb: number
  diskUsedGb: number
  diskTotalGb: number
  netRxKbps: number
  netTxKbps: number
  requestsPerSec: number
  p95LatencyMs: number
}

interface CpuTimes {
  idle: number
  total: number
}

function readCpuTimes(): CpuTimes {
  try {
    const line = readFileSync('/proc/stat', 'utf8').split('\n')[0] ?? ''
    const parts = line.trim().split(/\s+/).slice(1).map(Number)
    const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = parts
    const idleAll = idle + iowait
    const total = user + nice + system + idleAll + irq + softirq + steal
    return { idle: idleAll, total }
  } catch {
    return { idle: 0, total: 0 }
  }
}

function readNetBytes(): { rx: number; tx: number } {
  try {
    const content = readFileSync('/proc/net/dev', 'utf8')
    let rx = 0
    let tx = 0
    for (const line of content.split('\n').slice(2)) {
      const [name, rest] = line.split(':')
      if (!name || !rest) continue
      const iface = name.trim()
      if (iface === 'lo') continue
      const fields = rest.trim().split(/\s+/).map(Number)
      rx += fields[0] ?? 0
      tx += fields[8] ?? 0
    }
    return { rx, tx }
  } catch {
    return { rx: 0, tx: 0 }
  }
}

function readDisk(): { usedGb: number; totalGb: number } {
  try {
    const stats = statfsSync(process.cwd())
    const total = stats.blocks * stats.bsize
    const free = stats.bavail * stats.bsize
    return {
      usedGb: Number(((total - free) / 1024 ** 3).toFixed(2)),
      totalGb: Number((total / 1024 ** 3).toFixed(2)),
    }
  } catch {
    return { usedGb: 0, totalGb: 0 }
  }
}

const HISTORY_LIMIT = 180
const history: HostSample[] = []
const listeners = new Set<(sample: HostSample) => void>()

let previousCpu = readCpuTimes()
let previousNet = readNetBytes()
let previousAt = performance.now()

/* Rolling HTTP counters, populated by the server hook. */
const latencyWindow: number[] = []
let requestsInWindow = 0
let windowStartedAt = performance.now()
let requestsPerSec = 0

export function recordHttpRequest(durationMs: number, statusCode: number): void {
  requestsInWindow += 1
  latencyWindow.push(durationMs)
  if (latencyWindow.length > 600) latencyWindow.shift()
  const elapsed = performance.now() - windowStartedAt
  if (elapsed >= 5000) {
    requestsPerSec = Number(((requestsInWindow / elapsed) * 1000).toFixed(2))
    requestsInWindow = 0
    windowStartedAt = performance.now()
  }
  if (statusCode >= 500) errorCount += 1
}

let errorCount = 0

export const totalErrors = (): number => errorCount

function p95(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))
  return Number(sorted[index]!.toFixed(1))
}

export function sampleHost(): HostSample {
  const now = performance.now()
  const cpu = readCpuTimes()
  const net = readNetBytes()
  const elapsedSec = Math.max(0.001, (now - previousAt) / 1000)

  const totalDelta = cpu.total - previousCpu.total
  const idleDelta = cpu.idle - previousCpu.idle
  const cpuPercent = totalDelta > 0 ? Number((((totalDelta - idleDelta) / totalDelta) * 100).toFixed(1)) : 0

  const rxDelta = Math.max(0, net.rx - previousNet.rx)
  const txDelta = Math.max(0, net.tx - previousNet.tx)
  const disk = readDisk()
  const memTotal = totalmem()

  const sample: HostSample = {
    at: Date.now(),
    cpuPercent: Math.min(100, Math.max(0, cpuPercent)),
    memUsedMb: Math.round((memTotal - freemem()) / 1024 ** 2),
    memTotalMb: Math.round(memTotal / 1024 ** 2),
    load1: Number(loadavg()[0]!.toFixed(2)),
    load5: Number(loadavg()[1]!.toFixed(2)),
    nodeUptimeSec: Math.round(uptime()),
    processRssMb: Math.round(process.memoryUsage().rss / 1024 ** 2),
    diskUsedGb: disk.usedGb,
    diskTotalGb: disk.totalGb,
    netRxKbps: Number(((rxDelta * 8) / 1000 / elapsedSec).toFixed(1)),
    netTxKbps: Number(((txDelta * 8) / 1000 / elapsedSec).toFixed(1)),
    requestsPerSec,
    p95LatencyMs: p95(latencyWindow),
  }

  previousCpu = cpu
  previousNet = net
  previousAt = now

  history.push(sample)
  if (history.length > HISTORY_LIMIT) history.shift()
  for (const listener of listeners) {
    try {
      listener(sample)
    } catch {
      /* a broken subscriber must not stop the sampler */
    }
  }
  return sample
}

export const hostHistory = (): HostSample[] => [...history]

export function subscribeHost(listener: (sample: HostSample) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let timer: NodeJS.Timeout | null = null

export function startMetrics(): void {
  if (timer) return
  sampleHost()
  timer = setInterval(sampleHost, 4000)
  timer.unref?.()
}

export function stopMetrics(): void {
  if (timer) clearInterval(timer)
  timer = null
}

export const cpuCount = (): number => cpus().length
