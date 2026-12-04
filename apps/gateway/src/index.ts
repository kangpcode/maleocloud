/**
 * MaleoCloud local gateway.
 *
 * One origin (port 3000) in front of the three dev processes, mirroring the
 * production topology where Gungnir fronts the portal, panel and API. All
 * traffic stays on 127.0.0.1; only this listener is exposed.
 */
import http from 'node:http'
import net from 'node:net'

const PORT = Number(process.env.GATEWAY_PORT ?? 3000)
const HOST = process.env.GATEWAY_HOST ?? '0.0.0.0'
const API = { host: '127.0.0.1', port: Number(process.env.MALEO_API_PORT ?? 8787) }
const PANEL = { host: '127.0.0.1', port: 5173 }
const PORTAL = { host: '127.0.0.1', port: 4321 }

const API_PREFIXES = ['/api/', '/preview/', '/healthz']
const PANEL_PREFIX = '/app'

function targetFor(url: string): { host: string; port: number } {
  if (API_PREFIXES.some((prefix) => url === prefix.replace(/\/$/, '') || url.startsWith(prefix))) return API
  if (url === PANEL_PREFIX || url.startsWith(`${PANEL_PREFIX}/`)) return PANEL
  return PORTAL
}

function proxy(request: http.IncomingMessage, response: http.ServerResponse): void {
  const target = targetFor(request.url ?? '/')
  const upstream = http.request(
    {
      host: target.host,
      port: target.port,
      method: request.method,
      path: request.url,
      headers: { ...request.headers, host: request.headers.host },
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
      upstreamResponse.pipe(response)
    },
  )

  upstream.on('error', (error) => {
    if (response.headersSent) {
      response.end()
      return
    }
    response.writeHead(502, { 'content-type': 'text/html; charset=utf-8' })
    response.end(
      `<!doctype html><html><head><title>MaleoCloud gateway</title>
       <style>body{font-family:system-ui;background:#f8fafc;color:#0b1324;display:grid;place-items:center;height:100vh;margin:0}
       main{max-width:520px;padding:32px;border-radius:20px;background:#fff;box-shadow:0 20px 60px rgba(15,41,92,.12);border:1px solid rgba(11,94,215,.12)}
       code{background:#e8f0fe;padding:2px 6px;border-radius:6px;font-size:13px}</style></head>
       <body><main><h1 style="margin:0 0 8px;font-size:20px">Upstream not ready</h1>
       <p style="color:#40506b;line-height:1.6">The gateway could not reach <code>${target.host}:${target.port}</code> for <code>${request.url}</code>.
       ${error.message}.</p><p style="color:#6b7b96;font-size:13px">Start it with <code>npm run dev:api</code>, <code>npm run dev:panel</code> or <code>npm run dev:portal</code>.</p>
       </main></body></html>`,
    )
  })

  request.pipe(upstream)
}

const server = http.createServer((request, response) => {
  response.setHeader('x-maleo-gateway', 'local')
  proxy(request, response)
})

server.on('upgrade', (request, socket, head) => {
  const target = targetFor(request.url ?? '/')
  const upstream = net.connect(target.port, target.host, () => {
    const headerLines = Object.entries(request.headers)
      .filter(([key]) => key.toLowerCase() !== 'connection' && key.toLowerCase() !== 'upgrade')
      .map(([key, value]) => `${key}: ${value}`)
      .join('\r\n')
    upstream.write(
      `${request.method} ${request.url} HTTP/1.1\r\n${headerLines}\r\nconnection: Upgrade\r\nupgrade: ${
        request.headers.upgrade ?? 'websocket'
      }\r\n\r\n`,
    )
    if (head?.length) upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})

server.listen(PORT, HOST, () => {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'info',
      service: 'gateway',
      message: 'listening',
      url: `http://${HOST}:${PORT}`,
      routes: { api: API, panel: PANEL, portal: PORTAL },
    }),
  )
})

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
