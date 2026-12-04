import { upstreamPort } from './gungnirfile.ts'

/** Build a shell command that installs dependencies then serves the app. */
export function serveCommand(framework: string, documentRoot: string | null, port: number): string {
  const root = documentRoot && documentRoot !== '.' ? documentRoot : 'public'
  switch (framework) {
    case 'papastro':
    case 'php':
      return `composer install --no-dev --optimize-autoloader 2>/dev/null; php -S 0.0.0.0:${port} -t ${root}`
    case 'node':
    case 'bun':
    case 'deno':
    case 'nextjs':
    case 'nuxt':
    case 'sveltekit':
    case 'astro':
    case 'vue':
    case 'react':
      return `if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile 2>/dev/null || pnpm install; pnpm start; else npm install --omit=dev 2>/dev/null; npm start; fi`
    case 'python':
      return `pip install -r requirements.txt 2>/dev/null; python -m uvicorn main:app --host 0.0.0.0 --port ${port}`
    case 'go':
      return `go build -o app . 2>/dev/null; ./app`
    case 'rust':
    case 'rufast':
      return `cargo build --release 2>/dev/null; ./target/release/app`
    default:
      return `if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile 2>/dev/null || pnpm install; pnpm start; else npm install --omit=dev 2>/dev/null; npm start; fi`
  }
}

/** Probe an upstream deployment's health endpoint on its allocated port. */
export async function probeUpstream(deploymentId: string): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  const started = Date.now()
  try {
    const response = await fetch(`http://127.0.0.1:${upstreamPort(deploymentId)}/healthz`, {
      headers: { 'user-agent': 'maleod-health-probe/1.0' },
      signal: AbortSignal.timeout(6000),
    })
    await response.arrayBuffer()
    return { ok: response.status < 500, status: response.status, latencyMs: Date.now() - started }
  } catch {
    return { ok: false, status: 0, latencyMs: Date.now() - started }
  }
}