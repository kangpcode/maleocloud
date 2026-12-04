#!/usr/bin/env bash
# MaleoCloud native installer — Debian/Ubuntu bare metal.
#
#   curl -sSL https://get.maleocloud.id | sudo bash
#   # or straight from GitHub (no release server needed):
#   curl -sSL https://raw.githubusercontent.com/kangpcode/maleocloud/main/infra/install/install.sh | sudo bash
#   # choose an install mode (individual | organization | whmcs | enterprise):
#   sudo MALEO_INSTALL_MODE=individual bash infra/install/install.sh
#   sudo bash infra/install/install.sh --mode organization
#
# Installs: Gungnir (edge), maleod (host daemon), core-api (control plane),
# the built panel/portal assets, PostgreSQL, Redis, and systemd units.
# Everything it writes lives under /etc/maleocloud, /var/lib/maleocloud and
# /opt/maleocloud. It never overwrites an existing /etc/maleocloud/maleocloud.env.
set -Eeuo pipefail

log()  { printf '\033[1;34m[maleo]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[maleo]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[maleo]\033[0m %s\n' "$*" >&2; exit 1; }

MALEO_VERSION="${MALEO_VERSION:-0.2.0}"
MALEO_GUNGNIR_VERSION="${MALEO_GUNGNIR_VERSION:-0.3.0}"
MALEO_RELEASE="${MALEO_RELEASE:-https://github.com/kangpcode/maleocloud/releases/download/v${MALEO_VERSION}}"
GUNGNIR_RELEASE="${GUNGNIR_RELEASE:-https://github.com/kangpcode/gungnir/releases/download/v${MALEO_GUNGNIR_VERSION}}"
MALEO_REGION="${MALEO_REGION:-$(cat /etc/maleocloud/region 2>/dev/null || echo id-bdg-1)}"
MALEO_DOMAIN="${MALEO_DOMAIN:-}"
MALEO_SERVER_IP="${MALEO_SERVER_IP:-}"

# Auto-detect the public IP when not provided.
if [[ -z "$MALEO_SERVER_IP" ]]; then
  MALEO_SERVER_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null \
    || curl -fsS --max-time 5 https://ifconfig.me 2>/dev/null \
    || curl -fsS --max-time 5 https://icanhazip.com 2>/dev/null || true)"
  [[ -n "$MALEO_SERVER_IP" ]] && log "auto-detected public IP: $MALEO_SERVER_IP"
fi

# Auto-detect a domain when none is provided: use a wildcard-DNS host of the IP
# so the panel resolves immediately (override with MALEO_DOMAIN for a real domain).
if [[ -z "$MALEO_DOMAIN" ]]; then
  if [[ -n "$MALEO_SERVER_IP" ]]; then
    MALEO_DOMAIN="${MALEO_SERVER_IP}.sslip.io"
    log "no domain provided — using auto domain: $MALEO_DOMAIN"
  else
    MALEO_DOMAIN="maleocloud.id"
    warn "could not detect IP; defaulting domain to $MALEO_DOMAIN"
  fi
fi
MALEO_PANEL_DOMAIN="${MALEO_PANEL_DOMAIN:-panel.${MALEO_DOMAIN}}"
MALEO_API_DOMAIN="${MALEO_API_DOMAIN:-api.${MALEO_DOMAIN}}"
MALEO_PORTAL_DOMAIN="${MALEO_PORTAL_DOMAIN:-${MALEO_DOMAIN}}"
MALEO_SERVER_IP="${MALEO_SERVER_IP:-}"
MALEO_ACME_EMAIL="${MALEO_ACME_EMAIL:-ops@${MALEO_DOMAIN}}"
MALEO_USER="maleocloud"

# Install mode: individual (single user, no WHMCS) | organization | whmcs | enterprise.
# Override with MALEO_INSTALL_MODE=<mode> or `--mode <mode>`.
MALEO_INSTALL_MODE="${MALEO_INSTALL_MODE:-individual}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode) MALEO_INSTALL_MODE="${2:-individual}"; shift 2 ;;
    --mode=*) MALEO_INSTALL_MODE="${1#--mode=}"; shift ;;
    *) shift ;;
  esac
done
case "$MALEO_INSTALL_MODE" in
  individual|organization|whmcs|enterprise) ;;
  *) warn "unknown install mode '$MALEO_INSTALL_MODE', using individual"; MALEO_INSTALL_MODE=individual ;;
esac
MALEO_HOME="/opt/maleocloud"
MALEO_STATE="/var/lib/maleocloud"
MALEO_ETC="/etc/maleocloud"
NODE_MIN_MAJOR=22


trap 'die "installer failed at line $LINENO"' ERR

if [[ $EUID -ne 0 || ! -d /run/systemd/system ]]; then
  warn "user-mode install (no root/systemd) — SQLite, no PostgreSQL"
  self="${BASH_SOURCE[0]:-$0}"
  repo="$(cd "$(dirname "$self")/../.." 2>/dev/null && pwd || true)"
  if [[ -z "$repo" || ! -f "$repo/package.json" ]]; then
    tmp="$(mktemp -d)"
    git clone --depth 1 https://github.com/kangpcode/maleocloud "$tmp/maleocloud" 2>/dev/null || true
    [[ -f "$tmp/maleocloud/package.json" ]] && repo="$tmp/maleocloud"
  fi
  if [[ -n "$repo" && -f "$repo/infra/install/user-install.sh" ]]; then
    MALEO_REPO="$repo" exec bash "$repo/infra/install/user-install.sh" "$@"
  fi
  # Last resort: fetch user-install.sh and run it in the current directory.
  t="$(mktemp)"
  curl -fsSL "https://raw.githubusercontent.com/kangpcode/maleocloud/main/infra/install/user-install.sh" -o "$t" || die "could not fetch user-install.sh"
  MALEO_REPO="$repo" exec bash "$t" "$@"
fi
[[ -r /etc/os-release ]] || die "unsupported distribution: /etc/os-release missing"
. /etc/os-release 2>/dev/null || true
OS_ID="${ID:-unknown}"
case "$OS_ID" in
  debian|ubuntu) PKG=apt ;;
  fedora|rocky|almalinux|centos|rhel) PKG=dnf ;;
  arch|manjaro|endeavouros) PKG=pacman ;;
  alpine) PKG=apk ;;
  *)
    if command -v apt-get >/dev/null; then PKG=apt
    elif command -v dnf >/dev/null; then PKG=dnf
    elif command -v pacman >/dev/null; then PKG=pacman
    elif command -v apk >/dev/null; then PKG=apk
    else die "unsupported distribution: $OS_ID"; fi ;;
esac
pkg_update() { case "$PKG" in apt) apt-get update -qq;; dnf) dnf -y update -q;; pacman) pacman -Sy --noconfirm;; apk) apk update;; esac; }
pkg_install() { case "$PKG" in apt) apt-get install -y -qq "$@";; dnf) dnf -y install "$@";; pacman) pacman -S --noconfirm "$@";; apk) apk add "$@";; esac; }
as_pg() { if command -v runuser >/dev/null 2>&1; then runuser -u postgres -- "$@"; elif command -v sudo >/dev/null 2>&1; then sudo -u postgres "$@"; else su -s /bin/sh postgres -c "$*"; fi; }
log "detected OS: $OS_ID (package manager: $PKG)"

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|aarch64) ;;
  *) die "unsupported architecture: $ARCH" ;;
esac

if [[ -e "$MALEO_ETC/maleocloud.env" ]]; then
  warn "existing $MALEO_ETC/maleocloud.env detected — keeping it"
  KEEP_ENV=1
else
  KEEP_ENV=0
fi

log "installing system packages"
pkg_update || true
# Best-effort: package names vary by distro; failures are non-fatal.
pkg_install ca-certificates curl jq git openssl pkg-config libssl-dev || warn "some base packages failed (non-fatal)"
pkg_install postgresql redis-server cgroup-tools libcap || pkg_install postgresql redis cgroup-tools libcap || warn "db packages skipped (install manually)"

log "creating service account and directories"
if ! id "$MALEO_USER" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "$MALEO_HOME" --shell /usr/sbin/nologin "$MALEO_USER"
fi
install -d -m 0750 -o "$MALEO_USER" -g "$MALEO_USER" "$MALEO_HOME" "$MALEO_STATE" \
  "$MALEO_STATE/trees" "$MALEO_STATE/logs" "$MALEO_STATE/units" "$MALEO_STATE/proofs" \
  "$MALEO_ETC" /run/maleocloud
chown "$MALEO_USER:$MALEO_USER" /run/maleocloud
chmod 0750 /run/maleocloud

log "installing Node.js ${NODE_MIN_MAJOR}.x (control plane runtime)"
if ! command -v node >/dev/null 2>&1 || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt $NODE_MIN_MAJOR ]]; then
  case "$PKG" in
    apt)
      install -d -m 0755 /etc/apt/keyrings
      curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
      echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MIN_MAJOR}.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
      pkg_update; pkg_install nodejs ;;
    dnf)
      curl -fsSL https://rpm.nodesource.com/setup_${NODE_MIN_MAJOR}.x | bash - >/dev/null 2>&1 || true
      pkg_install nodejs ;;
    pacman) pkg_install nodejs npm ;;
    apk) pkg_install nodejs npm ;;
  esac
fi
node --version
# pnpm support (corepack first, then npm global).
corepack enable pnpm >/dev/null 2>&1 || npm i -g pnpm >/dev/null 2>&1 || true

log "installing Gungnir ${MALEO_GUNGNIR_VERSION}, maleod and maleo CLI"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Determine the source repo. When run from a clone, use it; when piped via
# `curl ... | sudo bash`, clone it from GitHub so the whole stack builds from
# source with no published release required.
self="${BASH_SOURCE[0]:-$0}"
repo=""
if [[ -f "$self" ]]; then
  repo="$(cd "$(dirname "$self")/../.." 2>/dev/null && pwd || true)"
fi
if [[ -z "$repo" || ! -f "$repo/package.json" ]]; then
  log "cloning MaleoCloud ${MALEO_VERSION} from GitHub"
  if git clone --depth 1 https://github.com/kangpcode/maleocloud "$tmp/maleocloud-src" 2>/dev/null \
     && [[ -f "$tmp/maleocloud-src/package.json" ]]; then
    repo="$tmp/maleocloud-src"
  fi
fi

# Rust is needed to build the native components (gungnir, maleod, maleo).
if ! command -v cargo >/dev/null 2>&1; then
  log "installing Rust (rustup) for native components"
  curl -sSf https://sh.rustup.rs | sh -s -- -y >/dev/null 2>&1 || true
  [[ -f "$HOME/.cargo/env" ]] && . "$HOME/.cargo/env"
fi

# Gungnir from its own release (kangpcode/gungnir), else build from source.
if curl -fsSL "$GUNGNIR_RELEASE/gungnir-linux-${ARCH}" -o "$tmp/gungnir" 2>/dev/null; then
  install -m 0755 "$tmp/gungnir" /usr/local/bin/gungnir
elif command -v cargo >/dev/null 2>&1; then
  log "building Gungnir ${MALEO_GUNGNIR_VERSION} from source"
  git clone --depth 1 https://github.com/kangpcode/gungnir "$tmp/gungnir-src" 2>/dev/null \
    && ( cd "$tmp/gungnir-src" && cargo build --release ) \
    && install -m 0755 "$tmp/gungnir-src/target/release/gungnir" /usr/local/bin/gungnir \
    || warn "Gungnir source build failed; build it manually from https://github.com/kangpcode/gungnir"
else
  warn "Gungnir ${MALEO_GUNGNIR_VERSION} not installed; run: sudo bash infra/install/update-gungnir.sh"
fi

# maleod + maleo: release binary, else build from crates/ (needs cargo).
for binary in maleod maleo; do
  if curl -fsSL "$MALEO_RELEASE/${binary}-linux-${ARCH}" -o "$tmp/$binary" 2>/dev/null; then
    install -m 0755 "$tmp/$binary" "/usr/local/bin/$binary"
  elif [[ -n "$repo" && -f "$repo/crates/Cargo.toml" ]] && command -v cargo >/dev/null 2>&1; then
    log "building ${binary} from source"
    ( cd "$repo/crates" && cargo build --release -p "$binary" ) \
      && install -m 0755 "$repo/crates/target/release/$binary" "/usr/local/bin/$binary" \
      || warn "could not build ${binary}"
  else
    warn "could not install ${binary}; build from crates/ (cargo build --release -p ${binary})"
  fi
done
[[ -x /usr/local/bin/gungnir ]] && setcap 'cap_net_bind_service=+ep' /usr/local/bin/gungnir
[[ -x /usr/local/bin/maleod ]] && setcap 'cap_kill,cap_dac_override=+ep' /usr/local/bin/maleod

log "installing control plane, panel and portal"
if [[ -n "$repo" && -f "$repo/package.json" ]]; then
  log "installing from repository at $repo"
  # Build needs devDependencies (vite/astro/vue-tsc/tsx), so install the full tree.
  ( cd "$repo" && npm ci --no-audit --no-fund && npm run build )
  rsync -a --delete "$repo/apps/core-api/" "$MALEO_HOME/core-api/"
  rsync -a --delete "$repo/apps/panel/dist/" "$MALEO_HOME/panel/"
  rsync -a --delete "$repo/apps/portal/dist/" "$MALEO_HOME/portal/"
  # Ship the workspace packages and hoisted node_modules so the control plane
  # can resolve @maleo/shared-types and its runtime dependencies.
  rsync -a --delete "$repo/packages/" "$MALEO_HOME/packages/"
  rsync -a --delete "$repo/node_modules/" "$MALEO_HOME/node_modules/"
  cp "$repo/package.json" "$MALEO_HOME/package.json"
elif curl -fsSL "$MALEO_RELEASE/maleocloud-${MALEO_VERSION}.tar.gz" -o "$tmp/maleo.tar.gz" 2>/dev/null; then
  tar -xzf "$tmp/maleo.tar.gz" -C "$MALEO_HOME"
else
  die "could not obtain MaleoCloud source (no local repo, clone failed, no release tarball)"
fi
chown -R "$MALEO_USER:$MALEO_USER" "$MALEO_HOME"

log "starting PostgreSQL and Redis"
case "$PKG" in
  apt) service postgresql start >/dev/null 2>&1 || true ;;
  dnf|pacman) systemctl start postgresql redis >/dev/null 2>&1 || true ;;
  apk) service postgresql start >/dev/null 2>&1 || true; service redis start >/dev/null 2>&1 || true ;;
esac
for _ in $(seq 1 30); do pg_isready -q 2>/dev/null && break; sleep 1; done
pg_isready -q 2>/dev/null || warn "PostgreSQL not ready — psql steps may fail (install/start manually)"

log "preparing PostgreSQL role and database"
if ! as_pg psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='maleocloud'" | grep -q 1; then
  db_password="$(openssl rand -hex 24)"
  as_pg psql -qc "CREATE ROLE maleocloud LOGIN PASSWORD '${db_password}'"
  as_pg psql -qc "CREATE DATABASE maleocloud OWNER maleocloud"
  echo "$db_password" > "$MALEO_ETC/postgres.password"
  chmod 0600 "$MALEO_ETC/postgres.password"
fi
schema_sql=""
if [[ -n "${repo:-}" && -f "$repo/infra/postgres/001_schema.sql" ]]; then
  schema_sql="$repo/infra/postgres/001_schema.sql"
elif [[ -f "$(dirname "${BASH_SOURCE[0]:-$0}")/../postgres/001_schema.sql" ]]; then
  schema_sql="$(dirname "${BASH_SOURCE[0]:-$0}")/../postgres/001_schema.sql"
fi
if [[ -z "$schema_sql" ]]; then
  curl -fsSL "https://raw.githubusercontent.com/kangpcode/maleocloud/main/infra/postgres/001_schema.sql" \
    -o "$tmp/001_schema.sql" 2>/dev/null && schema_sql="$tmp/001_schema.sql" || true
fi
if [[ -f "$MALEO_HOME/core-api/src/db/migrations/001_init.sql" && -f "$MALEO_ETC/postgres.password" && -n "$schema_sql" ]]; then
  PGPASSWORD="$(cat "$MALEO_ETC/postgres.password")" psql -h 127.0.0.1 -U maleocloud -d maleocloud \
    -v ON_ERROR_STOP=1 -q -f "$schema_sql" || warn "schema already applied or unavailable"
fi

if [[ "$KEEP_ENV" -eq 0 ]]; then
  log "writing $MALEO_ETC/maleocloud.env"
  secret="$(openssl rand -hex 32)"
  cat > "$MALEO_ETC/maleocloud.env" <<ENV
NODE_ENV=production
MALEO_API_PORT=8787
MALEO_PUBLIC_ORIGIN=https://${MALEO_PANEL_DOMAIN}
MALEO_MAIN_DOMAIN=${MALEO_DOMAIN}
MALEO_PANEL_DOMAIN=${MALEO_PANEL_DOMAIN}
MALEO_API_DOMAIN=${MALEO_API_DOMAIN}
MALEO_PORTAL_DOMAIN=${MALEO_PORTAL_DOMAIN}
MALEO_SERVER_IP=${MALEO_SERVER_IP}
MALEO_REGION=${MALEO_REGION}
MALEO_NODE_NAME=${MALEO_NODE_NAME:-$(hostname)}
MALEO_NODE_REGION=${MALEO_REGION}
MALEO_INSTALL_MODE=${MALEO_INSTALL_MODE}
MALEO_SECRET_KEY=${secret}
MALEO_DB_PATH=${MALEO_STATE}/maleocloud.sqlite
MALEO_ARTIFACT_ROOT=${MALEO_STATE}
MALEO_MALEOD_SOCKET=/run/maleocloud/maleod.sock
MALEO_GUNGNIRFILE=/etc/maleocloud/Gungnirfile
MALEO_ACME_EMAIL=ops@maleocloud.id
MALEO_GUNGNIR_PID=/run/maleocloud/gungnir.pid
MALEO_GUNGNIR_CERT_DIR=/var/lib/gungnir/certs
MALEO_BOOTSTRAP_EMAIL=founder@maleocloud.id
# Set a password before first boot; the bootstrap user is created once.
MALEO_BOOTSTRAP_PASSWORD=
# Duitku — leave empty to keep gateway checkout disabled (manual transfer works).
MALEO_DUITKU_MERCHANT_CODE=
MALEO_DUITKU_API_KEY=
MALEO_DUITKU_MODE=sandbox
ENV
  chmod 0640 "$MALEO_ETC/maleocloud.env"
  chown root:"$MALEO_USER" "$MALEO_ETC/maleocloud.env"
fi

log "installing Gungnirfile baseline"
if [[ ! -f "$MALEO_ETC/Gungnirfile" ]]; then
  gungnir_template=""
  if [[ -n "${repo:-}" && -f "$repo/infra/gungnir/Gungnirfile.template" ]]; then
    gungnir_template="$repo/infra/gungnir/Gungnirfile.template"
  elif [[ -f "$(dirname "${BASH_SOURCE[0]:-$0}")/../gungnir/Gungnirfile.template" ]]; then
    gungnir_template="$(dirname "${BASH_SOURCE[0]:-$0}")/../gungnir/Gungnirfile.template"
  fi
  if [[ -z "$gungnir_template" ]]; then
    curl -fsSL "https://raw.githubusercontent.com/kangpcode/maleocloud/main/infra/gungnir/Gungnirfile.template" \
      -o "$tmp/Gungnirfile.template" 2>/dev/null && gungnir_template="$tmp/Gungnirfile.template" || true
  fi
  [[ -n "$gungnir_template" ]] || die "Gungnirfile template not found (clone the repo or check network)"
  sed -e "s|\${MALEO_REGION}|${MALEO_REGION}|g" \
      -e "s|\${ACME_EMAIL}|${MALEO_ACME_EMAIL}|g" \
      -e "s|\${TREE_HASH}|pending|g" \
      -e "s|panel\.maleocloud\.id|${MALEO_PANEL_DOMAIN}|g" \
      -e "s|api\.maleocloud\.id|${MALEO_API_DOMAIN}|g" \
      -e "s|maleocloud\.id|${MALEO_DOMAIN}|g" \
      "$gungnir_template" > "$MALEO_ETC/Gungnirfile"
  chown root:"$MALEO_USER" "$MALEO_ETC/Gungnirfile"
  chmod 0640 "$MALEO_ETC/Gungnirfile"
fi

log "installing systemd units"
cat > /etc/systemd/system/maleod.service <<'UNIT'
[Unit]
Description=MaleoCloud host daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
ExecStart=/usr/local/bin/maleod --require-cgroups
Restart=always
RestartSec=2
RuntimeDirectory=maleocloud
RuntimeDirectoryMode=0755
LimitNOFILE=1048576
NoNewPrivileges=false

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/gungnir.service <<'UNIT'
[Unit]
Description=Gungnir edge web server (MaleoCloud)
After=network-online.target maleod.service
Wants=network-online.target

[Service]
Type=simple
User=maleocloud
Group=maleocloud
ExecStart=/usr/local/bin/gungnir --config /etc/maleocloud/Gungnirfile
ExecReload=/bin/kill -HUP $MAINPID
Restart=always
RestartSec=2
AmbientCapabilities=CAP_NET_BIND_SERVICE
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/maleocloud-api.service <<UNIT
[Unit]
Description=MaleoCloud control plane API
After=network-online.target postgresql.service maleod.service
Wants=network-online.target

[Service]
Type=simple
User=${MALEO_USER}
Group=${MALEO_USER}
WorkingDirectory=${MALEO_HOME}/core-api
EnvironmentFile=${MALEO_ETC}/maleocloud.env
ExecStart=/usr/bin/node --experimental-strip-types --enable-source-maps src/server.ts
Restart=always
RestartSec=3
LimitNOFILE=65535
ProtectSystem=strict
ReadWritePaths=${MALEO_STATE} /run/maleocloud

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now maleod.service gungnir.service maleocloud-api.service

log "waiting for the control plane"
for attempt in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1; then
    break
  fi
  [[ $attempt -eq 30 ]] && warn "control plane did not become healthy; check: journalctl -u maleocloud-api -n 80"
  sleep 2
done

cat <<SUMMARY

MaleoCloud ${MALEO_VERSION} installed — region ${MALEO_REGION}

  API        http://127.0.0.1:8787/healthz
  Gungnir    /etc/maleocloud/Gungnirfile  (v${MALEO_GUNGNIR_VERSION}; reload via maleo-gungnir-bridge)
  Update     sudo bash infra/install/update-gungnir.sh   (zero-downtime Gungnir update)
  Panel      https://${MALEO_PANEL_DOMAIN}
  Portal     https://${MALEO_PORTAL_DOMAIN}
  Data       ${MALEO_STATE}
  Server IP  ${MALEO_SERVER_IP:-auto-detect}
  Mode       ${MALEO_INSTALL_MODE}

Next steps
  1. Set MALEO_BOOTSTRAP_PASSWORD in ${MALEO_ETC}/maleocloud.env
     then: systemctl restart maleocloud-api
  2. Point DNS (${MALEO_PANEL_DOMAIN}, ${MALEO_API_DOMAIN}, ${MALEO_DOMAIN}) at this
     host (A record -> ${MALEO_SERVER_IP:-your server IP}) and let Gungnir issue TLS.
  3. Add Duitku credentials to enable gateway checkout (manual transfer works now).
  4. Verify fingerprints: curl -sI https://${MALEO_PANEL_DOMAIN} | grep -i maleo

One-command local dev (from the repo):  npm run dev
  -> starts API (:8787), Panel (:5173), Portal (:4321) and Gateway (:3000) together.

Notes
  - cgroup v2 must be mounted (/sys/fs/cgroup/cgroup.controllers). maleod refuses
    to start with --require-cgroups otherwise; systemd nodes have it by default.
  - maleod is required for container builds, PHP-FPM and cgroup quotas; without it
    Gungnir routing, static artifacts and deployments still work. Connect it with:
      sudo bash infra/install/connect-maleod.sh   (builds + runs maleod on this node)
  - This installer does not configure the VS Code extension or the CLI release
    signing keys; both are published separately from the GitHub release.
SUMMARY

case "$MALEO_INSTALL_MODE" in
  individual)
    log "mode: individual — single-user, no WHMCS, no team billing automation" ;;
  organization)
    log "mode: organization — multi-tenant teams, RBAC, shared billing" ;;
  whmcs)
    warn "mode: whmcs — install the WHMCS module separately; billing automation hooks enabled" ;;
  enterprise)
    log "mode: enterprise — dedicated nodes, SSO/private Git, stealth headers" ;;
esac
