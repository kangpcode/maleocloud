/**
 * Demo data for a local MaleoCloud install.
 *
 * Everything written here is real state: users are created through the auth
 * service (Argon2id hashes), deployment files are stored in the artifact store
 * and served by the preview route, and invoices/tasks/shifts live in the same
 * tables the panel reads. Nothing is mocked at request time.
 *
 * Usage: npm run seed:demo   (skips if demo@maleocloud.id already exists)
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { all, migrate, nowIso, one, run } from '../src/db/index.ts'
import { seedReference } from '../src/db/seed.ts'
import { createUserAsync, ensureBootstrapUser, findUserByEmail } from '../src/auth/service.ts'
import { storeTree, writeBuildLog } from '../src/lib/artifacts.ts'
import { newId, invoiceNumber } from '../src/lib/ids.ts'
import { logger } from '../src/logger.ts'

const PASSWORD = 'MaleoCloud-Dev-2026'
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')
const iso = (offsetMs = 0): string => new Date(Date.now() + offsetMs).toISOString()
const day = (offsetDays: number): string => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)

function artifact(files: { path: string; content: string }[]) {
  return storeTree(files.map((file) => ({ ...file, sha256: sha256(file.content) })))
}

function deploy(input: {
  projectId: string
  framework: string
  files: { path: string; content: string }[]
  by: string
  commit: string
  message: string
  environment?: 'production' | 'preview'
}): { id: string; treeHash: string; sizeBytes: number; fileCount: number } {
  const tree = artifact(input.files)
  const id = newId('dpl')
  const createdAt = nowIso()
  run(
    `INSERT INTO hosting_deployments
       (id, project_id, environment, status, framework, commit_ref, commit_message, artifact_hash,
        artifact_path, file_count, size_bytes, created_by, created_at, finished_at)
     VALUES (?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.projectId,
    input.environment ?? 'production',
    input.framework,
    input.commit,
    input.message,
    tree.treeHash,
    join('.maleo/artifacts/trees', tree.treeHash),
    tree.fileCount,
    tree.sizeBytes,
    input.by,
    createdAt,
    createdAt,
  )
  writeBuildLog(id, `artifact tree ${tree.treeHash} · ${tree.fileCount} files · ${tree.sizeBytes} bytes`)
  writeBuildLog(id, `framework ${input.framework} · health probe passed · route cutover complete`)
  return { id, treeHash: tree.treeHash, sizeBytes: tree.sizeBytes, fileCount: tree.fileCount }
}

function project(input: { orgId: string; name: string; slug: string; framework: string; repository: string; by: string }): string {
  const id = newId('prj')
  const now = nowIso()
  run(
    `INSERT INTO hosting_projects (id, org_id, name, slug, framework, repository, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    id,
    input.orgId,
    input.name,
    input.slug,
    input.framework,
    input.repository,
    input.by,
    now,
    now,
  )
  return id
}

/**
 * Detach a freshly-created user from the personal workspace `createUserAsync`
 * gives them and attach them to an existing organization with a specific role.
 * This is how the demo builds a realistic multi-tenant team (developer and
 * billing viewer under the Nusantara Labs org).
 */
function moveToOrg(userId: string, orgId: string, role: 'developer' | 'billing_viewer'): void {
  const personal = one<{ id: string }>('SELECT id FROM identity_orgs WHERE owner_id = ? LIMIT 1', userId)
  run('DELETE FROM identity_org_members WHERE user_id = ?', userId)
  if (personal) {
    run('DELETE FROM billing_subscriptions WHERE org_id = ?', personal.id)
    run('DELETE FROM identity_orgs WHERE id = ?', personal.id)
  }
  run(
    'INSERT INTO identity_org_members (org_id, user_id, role_code, created_at) VALUES (?, ?, ?, ?)',
    orgId,
    userId,
    role,
    nowIso(),
  )
}

function page(input: { title: string; framework: 'rufast' | 'papastro' | 'static'; body: string; host: string }): string {
  const frameworkMeta =
    input.framework === 'rufast'
      ? '<meta name="framework" content="RuFast"><script>window.__RUFAST__={mode:"ssr"}</script>'
      : input.framework === 'papastro'
        ? '<meta name="generator" content="Papastro">'
        : ''
  return `<!doctype html>
<html lang="id" data-${input.framework === 'papastro' ? 'papastro-app' : 'app'}="1">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${input.title}</title>
<meta name="generator" content="MaleoCloud">
<meta name="hosting-platform" content="MaleoCloud">
${frameworkMeta}
<style>
:root{--blue:#0B5ED7;--gold:#F59E0B;--ink:#0b1324}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:"Inter",system-ui,sans-serif;color:var(--ink);
background:radial-gradient(900px 480px at 18% -10%,rgba(11,94,215,.18),transparent 60%),radial-gradient(700px 400px at 90% 20%,rgba(250,204,21,.16),transparent 55%),#f8fafc}
.card{max-width:560px;margin:24px;padding:34px;border-radius:22px;background:rgba(255,255,255,.74);backdrop-filter:blur(18px) saturate(160%);
border:1px solid rgba(255,255,255,.85);box-shadow:0 24px 60px rgba(15,41,92,.14)}
.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(11,94,215,.1);color:#094BB0;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
h1{font-size:1.7rem;letter-spacing:-.035em;margin:14px 0 10px}
p{color:#41506b;line-height:1.65;font-size:14px;margin:0 0 10px}
code{font-family:"JetBrains Mono",monospace;font-size:12px;background:rgba(11,94,215,.08);padding:2px 6px;border-radius:5px}
.host{margin-top:16px;font-family:"JetBrains Mono",monospace;font-size:11px;color:#6b7b96}
</style>
</head>
<body>
<main class="card">
<span class="badge">${input.framework}</span>
<h1>${input.title}</h1>
${input.body}
<div class="host">${input.host} · Served by Gungnir · X-Powered-By: MaleoCloud</div>
</main>
</body>
</html>`
}

async function main(): Promise<void> {
  // Zero-mock policy: the demo seed is a local development tool only. Refuse to
  // run against production unless explicitly overridden with MALEO_ALLOW_DEMO_SEED=1.
  if ((process.env.NODE_ENV ?? 'development') === 'production' && process.env.MALEO_ALLOW_DEMO_SEED !== '1') {
    console.error(
      'seed-demo refuses to run with NODE_ENV=production (zero mock/sample data policy).\n' +
        'Set MALEO_ALLOW_DEMO_SEED=1 to override for a throwaway staging box.',
    )
    process.exit(1)
  }
  migrate()
  seedReference()
  ensureBootstrapUser()

  if (findUserByEmail('demo@maleocloud.id')) {
    logger.info('demo seed skipped — demo@maleocloud.id already exists')
    return
  }

  const staff = {
    noc: await createUserAsync({ email: 'noc@maleocloud.id', password: PASSWORD, name: 'Bagas Aryasatya', organization: 'MaleoCloud NOC', staffRole: 'noc_sre' }),
    support: await createUserAsync({ email: 'support@maleocloud.id', password: PASSWORD, name: 'Rani Kusuma', organization: 'MaleoCloud Support', staffRole: 'support_billing' }),
    ops: await createUserAsync({ email: 'ops@maleocloud.id', password: PASSWORD, name: 'Yudha Pranata', organization: 'MaleoCloud Operations', staffRole: 'ops_manager' }),
  }

  const demo = await createUserAsync({ email: 'demo@maleocloud.id', password: PASSWORD, name: 'Nadia Prameswari', organization: 'Nusantara Labs' })
  const demoOrg = one<{ id: string }>('SELECT id FROM identity_orgs WHERE owner_id = ? LIMIT 1', demo.id)!
  run("UPDATE identity_orgs SET plan_code = 'pro' WHERE id = ?", demoOrg.id)
  run(
    "UPDATE billing_subscriptions SET plan_code = 'pro', status = 'active', period_start = ?, period_end = ?, updated_at = ? WHERE org_id = ?",
    iso(),
    iso(30 * 86_400_000),
    nowIso(),
    demoOrg.id,
  )

  /* ------------------------------------------- team + individual accounts */

  // Team Developer — deploys via CLI/IDE, no billing or org-deletion rights.
  const developer = await createUserAsync({
    email: 'dev@maleocloud.id',
    password: PASSWORD,
    name: 'Fajar Ramadhan',
    organization: 'Nusantara Labs',
  })
  moveToOrg(developer.id, demoOrg.id, 'developer')

  // Billing & Finance Viewer — invoices and proofs only.
  const billingViewer = await createUserAsync({
    email: 'billing@maleocloud.id',
    password: PASSWORD,
    name: 'Sinta Halim',
    organization: 'Nusantara Labs',
  })
  moveToOrg(billingViewer.id, demoOrg.id, 'billing_viewer')

  // Individual User — solo Hobby account with its own workspace.
  const solo = await createUserAsync({
    email: 'solo@maleocloud.id',
    password: PASSWORD,
    name: 'Dimas Saputra',
    organization: 'Dimas Playground',
  })
  run("UPDATE identity_org_members SET role_code = 'individual' WHERE user_id = ?", solo.id)
  run("UPDATE identity_orgs SET plan_code = 'hobby' WHERE owner_id = ?", solo.id)

  /* ------------------------------------------------------------- projects */

  const commerce = project({
    orgId: demoOrg.id,
    name: 'RuFast Commerce API',
    slug: 'rufast-commerce',
    framework: 'rufast',
    repository: 'kangpcode/rufast',
    by: demo.id,
  })
  const portal = project({
    orgId: demoOrg.id,
    name: 'Papastro Academic Portal',
    slug: 'papastro-portal',
    framework: 'papastro',
    repository: 'kangpcode/papastro',
    by: demo.id,
  })
  const landing = project({
    orgId: demoOrg.id,
    name: 'Nusantara Landing',
    slug: 'nusantara-landing',
    framework: 'static',
    repository: 'kangpcode/maleocloud',
    by: demo.id,
  })

  const commerceHost = 'commerce-nusantara.maleo.app'
  const portalHost = 'portal-nusantara.maleo.app'
  const landingHost = 'nusantara.maleo.app'

  const commerceDeploy = deploy({
    projectId: commerce,
    framework: 'rufast',
    by: demo.id,
    commit: 'a91f3c2',
    message: 'Add checkout webhook handler',
    files: [
      {
        path: 'index.html',
        content: page({
          title: 'RuFast Commerce API',
          framework: 'rufast',
          host: commerceHost,
          body: '<p>Rust checkout service on the RuFast framework, built with a persistent cargo cache and served through a Gungnir upstream with keep-alive tuning.</p><p><code>GET /v1/healthz</code> · <code>POST /v1/orders</code></p>',
        }),
      },
      { path: 'robots.txt', content: 'User-agent: *\nDisallow: /\n' },
    ],
  })

  const portalDeploy = deploy({
    projectId: portal,
    framework: 'papastro',
    by: demo.id,
    commit: '5d70e11',
    message: 'Publish academic portal theme',
    files: [
      {
        path: 'index.html',
        content: page({
          title: 'Papastro Academic Portal',
          framework: 'papastro',
          host: portalHost,
          body: '<p>PHP 8.3 with the production OPcache profile, clean Gungnir routing and a wildcard tenant subdomain.</p><p><code>php artisan migrate --force</code> ran as a pre-deploy hook.</p>',
        }),
      },
    ],
  })

  const landingDeploy = deploy({
    projectId: landing,
    framework: 'static',
    by: demo.id,
    commit: 'c04b9aa',
    message: 'Ship landing page',
    files: [
      {
        path: 'index.html',
        content: page({
          title: 'Nusantara Labs',
          framework: 'static',
          host: landingHost,
          body: '<p>Static Astro build published from the CLI with a content-addressed artifact and atomic cutover.</p>',
        }),
      },
    ],
  })

  for (const [projectId, deployment, host] of [
    [commerce, commerceDeploy, commerceHost],
    [portal, portalDeploy, portalHost],
    [landing, landingDeploy, landingHost],
  ] as const) {
    run('UPDATE hosting_projects SET active_deployment_id = ?, updated_at = ? WHERE id = ?', deployment.id, nowIso(), projectId)
    run(
      'INSERT INTO hosting_routes (id, project_id, hostname, path_prefix, deployment_id, tls, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
      newId('rte'),
      projectId,
      host,
      '/',
      deployment.id,
      nowIso(),
      nowIso(),
    )
  }

  run(
    "INSERT INTO hosting_databases (id, project_id, engine, name, status, size_bytes, created_at) VALUES (?, ?, 'postgresql', ?, 'ready', ?, ?)",
    newId('db'),
    commerce,
    'commerce_production',
    8_388_608,
    nowIso(),
  )
  const zone = newId('dns')
  run('INSERT INTO hosting_dns_zones (id, project_id, domain, created_at) VALUES (?, ?, ?, ?)', zone, portal, 'nusantara.ac.id', nowIso())
  run(
    "INSERT INTO hosting_dns_records (id, zone_id, type, name, value, ttl, created_at) VALUES (?, ?, 'A', '@', '103.28.14.7', 3600, ?)",
    newId('rec'),
    zone,
    nowIso(),
  )
  run(
    "INSERT INTO hosting_cron_jobs (id, project_id, name, schedule, command, status, created_at) VALUES (?, ?, 'Nightly invoice sync', '0 2 * * *', 'php artisan invoices:sync', 'active', ?)",
    newId('crn'),
    portal,
    nowIso(),
  )

  /* -------------------------------------------------------------- billing */

  const paidInvoice = newId('inv')
  run(
    `INSERT INTO billing_invoices
       (id, number, org_id, user_id, plan_code, amount_idr, unique_code, status, provider, payment_method,
        expires_at, paid_at, created_at)
     VALUES (?, ?, ?, ?, 'pro', 79000, 0, 'paid', 'manual', 'BCA Virtual Account', ?, ?, ?)`,
    paidInvoice,
    invoiceNumber(1041),
    demoOrg.id,
    demo.id,
    iso(-10 * 86_400_000),
    iso(-11 * 86_400_000),
    iso(-12 * 86_400_000),
  )

  const pendingInvoice = newId('inv')
  const uniqueCode = 247
  run(
    `INSERT INTO billing_invoices
       (id, number, org_id, user_id, plan_code, amount_idr, unique_code, status, provider, payment_method,
        bank_account_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, 'plus', 249000, ?, 'pending', 'manual', 'Bank transfer', (SELECT id FROM billing_bank_accounts LIMIT 1), ?, ?)`,
    pendingInvoice,
    invoiceNumber(1042),
    demoOrg.id,
    demo.id,
    uniqueCode,
    iso(86_400_000),
    iso(-3_600_000),
  )

  const proofRoot = resolve(process.cwd(), '.maleo/proofs')
  mkdirSync(proofRoot, { recursive: true })
  const proofFile = join(proofRoot, `demo-${pendingInvoice}.png`)
  writeFileSync(
    proofFile,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  run(
    `INSERT INTO billing_manual_proofs
       (id, invoice_id, file_path, file_name, mime, size_bytes, sender_name, note, status, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, 'image/png', 68, ?, ?, 'pending', ?, ?)`,
    newId('prf'),
    pendingInvoice,
    proofFile,
    `demo-${pendingInvoice}.png`,
    'Nadia Prameswari',
    'Transfer dari BCA a.n. Nadia Prameswari',
    demo.id,
    iso(-1_800_000),
  )

  run(
    `INSERT INTO billing_community_verifications
       (id, user_id, org_id, path, repository_url, statement, auto_check, auto_check_detail, status, created_at)
     VALUES (?, ?, ?, 'ecosystem', ?, ?, 'passed', ?, 'pending', ?)`,
    newId('cmv'),
    demo.id,
    demoOrg.id,
    'https://github.com/nusantara-labs/papastro-portal',
    'Portal akademik untuk komunitas mahasiswa, dibangun dengan Papastro dan dipublikasikan terbuka.',
    'Framework Papastro terdeteksi pada build; header X-Powered-By: MaleoCloud aktif; repositori publik ditemukan.',
    iso(-2 * 86_400_000),
  )

  /* ------------------------------------------------------------ operations */

  const tasks: [string, string, 'backlog' | 'in_progress' | 'review' | 'done', 'low' | 'medium' | 'high' | 'critical', string, number][] = [
    ['Verify transfer proof for Nusantara Labs', 'Manual payment approval with matching unique code 247.', 'in_progress', 'high', staff.support.id, 0],
    ['Rotate Gungnir edge certificate for id-bdg-1', 'ACME renewal completes automatically; confirm the chain after reload.', 'review', 'medium', staff.noc.id, 2],
    ['Publish community verification SOP v2', 'Update the review checklist for the academic path and re-verification window.', 'backlog', 'low', staff.ops.id, 5],
    ['Investigate p95 latency on RuFast upstream', 'Commerce project reported 340 ms p95 for /v1/orders during the nightly batch.', 'in_progress', 'critical', staff.noc.id, 1],
    ['Draft Q1 roadmap timeline', 'Collect engineering milestones and publish the internal roadmap.', 'done', 'medium', staff.ops.id, -3],
    ['Reply to SLA ticket #2281', 'Customer asked about wildcard SSL on the Plus plan.', 'done', 'high', staff.support.id, -1],
  ]
  for (const [title, description, status, priority, assignee, dueOffset] of tasks) {
    run(
      `INSERT INTO ops_tasks (id, title, description, status, priority, assignee_id, due_at, source_type, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
      newId('tsk'),
      title,
      description,
      status,
      priority,
      assignee,
      day(dueOffset + 2),
      staff.ops.id,
      iso(-6 * 86_400_000),
      iso(),
    )
  }

  const roadmap = newId('tml')
  run(
    `INSERT INTO ops_timelines (id, title, kind, status, visibility, starts_at, ends_at, description, created_by, created_at)
     VALUES (?, 'Gungnir 1.0 edge rollout', 'roadmap', 'in_progress', 'internal', ?, ?, 'Roll HTTP/3 and the new upstream pool across both regions.', ?, ?)`,
    roadmap,
    day(3),
    day(45),
    staff.ops.id,
    iso(-9 * 86_400_000),
  )
  run(
    'INSERT INTO ops_timeline_events (id, timeline_id, at, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    newId('tle'),
    roadmap,
    iso(-2 * 86_400_000),
    'Staging pool validated',
    'HTTP/3 fallback confirmed for 4 client families.',
    nowIso(),
  )

  const maintenance = newId('tml')
  run(
    `INSERT INTO ops_timelines (id, title, kind, status, visibility, starts_at, ends_at, description, created_by, created_at)
     VALUES (?, 'Managed PostgreSQL minor upgrade', 'maintenance', 'planned', 'public', ?, ?, 'Rolling minor upgrade, no expected downtime.', ?, ?)`,
    maintenance,
    iso(3 * 86_400_000),
    iso(3 * 86_400_000 + 5_400_000),
    staff.noc.id,
    nowIso(),
  )

  const incident = newId('inc')
  run(
    `INSERT INTO ops_incidents (id, title, severity, status, summary, started_at, resolved_at, created_by)
     VALUES (?, 'Elevated 5xx on id-bdg-1 upstream pool', 'major', 'resolved', 'A stale keep-alive pool caused intermittent 502s for 11 minutes.', ?, ?, ?)`,
    incident,
    iso(-6 * 86_400_000),
    iso(-6 * 86_400_000 + 660_000),
    staff.noc.id,
  )

  const templates = all<{ id: string; kind: string }>('SELECT id, kind FROM ops_shift_templates')
  const byKind = new Map(templates.map((template) => [template.kind, template.id]))
  const shiftPlan: [string, string, number][] = [
    [byKind.get('morning') ?? templates[0]!.id, staff.noc.id, 0],
    [byKind.get('afternoon') ?? templates[0]!.id, staff.support.id, 0],
    [byKind.get('night') ?? templates[0]!.id, staff.noc.id, 1],
    [byKind.get('oncall') ?? templates[0]!.id, staff.ops.id, 0],
  ]
  for (const [templateId, userId, offset] of shiftPlan) {
    run(
      "INSERT INTO ops_shift_schedules (id, template_id, user_id, date, status) VALUES (?, ?, ?, ?, 'scheduled')",
      newId('shf'),
      templateId,
      userId,
      day(offset),
    )
  }

  const definitions = all<{ code: string; target: number; unit: string }>('SELECT code, target, unit FROM ops_kpi_definitions')
  for (const definition of definitions.slice(0, 6)) {
    for (const monthsAgo of [2, 1, 0]) {
      const date = new Date()
      date.setUTCMonth(date.getUTCMonth() - monthsAgo)
      const period = date.toISOString().slice(0, 7)
      const drift = monthsAgo === 0 ? 0.97 : monthsAgo === 1 ? 0.93 : 0.88
      const value = definition.unit === 'idr' ? definition.target * drift : Number((definition.target * drift).toFixed(2))
      run(
        'INSERT OR IGNORE INTO ops_kpi_records (id, definition_code, period, value, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        newId('kpr'),
        definition.code,
        period,
        value,
        staff.ops.id,
        nowIso(),
      )
    }
  }

  logger.info('demo seed complete', {
    users: [
      'founder@maleocloud.id',
      'demo@maleocloud.id',
      'dev@maleocloud.id',
      'billing@maleocloud.id',
      'solo@maleocloud.id',
      'noc@maleocloud.id',
      'support@maleocloud.id',
      'ops@maleocloud.id',
    ],
    projects: 3,
    deployments: 3,
    tasks: tasks.length,
    previews: [commerceDeploy.id, portalDeploy.id, landingDeploy.id],
  })
  console.log('\nDemo credentials (password for all): ' + PASSWORD)
  console.log('  founder@maleocloud.id   superadmin')
  console.log('  demo@maleocloud.id      org owner — Nusantara Labs (Pro)')
  console.log('  dev@maleocloud.id       developer — Nusantara Labs team')
  console.log('  billing@maleocloud.id   billing viewer — Nusantara Labs team')
  console.log('  solo@maleocloud.id      individual — Hobby workspace')
  console.log('  noc@maleocloud.id       NOC / SRE')
  console.log('  support@maleocloud.id   Support & Billing')
  console.log('  ops@maleocloud.id       Ops Manager')
  console.log('\nPreview deployments:')
  for (const [name, deployment] of [
    ['RuFast Commerce API', commerceDeploy],
    ['Papastro Academic Portal', portalDeploy],
    ['Nusantara Landing', landingDeploy],
  ] as const) {
    console.log(`  ${name}: /preview/${deployment.id}/`)
  }
  console.log('')
}

main().catch((error) => {
  logger.error('demo seed failed', { message: error instanceof Error ? error.message : String(error) })
  process.exitCode = 1
})
