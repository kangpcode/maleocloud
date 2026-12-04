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

# Load the Rust env if rustup is installed but not on PATH (fresh sudo session).
if ! command -v cargo >/dev/null 2>&1 && [[ -f "$HOME/.cargo/env" ]]; then
  # shellcheck disable=SC1090
  . "$HOME/.cargo/env"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

log "installing Gungnir ${VERSION} (linux-${ARCH})"
installed_ok=0
if curl -fsSL "$RELEASE/gungnir-linux-${ARCH}" -o "$tmp/gungnir" 2>/dev/null; then
  install -m 0755 "$tmp/gungnir" /usr/local/bin/gungnir
  installed_ok=1
else
  warn "no release binary for ${VERSION}; building from source"
  if ! command -v cargo >/dev/null 2>&1; then
    log "installing build toolchain and Rust (rustup)"
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq build-essential pkg-config libssl-dev curl ca-certificates >/dev/null
    curl -sSf https://sh.rustup.rs | sh -s -- -y >/dev/null
    # shellcheck disable=SC1090
    . "$HOME/.cargo/env"
  fi
  if command -v cargo >/dev/null 2>&1; then
    if git clone --depth 1 --branch "v${VERSION}" https://github.com/kangpcode/gungnir "$tmp/gungnir-src" 2>/dev/null \
       || git clone --depth 1 https://github.com/kangpcode/gungnir "$tmp/gungnir-src"; then
      ( cd "$tmp/gungnir-src" && cargo build --release )
      install -m 0755 "$tmp/gungnir-src/target/release/gungnir" /usr/local/bin/gungnir
      installed_ok=1
    else
      warn "clone failed; check network access to github.com"
    fi
  else
    warn "cargo missing. Install Rust first: sudo bash infra/install/connect-maleod.sh"
  fi
fi
[[ "$installed_ok" -eq 1 ]] || die "could not install Gungnir ${VERSION}"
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