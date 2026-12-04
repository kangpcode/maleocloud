# MaleoCloud — Demo Accounts (AKUN.md)

> Status: **local demo / development only.** Every account below is real state
> created by `npm run seed:demo` through the auth service (Argon2id/scrypt
> hashes, real orgs, subscriptions, memberships). Nothing is mocked at request
> time. **Do not use these credentials on a production host.**

## Master password

All demo accounts share one password:

```
MaleoCloud-Dev-2026
```

It comes from `MALEO_BOOTSTRAP_PASSWORD` in `.env` (see `.env.example`). If you
run the seed **without** `.env`, the bootstrap superadmin falls back to
`MaleoCloud#2026` and the other accounts keep `MaleoCloud-Dev-2026`.

## Accounts (8 roles / 8 users)

| Email | Name | Role | Scope | Organization | Plan | What it demonstrates |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `founder@maleocloud.id` | Kangpcode | **Superadmin / Principal** | Internal | MaleoCloud Internal | Enterprise | Full platform: nodes, global Gungnir, plans, Duitku + manual verification, Community approvals, all KPI, full audit log |
| `noc@maleocloud.id` | Bagas Aryasatya | **NOC / SRE Engineer** | Internal | MaleoCloud NOC | Hobby | Node health, Gungnir/container monitoring, incidents, on-call shift check-in, maintenance timeline, public status page |
| `support@maleocloud.id` | Rani Kusuma | **Support & Billing Officer** | Internal | MaleoCloud Support | Hobby | Manual-transfer verification queue, customer tickets, Community eligibility review, support tasks, personal shift & KPI |
| `ops@maleocloud.id` | Yudha Pranata | **Ops Manager / Team Lead** | Internal | MaleoCloud Operations | Hobby | Shift roster, KPI targets, internal timelines, task board distribution, shift-swap approvals |
| `demo@maleocloud.id` | Nadia Prameswari | **Organization Owner** | Customer | Nusantara Labs | Pro | Full org control: 3 projects, billing, team, domains, databases, Community application |
| `dev@maleocloud.id` | Fajar Ramadhan | **Team Developer** | Customer | Nusantara Labs | Pro | Deploy via CLI/IDE/Git, env vars, logs, restart runtime, dev/staging DB — **no** billing or org deletion |
| `billing@maleocloud.id` | Sinta Halim | **Billing & Finance Viewer** | Customer | Nusantara Labs | Pro | Invoices, Duitku/manual history, PDF receipts only |
| `solo@maleocloud.id` | Dimas Saputra | **Individual User** | Customer | Dimas Playground | Hobby | Standalone Hobby account: own workspace, 2 projects, `*.maleo.app` subdomain |

## Team structure

`Nusantara Labs` (Pro) is a multi-tenant organization with three members:

```
Nusantara Labs  (plan: pro)
├── demo@maleocloud.id     org_owner
├── dev@maleocloud.id      developer
└── billing@maleocloud.id  billing_viewer
```

The three internal staff accounts (`noc`, `support`, `ops`) plus `founder` are
`is_staff = 1` and reach the internal Ops panel; the four customer accounts
reach the customer Control Panel. `solo` is a separate Hobby workspace.

## Role → permission summary

Permissions are defined once in `packages/shared-types/src/rbac.ts`
(36 permissions). Highlights:

- **superadmin** — every permission (`platform:admin`, `tenant:manage`, `billing:verify`, `community:review`, `node:manage`, …).
- **noc_sre** — infra + deploy + `node:manage`, `ops:shift`, `ops:timeline`, `audit:read`.
- **support_billing** — `billing:verify`, `community:review`, `ops:finance`, `ops:shift`.
- **ops_manager** — `ops:*` (roster, KPI, tasks, timelines, finance).
- **org_owner** — full customer scope incl. `billing:manage`, `team:manage`, `project:delete`.
- **developer** — `project:*`, `deploy:*`, `env:*`, `runtime:write`, `database:read` (no billing/team-delete).
- **billing_viewer** — `billing:read` only (+ customer read).
- **individual** — customer read + `project:write`, `deploy:create`, `community:submit`.

## Preview deployments (seeded)

The seeder publishes three real deployments served from the artifact store at
`/preview/<deploymentId>/`:

| Project | Framework | Host |
| :--- | :--- | :--- |
| RuFast Commerce API | `rufast` | `commerce-nusantara.maleo.app` |
| Papastro Academic Portal | `papastro` | `portal-nusantara.maleo.app` |
| Nusantara Landing | `static` | `nusantara.maleo.app` |

Deployment IDs are randomized on every seed and printed at the end of
`npm run seed:demo`.

## How to (re)create the accounts

```bash
npm install
cp .env.example .env          # sets MALEO_BOOTSTRAP_PASSWORD=MaleoCloud-Dev-2026
npm run build:types
npm run seed:demo             # idempotent: skips if demo@maleocloud.id exists
```

Force a clean reseed (wipes local SQLite state and artifacts):

```bash
rm -rf .maleo
npm run seed:demo
```

## Notes & caveats

- The bootstrap superadmin (`founder`) is created only when the users table is
  empty; the rest are created by the seeder and skipped on re-run.
- `maleod` and a live Gungnir are **not** required to log in or browse the demo;
  container builds and cgroup enforcement need the daemon on a real node.
- Duitku checkout returns `503` without merchant keys; manual bank transfer,
  unique-code generation, proof upload, approval and PDF receipts work offline.
- These are shared demo credentials — rotate or disable them before any
  non-local deployment.