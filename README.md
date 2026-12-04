# MaleoCloud

Next-generation hosting platform and unified control panel.
Creator & principal architect: **Kangpcode (Dhafa Nazula Permadi)**.

MaleoCloud is a **modular monolith**: one repository, strict domain boundaries, one
deployable control plane. A Rust edge (Gungnir) terminates traffic, `maleod` supervises
tenant runtimes on the host, and a TypeScript core owns identity, hosting, billing and
operations. The customer panel and the internal ops suite are the same Vue application,
and the public portal is a static Astro build.

```
Gungnir (Rust edge)  ──►  Astro portal  ─┬─►  core-api (TS modular monolith)  ──►  SQLite / PostgreSQL
                     ──►  Vue panel     ─┘            │
                                                     ├──►  maleod  (Rust, UDS)  ──►  cgroup v2 / tenant processes
                                                     └──►  artifact store (content-addressed) ──►  Gungnirfile reload
```

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/core-api` | Control plane: auth/RBAC, projects, deployments, Gungnir routing, runtimes, databases, DNS, mail config, marketplace starters, billing (Duitku + manual), community verification, ops suite |
| `apps/panel` | Vue 3 + TypeScript Liquid Glass panel: overview, projects, Gungnir, runtimes, databases, domains/DNS, cron, email, marketplace, artifact console, billing, team, ops suite (PWA) |
| `apps/portal` | Astro public portal: landing, pricing + custom calculator, community, docs, status |
| `apps/gateway` | Local dev gateway on `:3000` (API, `/app`, `/preview`, websockets) mirroring Gungnir's routing |
| `apps/vscode-extension` | VS Code / Cursor / Windsurf extension: device-flow sign-in, project tree, deploy buttons, streamed build logs |
| `crates/maleo-buildpacks` | Polyglot framework detection + build plans (RuFast and Papastro first-class) |
| `crates/maleo-gungnir-bridge` | Gungnirfile renderer, digest and atomic reload |
| `crates/maleod` | Host daemon: `/proc` telemetry, cgroup v2 quotas, tenant process supervision, UDS JSON-RPC |
| `crates/maleo-cli` | `maleo` CLI: login, init, deploy, logs, env, rollback, domains |
| `packages/shared-types` | Zod contracts and the RBAC matrix shared by every app |
| `packages/ui-liquid-glass` | Design tokens, glass CSS and Vue components |
| `packages/wappalyzer-signatures` | Ready-to-PR technology definitions |
| `infra/postgres` | Production multi-schema DDL |
| `infra/gungnir` | Gungnirfile reference template |
| `infra/install` | Bare-metal Debian/Ubuntu installer |

## Quick start (local, no Docker needed)

Requirements: Node.js ≥ 22.6 (uses native TypeScript type stripping and `node:sqlite`).

```bash
npm install
cp .env.example .env          # then set MALEO_SECRET_KEY and MALEO_BOOTSTRAP_PASSWORD
npm run build:types
npm run seed:demo             # real users, artifacts, deployments, invoices, ops records

npm run dev                   # ONE COMMAND: API + panel + portal + gateway together
```

`npm run dev` starts all four services at once (API `:8787`, panel `:5173`, portal
`:4321`, gateway `:3000`). Prefer to run them individually? Use `npm run dev:api`,
`npm run dev:panel`, `npm run dev:portal`, `npm run dev:gateway`.

Open `http://localhost:3000/` for the portal and `http://localhost:3000/app/` for the panel.

### Production install (one command)

```bash
curl -sSL https://raw.githubusercontent.com/kangpcode/maleocloud/main/infra/install/install.sh | sudo bash
```

Installs Gungnir 0.3.0, maleod, the control plane, panel + portal, PostgreSQL and
Redis, then enables the systemd units. Re-run to upgrade.

Choose an install mode (default `individual`, no WHMCS):

```bash
sudo MALEO_INSTALL_MODE=individual   bash infra/install/install.sh   # single user
sudo MALEO_INSTALL_MODE=organization bash infra/install/install.sh   # teams + RBAC
sudo MALEO_INSTALL_MODE=whmcs        bash infra/install/install.sh   # + WHMCS billing hooks
sudo MALEO_INSTALL_MODE=enterprise   bash infra/install/install.sh   # dedicated/SSO/stealth
```

### Run anywhere (Codespaces · Colab · Kaggle · VPS)

```bash
# GitHub Codespaces / Google Colab / Kaggle / non-root host (user-mode, no systemd):
bash infra/install/user-install.sh

# VPS (root, systemd, full production stack):
sudo bash infra/install/install.sh
```

`user-install.sh` auto-detects the environment, builds, and runs the whole stack
on the gateway port `3000` (panel at `/app/`). Codespaces auto-forwards ports;
Colab/Kaggle expose `http://localhost:3000`. The installer delegates to it
automatically when not run as root.

### Platform settings (Superadmin)

`Ops → Platform Settings` (Superadmin only) controls the edge identity at runtime:
main/portal domain, panel domain, API domain, fallback domain, **default project
domain**, region and ACME contact. Saving regenerates the live Gungnirfile and
hot-reloads Gungnir via `SIGHUP`.

Projects get an **automatic Vercel-style subdomain** under the default project
domain (e.g. `my-app.maleo.app`, `my-app-2.maleo.app` on collision); custom
domains can be added per project at any time.

### Demo accounts (`npm run seed:demo`, password `MaleoCloud-Dev-2026`)

All 8 RBAC roles are covered. See [AKUN.md](AKUN.md) for full details.

| Account | Role | What it shows |
| --- | --- | --- |
| `founder@maleocloud.id` | Superadmin | Everything, including verification queues and KPI targets |
| `noc@maleocloud.id` | NOC / SRE | Nodes, incidents, shift check-in, maintenance timeline |
| `support@maleocloud.id` | Support & Billing | Manual transfer queue, Community queue, SLA tasks |
| `ops@maleocloud.id` | Ops Manager | Roster, swap approvals, KPI records, task board |
| `demo@maleocloud.id` | Organization owner (Pro) | Three projects, deployments, invoices, Community application |
| `dev@maleocloud.id` | Team developer (Nusantara Labs) | Deploy/env/logs, no billing or org deletion |
| `billing@maleocloud.id` | Billing viewer (Nusantara Labs) | Invoices and PDF receipts only |
| `solo@maleocloud.id` | Individual (Hobby) | Standalone personal workspace |

The seeder is idempotent: it exits early if `demo@maleocloud.id` already exists. It
writes through the real services — Argon2id hashes, the artifact store (so
`/preview/<deploymentId>/` serves the seeded HTML), invoices, proofs on disk and the
same tables the panel reads.

## Phase status

| Phase | Scope | State |
| --- | --- | --- |
| 0 | Monorepo, validated env, migrations, logging, health checks, event outbox | Done |
| 1 | Gungnirfile generation (upstream `kangpcode/gungnir` syntax) + SIGHUP zero-downtime reload, fingerprint headers, Wappalyzer package | Done in TS; Rust bridge written, not compiled here |
| 2 | Identity, Argon2id, TOTP, sessions + CSRF, API tokens, RBAC (36 permissions / 8 roles), audit log | Done |
| 3 | Polyglot buildpack detection, artifact store, health probe, atomic cutover, rollback; RuFast/Papastro profiles | Done for static text artifacts; container/PHP-FPM execution requires `maleod` |
| 4 | Liquid Glass system, desktop command center, mobile shell (bottom nav, sheets, pull-to-refresh, PWA), full customer panel, Astro portal | Done |
| 5 | Deploy API + delta blobs + git webhooks; Rust CLI and VS Code extension | API and extension done; Rust CLI written, not compiled here |
| 6 | Plans, custom quote calculator, Community engine, Duitku (signed) + manual transfers, PDF receipts, subscription lifecycle | Done; Duitku runs only with merchant keys |
| 7 | KPI, timelines/incidents, Kanban tasks, 24/7 shifts with handover and swap approval, per-role dashboards | Done |
| 8 | `/proc` telemetry, SSE stream, audit trail, tenant isolation checks, rate limiting | Partial — see limitations |
| 9 | Installer, Postgres DDL, Gungnirfile template, docs | Written; not executed on a fresh host |

Panel modules added on top of the phases above:

| Module | Backend | State |
| --- | --- | --- |
| Runtimes & Languages | `platform.routes.ts` — runtime catalog, per-project version/workers/profile in `hosting_runtime_configs` | Configuration is real and audited; maleod applies it |
| Databases | `edge.routes.ts` + `/api/v1/databases` aggregate — SQLite provisioned and queried on the host | Ready; server engines report 503 without maleod |
| Domains & DNS | zones, records, zone-file export, certificates | Ready |
| Cron & Automations | `hosting_cron_jobs` create/pause/delete | Stored; runs need maleod |
| Email Services | `mail.routes.ts` — domains, RSA-2048 DKIM keys, Argon2id mailboxes, forwarders, SPF/DKIM/DMARC written into the DNS zone | Configuration real; delivery needs an MTA |
| Marketplace | `hosting_starters` catalog + install (`/api/v1/marketplace/:code/deploy`) creating a project, artifact and production deployment | Ready |
| Terminal / console | `/api/v1/projects/:id/console` — allowlisted read-only commands in the active artifact tree, audited | Ready; interactive PTY needs maleod |

## Verification (what was actually run)

```bash
npm run typecheck     # shared-types + core-api (tsc) + panel (vue-tsc) + VS Code extension
npm run check:schema  # SQLite migrations vs infra/postgres/001_schema.sql (tables and columns)
npm run build         # shared-types dist, panel Vite build, Astro static build
npm run seed:demo
curl -sI http://127.0.0.1:8787/healthz   # X-Powered-By: MaleoCloud, Server: Gungnir/0.9 (MaleoCloud)
```

The Rust crates and the installer were **not compiled or executed** in this workspace
(no Rust toolchain, no root Debian host, no Postgres binaries). They are complete
sources, not verified binaries.

## Security model

- Every privileged endpoint resolves a session or bearer token, then checks a named
  permission; tenant queries are scoped by `org_id` from the session, never from input.
- Cookie mutations require the `x-maleo-csrf` double-submit header; bearer CLI tokens
  skip CSRF because they are not ambient credentials.
- Passwords are Argon2id (`hash-wasm`), TOTP is RFC 6238, sessions are stored as SHA-256
  hashes with expiry and are revocable per device.
- Rate limiting is per-IP with stricter buckets for login and billing.
- Artifact paths are normalised and rejected on traversal; env vars and database
  credentials are encrypted at rest with `MALEO_SECRET_KEY`.
- Duitku webhooks verify `MD5(merchantCode + amount + merchantOrderId + apiKey)` and are
  idempotent on the provider transaction id.

## Honest limitations on a single host

These are reported by the running system rather than hidden:

- **`maleod` not connected** — the panel and `/healthz` report `maleod: false`. Container
  builds and cgroup enforcement need the daemon on a real node; the control plane stores
  and serves artifacts and fails binary/container builds explicitly instead of pretending.
- **Gungnir not running locally** — `/healthz` reports `gungnir: false`. Preview URLs are
  served by `core-api` at `/preview/:deploymentId/` as a documented stand-in until the
  bridge reloads a live Gungnir.
- **Duitku disabled without keys** — checkout returns `503` with a clear message; manual
  bank transfer, unique-code generation, proof upload, approval and PDF receipts work.
- **PostgreSQL DDL is shipped, not executed** — the running control plane uses
  `node:sqlite` with table names mirroring the Postgres schemas.
- **No mail transport** — mail domains, DKIM keys, mailboxes and DNS records are real, but
  mailbox status stays `pending_mta` until Postfix/Dovecot is attached beside maleod.
- **The terminal is an artifact console** — only `ls`, `cat`, `head`, `tail`, `wc`, `du`, `stat`,
  `file`, `grep` and `find` run, inside the active artifact directory, with every call audited.
  An interactive PTY requires the maleod shell unit.
- **Text artifacts only in the panel upload** — the deployment API accepts text files;
  binary assets must be uploaded through the CLI/artifact store path.

## License

Apache-2.0. Gungnir, RuFast and Papastro are separate projects by the same author.
