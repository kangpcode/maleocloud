#!/usr/bin/env bash
# ===========================================================================
# Connect the maleod host daemon on THIS node.
#
#   sudo bash infra/install/connect-maleod.sh
#
# Builds maleod (Rust), installs it to /usr/local/bin and runs it in the
# foreground on /run/maleocloud/maleod.sock. Once it is up, the control plane
# detects it automatically (banner flips to "connected") and container builds,
# PHP-FPM workers and cgroup quotas become available.
#
# Requirements: root, Rust toolchain (rustup), cgroup v2 mounted.
# ===========================================================================
set -Eeuo pipefail

SOCKET="${MALEO_SOCKET:-/run/maleocloud/maleod.sock}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

log()  { printf '\033[1;34m[maleo]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[maleo]\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root: sudo bash $0"
[[ -r /sys/fs/cgroup/cgroup.controllers ]] || die "cgroup v2 required (/sys/fs/cgroup/cgroup.controllers)"

# Install build toolchain + Rust if missing (Debian/Ubuntu).
if ! command -v cargo >/dev/null 2>&1; then
  log "installing build toolchain and Rust (rustup)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq build-essential pkg-config libssl-dev curl ca-certificates >/dev/null
  curl -sSf https://sh.rustup.rs | sh -s -- -y >/dev/null
  # shellcheck disable=SC1090
  . "$HOME/.cargo/env"
fi
command -v cargo >/dev/null 2>&1 || die "cargo still missing after install; open a new shell and retry"

log "building maleod (release) from $REPO/crates"
cd "$REPO/crates"
cargo build --release -p maleod

log "installing /usr/local/bin/maleod"
install -m 0755 target/release/maleod /usr/local/bin/maleod
install -d -m 0750 /run/maleocloud

log "starting maleod on $SOCKET (Ctrl+C to stop)"
/usr/local/bin/maleod --socket "$SOCKET" --require-cgroups &
MPID=$!
sleep 2
if ! kill -0 "$MPID" 2>/dev/null; then
  wait "$MPID" || true
  die "maleod exited during startup; check the message above (cgroup v2 required)"
fi
# Open the runtime dir + socket so a control plane running as another user
# (e.g. your dev user, or the maleocloud service user) can connect.
chmod 0755 "$(dirname "$SOCKET")" 2>/dev/null || true
chmod 0666 "$SOCKET" 2>/dev/null || true
log "maleod up (pid $MPID); socket $SOCKET ready for the control plane"
wait "$MPID"