#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSH_KEY="${PERSIM_SSH_KEY:-$HOME/.ssh/suria-pm-deploy-ed25519}"
REMOTE="${PERSIM_REMOTE:-root@persim.shual.cn}"
REMOTE_DIR="${PERSIM_REMOTE_DIR:-/opt/persim-pm}"
SSH_OPTS="-i $SSH_KEY -o StrictHostKeyChecking=no"
RSYNC_OPTS="-rlzt --delete --no-owner --no-group --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r"

MODE="${1:---all}"
START_TS=$(date +%s)
cd "$ROOT_DIR"

case "$MODE" in
  --web)
    echo "==> [1/3] Building web locally..."
    npm run build --workspace=apps/web --silent
    echo "==> [2/3] Syncing web dist via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    echo "==> [3/3] Checking live endpoints (web static needs no restart)..."
    curl -fsS https://persim.shual.cn/api/health && echo ""
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
  --server)
    echo "==> [1/3] Building shared + server locally..."
    npm run build --workspace=packages/shared --silent
    npm run build --workspace=apps/server --silent
    echo "==> [2/3] Syncing shared + server dist via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
    echo "==> [3/3] Restarting persim-pm.service & verifying health..."
    ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health 2>/dev/null && exit 0; sleep 0.5; done; exit 1'
    echo ""
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
  --all|*)
    echo "==> [1/3] Building shared, server, web locally..."
    npm run build --workspace=packages/shared --silent
    npm run build --workspace=apps/server --silent
    npm run build --workspace=apps/web --silent
    echo "==> [2/3] Syncing dist bundles via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    echo "==> [3/3] Restarting persim-pm.service & verifying health..."
    ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health 2>/dev/null && exit 0; sleep 0.5; done; exit 1'
    echo ""
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
esac

END_TS=$(date +%s)
echo "==> Done ($MODE) in $((END_TS - START_TS))s!"
