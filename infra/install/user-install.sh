#!/usr/bin/env bash
# ===========================================================================
# MaleoCloud user-mode installer — GitHub Codespaces, Google Colab, Kaggle,
# and any non-root host without systemd. Builds and runs the whole stack in
# the foreground/background on a single gateway port (3000).
#
#   bash infra/install/user-install.sh
# ===========================================================================
set -Eeuo pipefail

REPO="${MALEO_REPO:-$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/../.." 2>/dev/null && pwd || pwd)}"
log()  { printf '\033[1;34m[maleo]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[maleo]\033[0m %s\n' "$*"; }

detect() {
  if [[ -n "${CODESPACES:-}" ]]; then echo codespaces
  elif [[ -n "${COLAB_GPU:-}" || -d /content ]]; then echo colab
  elif [[ -n "${KAGGLE_KERNEL_RUN_TYPE:-}" || -d /kaggle/working ]]; then echo kaggle
  else echo local; fi
}
MODE="$(detect)"
log "environment: $MODE (user-mode, no root)"

# Auto-detect IP + domain when not provided.
MALEO_SERVER_IP="${MALEO_SERVER_IP:-}"
if [[ -z "$MALEO_SERVER_IP" ]]; then
  MALEO_SERVER_IP="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || curl -fsS --max-time 5 https://ifconfig.me 2>/dev/null || true)"
  [[ -n "$MALEO_SERVER_IP" ]] && log "auto-detected public IP: $MALEO_SERVER_IP"
fi
MALEO_DOMAIN="${MALEO_DOMAIN:-}"
if [[ -z "$MALEO_DOMAIN" ]]; then
  MALEO_DOMAIN="${MALEO_SERVER_IP:-localhost}.sslip.io"
  log "no domain provided — using auto domain: $MALEO_DOMAIN"
fi

command -v node >/dev/null 2>&1 || { warn "Node.js >= 22 required"; exit 1; }
command -v npm  >/dev/null 2>&1 || { warn "npm required"; exit 1; }

cd "$REPO"
log "installing dependencies"
npm ci --no-audit --no-fund
log "building panel + portal"
npm run build

mkdir -p .maleo/logs
log "starting services (logs in .maleo/logs/)"
nohup npm run dev:api    > .maleo/logs/api.log     2>&1 &
nohup npm run dev:panel  > .maleo/logs/panel.log   2>&1 &
nohup npm run dev:portal > .maleo/logs/portal.log  2>&1 &
sleep 3
nohup npm run dev:gateway > .maleo/logs/gateway.log 2>&1 &
sleep 2

cat <<EOF

  MaleoCloud is running (user-mode).

  Gateway / Panel : http://localhost:3000/app/
  Portal          : http://localhost:3000/
  API             : http://localhost:8787/healthz
  Auto domain     : ${MALEO_DOMAIN}
  Server IP       : ${MALEO_SERVER_IP:-auto}

  Logs            : .maleo/logs/*.log
  Stop            : pkill -f "src/server.ts"; pkill -f vite; pkill -f gateway

  Codespaces: ports 3000/4321/5173/8787 are auto-forwarded.
  Colab/Kaggle: open http://localhost:3000 (use the forwarded port URL).
EOF

wait