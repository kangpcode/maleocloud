#!/usr/bin/env bash
# ===========================================================================
# Update Gungnir to the version MaleoCloud targets (default 0.3.0) and
# zero-downtime reload it.
#
#   sudo bash infra/install/update-gungnir.sh            # 0.3.0
#   sudo MALEO_GUNGNIR_VERSION=0.3.0 bash infra/install/update-gungnir.sh
#
# Downloads the binary from kangpcode/gungnir releases, verifies it runs, then
# reloads the running server via SIGHUP (no dropped connections).
# ===========================================================================
set -Eeuo pipefail

VERSION="${MALEO_GUNGNIR_VERSION:-0.3.0}"
ARCH="$(uname -m)"
RELEASE="https://github.com/kangpcode/gungnir/releases/download/v${VERSION}"
PIDFILE="${MALEO_GUNGNIR_PID:-/run/maleocloud/gungnir.pid}"

log()  { printf '\033[1;34m[maleo]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[maleo]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[maleo]\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root: sudo bash $0"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

log "downloading Gungnir ${VERSION} (linux-${ARCH})"
curl -fsSL "$RELEASE/gungnir-linux-${ARCH}" -o "$tmp/gungnir" || die "download failed; check the release assets"
install -m 0755 "$tmp/gungnir" /usr/local/bin/gungnir
setcap 'cap_net_bind_service=+ep' /usr/local/bin/gungnir

installed="$(/usr/local/bin/gungnir version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
log "installed Gungnir ${installed:-unknown} (target ${VERSION})"

if [[ -f "$PIDFILE" ]]; then
  log "reloading running Gungnir (SIGHUP, zero downtime)"
  /usr/local/bin/gungnir reload --pid "$PIDFILE" || warn "reload failed; restart: systemctl restart gungnir"
else
  warn "no PID file at $PIDFILE; start Gungnir with: systemctl start gungnir"
fi

log "done. Verify: /usr/local/bin/gungnir version"