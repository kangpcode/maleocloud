import type { Framework } from '@maleo/shared-types'

export interface DetectionInput {
  paths: string[]
  contents?: Record<string, string>
}

export interface DetectionResult {
  framework: Framework
  entry: string | null
  spa: boolean
  documentRoot: string
  buildCommand: string | null
  startCommand: string | null
  notes: string[]
}

const has = (paths: string[], ...candidates: string[]): boolean =>
  candidates.some((candidate) => paths.includes(candidate))

function packageJson(contents?: Record<string, string>): Record<string, unknown> | null {
  const raw = contents?.['package.json']
  if (!raw) return null
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
}

function deps(pkg: Record<string, unknown> | null): string[] {
  if (!pkg) return []
  const merged: Record<string, unknown> = {
    ...((pkg.dependencies as Record<string, unknown>) ?? {}),
    ...((pkg.devDependencies as Record<string, unknown>) ?? {}),
  }
  return Object.keys(merged)
}

/**
 * Deterministic detection over the uploaded artifact manifest. RuFast and
 * Papastro win over generic Rust/PHP detection because they are first-class.
 */
export function detectFramework(input: DetectionInput): DetectionResult {
  const { paths, contents } = input
  const pkg = packageJson(contents)
  const dependencies = deps(pkg)
  const notes: string[] = []

  const cargo = contents?.['Cargo.toml'] ?? ''
  if (has(paths, 'Cargo.toml') && /rufast/i.test(cargo)) {
    notes.push('RuFast marker found in Cargo.toml')
    return {
      framework: 'rufast',
      entry: /src\/main\.rs/.test(paths.join('\n')) ? 'src/main.rs' : null,
      spa: false,
      documentRoot: '/',
      buildCommand: 'cargo build --release',
      startCommand: './target/release/app',
      notes,
    }
  }

  const composer = contents?.['composer.json'] ?? ''
  if (has(paths, 'composer.json') && /papastro/i.test(composer)) {
    notes.push('Papastro marker found in composer.json')
    return {
      framework: 'papastro',
      entry: has(paths, 'public/index.php', 'index.php') ? 'public/index.php' : null,
      spa: false,
      documentRoot: has(paths, 'public/index.php') ? 'public' : '.',
      buildCommand: 'composer install --no-dev --optimize-autoloader',
      startCommand: null,
      notes,
    }
  }

  if (has(paths, 'Dockerfile', 'docker-compose.yml', 'compose.yaml')) {
    return {
      framework: 'docker',
      entry: 'Dockerfile',
      spa: false,
      documentRoot: '/',
      buildCommand: 'docker build',
      startCommand: null,
      notes: ['OCI image build'],
    }
  }

  if (has(paths, 'composer.json')) {
    return {
      framework: 'php',
      entry: has(paths, 'public/index.php', 'index.php') ? 'public/index.php' : null,
      spa: false,
      documentRoot: has(paths, 'public/index.php') ? 'public' : '.',
      buildCommand: 'composer install --no-dev',
      startCommand: null,
      notes,
    }
  }

  if (has(paths, 'deno.json', 'deno.jsonc')) {
    return {
      framework: 'deno',
      entry: has(paths, 'main.ts', 'src/main.ts') ? 'main.ts' : null,
      spa: false,
      documentRoot: '/',
      buildCommand: 'deno cache main.ts',
      startCommand: 'deno run -A main.ts',
      notes,
    }
  }

  if (has(paths, 'bun.lockb', 'bun.lock')) {
    notes.push('Bun lockfile detected')
  }

  if (dependencies.includes('astro') || has(paths, 'astro.config.mjs', 'astro.config.ts')) {
    return {
      framework: 'astro',
      entry: null,
      spa: false,
      documentRoot: 'dist',
      buildCommand: 'astro build',
      startCommand: null,
      notes,
    }
  }

  if (dependencies.includes('next')) {
    return {
      framework: 'nextjs',
      entry: null,
      spa: false,
      documentRoot: '.next',
      buildCommand: 'next build',
      startCommand: 'next start',
      notes,
    }
  }

  if (dependencies.includes('nuxt')) {
    return {
      framework: 'nuxt',
      entry: null,
      spa: false,
      documentRoot: '.output/public',
      buildCommand: 'nuxt build',
      startCommand: 'node .output/server/index.mjs',
      notes,
    }
  }

  if (dependencies.includes('@sveltejs/kit')) {
    return {
      framework: 'sveltekit',
      entry: null,
      spa: false,
      documentRoot: 'build',
      buildCommand: 'vite build',
      startCommand: 'node build',
      notes,
    }
  }

  if (dependencies.includes('vue')) {
    return {
      framework: 'vue',
      entry: 'src/main.ts',
      spa: true,
      documentRoot: 'dist',
      buildCommand: 'vite build',
      startCommand: null,
      notes,
    }
  }

  if (dependencies.includes('react')) {
    return {
      framework: 'react',
      entry: 'src/main.tsx',
      spa: true,
      documentRoot: 'dist',
      buildCommand: 'vite build',
      startCommand: null,
      notes,
    }
  }

  if (has(paths, 'package.json')) {
    const scripts = (pkg?.scripts as Record<string, string> | undefined) ?? {}
    return {
      framework: has(paths, 'bun.lockb', 'bun.lock') ? 'bun' : 'node',
      entry: (pkg?.main as string | undefined) ?? null,
      spa: false,
      documentRoot: 'public',
      buildCommand: scripts.build ?? null,
      startCommand: scripts.start ?? null,
      notes,
    }
  }

  if (has(paths, 'Cargo.toml')) {
    return {
      framework: 'rust',
      entry: 'src/main.rs',
      spa: false,
      documentRoot: '/',
      buildCommand: 'cargo build --release',
      startCommand: './target/release/app',
      notes,
    }
  }

  if (has(paths, 'requirements.txt', 'pyproject.toml', 'Pipfile')) {
    return {
      framework: 'python',
      entry: has(paths, 'main.py', 'app.py', 'manage.py') ? 'main.py' : null,
      spa: false,
      documentRoot: '/',
      buildCommand: 'pip install -r requirements.txt',
      startCommand: 'gunicorn app:app',
      notes,
    }
  }

  if (has(paths, 'go.mod')) {
    return {
      framework: 'go',
      entry: 'main.go',
      spa: false,
      documentRoot: '/',
      buildCommand: 'go build -o app .',
      startCommand: './app',
      notes,
    }
  }

  if (has(paths, 'pom.xml', 'build.gradle', 'build.gradle.kts')) {
    return {
      framework: 'java',
      entry: null,
      spa: false,
      documentRoot: '/',
      buildCommand: has(paths, 'pom.xml') ? 'mvn package' : './gradlew build',
      startCommand: 'java -jar build/libs/app.jar',
      notes,
    }
  }

  if (paths.some((path) => path.endsWith('.csproj') || path.endsWith('.sln'))) {
    return {
      framework: 'dotnet',
      entry: null,
      spa: false,
      documentRoot: '/',
      buildCommand: 'dotnet publish -c Release',
      startCommand: 'dotnet app.dll',
      notes,
    }
  }

  if (has(paths, 'Gemfile')) {
    return {
      framework: 'ruby',
      entry: 'config.ru',
      spa: false,
      documentRoot: 'public',
      buildCommand: 'bundle install',
      startCommand: 'bundle exec puma',
      notes,
    }
  }

  return {
    framework: 'static',
    entry: has(paths, 'index.html') ? 'index.html' : null,
    spa: true,
    documentRoot: '.',
    buildCommand: null,
    startCommand: null,
    notes,
  }
}

export function detectionSummary(result: DetectionResult): string {
  const lines = [
    `framework      ${result.framework}`,
    `document root  ${result.documentRoot}`,
    `spa fallback   ${result.spa ? 'enabled' : 'disabled'}`,
    result.buildCommand ? `build          ${result.buildCommand}` : null,
    result.startCommand ? `start          ${result.startCommand}` : null,
    ...result.notes.map((note) => `note           ${note}`),
  ]
  return lines.filter(Boolean).join('\n')
}
