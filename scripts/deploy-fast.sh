#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSH_KEY="${PERSIM_SSH_KEY:-$HOME/.ssh/suria-pm-deploy-ed25519}"
REMOTE="${PERSIM_REMOTE:-root@persim.shual.cn}"
REMOTE_DIR="${PERSIM_REMOTE_DIR:-/opt/persim-pm}"
SSH_OPTS="-i $SSH_KEY -o StrictHostKeyChecking=no"

START_TS=$(date +%s)

echo "==> [1/3] Building shared, server, web locally..."
cd "$ROOT_DIR"
npm run build --workspace=packages/shared --silent
npm run build --workspace=apps/server --silent
npm run build --workspace=apps/web --silent

echo "==> [2/3] Syncing dist bundles via rsync..."
rsync -az --delete -e "ssh $SSH_OPTS" \
  "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
rsync -az --delete -e "ssh $SSH_OPTS" \
  "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
rsync -az --delete -e "ssh $SSH_OPTS" \
  "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"

echo "==> [3/3] Restarting systemd service & checking health..."
ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health && exit 0; sleep 0.5; done; exit 1'
echo ""
curl -fsS https://persim.shual.cn/api/health
echo ""

END_TS=$(date +%s)
echo "==> Done in $((END_TS - START_TS))s!"
