type Level = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_WEIGHT: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }

const threshold = LEVEL_WEIGHT[(process.env.MALEO_LOG_LEVEL as Level) ?? 'info'] ?? 20

function write(level: Level, message: string, fields?: Record<string, unknown>): void {
  if (LEVEL_WEIGHT[level] < threshold) return
  const record = {
    ts: new Date().toISOString(),
    level,
    service: 'core-api',
    message,
    ...fields,
  }
  const line = JSON.stringify(record)
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export const logger = {
  debug: (message: string, fields?: Record<string, unknown>) => write('debug', message, fields),
  info: (message: string, fields?: Record<string, unknown>) => write('info', message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write('warn', message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write('error', message, fields),
  child(base: Record<string, unknown>) {
    return {
      debug: (message: string, fields?: Record<string, unknown>) =>
        write('debug', message, { ...base, ...fields }),
      info: (message: string, fields?: Record<string, unknown>) =>
        write('info', message, { ...base, ...fields }),
      warn: (message: string, fields?: Record<string, unknown>) =>
        write('warn', message, { ...base, ...fields }),
      error: (message: string, fields?: Record<string, unknown>) =>
        write('error', message, { ...base, ...fields }),
    }
  },
}
