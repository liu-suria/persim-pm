#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSH_KEY="${PERSIM_SSH_KEY:-$HOME/.ssh/suria-pm-deploy-ed25519}"
REMOTE="${PERSIM_REMOTE:-root@persim.shual.cn}"
REMOTE_DIR="${PERSIM_REMOTE_DIR:-/opt/persim-pm}"
SSH_OPTS="-i $SSH_KEY -o StrictHostKeyChecking=no"
RSYNC_OPTS="-rlzt --delete --no-owner --no-group --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r"

# Before any server restart: migrations run on start, so take a hot copy of the live database first
# (VACUUM INTO, then integrity-check the copy) and stop if it fails. Keeps the newest 5 pre-deploy copies.
backup_remote_db() {
  echo "==> Backing up the live database before restart..."
  ssh $SSH_OPTS "$REMOTE" 'set -e
    DB=/opt/persim-pm/data/persim.db; DIR=/opt/persim-pm/data/backups; mkdir -p "$DIR"
    OUT="$DIR/pre-deploy-$(date +%Y%m%d%H%M%S).db"
    /opt/node24/bin/node -e "
      const { DatabaseSync } = require(\"node:sqlite\");
      const [db, out] = process.argv.slice(1);
      new DatabaseSync(db).exec(\"VACUUM INTO \" + JSON.stringify(out).replace(/\"/g, \"\x27\"));
      const copy = new DatabaseSync(out, { readOnly: true });
      const ok = copy.prepare(\"PRAGMA integrity_check\").get().integrity_check;
      const pages = copy.prepare(\"SELECT COUNT(*) AS n FROM pages\").get().n;
      if (ok !== \"ok\" || !(pages > 0)) { console.error(\"backup check failed:\", ok, pages); process.exit(1); }
      console.log(\"backup ok:\", out, \"pages=\" + pages);
    " "$DB" "$OUT"
    ls -1t "$DIR"/pre-deploy-*.db | tail -n +6 | xargs -r rm -f'
}

# The server reads apps/server/assets (PC admin kit) at runtime; dist alone is not enough.
sync_server_assets() {
  rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/assets/" "$REMOTE:$REMOTE_DIR/apps/server/assets/"
}

# Dependencies are not synced: stop when the lockfile differs from the one installed on the host.
check_remote_deps() {
  local local_hash remote_hash
  local_hash=$(shasum -a 256 "$ROOT_DIR/package-lock.json" | cut -d' ' -f1)
  remote_hash=$(ssh $SSH_OPTS "$REMOTE" "sha256sum $REMOTE_DIR/package-lock.json | cut -d' ' -f1")
  if [ "$local_hash" != "$remote_hash" ]; then
    echo "!! package-lock.json differs from the host's: sync package.json/package-lock.json and run npm ci on the host first." >&2
    exit 1
  fi
}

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
    check_remote_deps
    echo "==> [1/3] Building shared + server locally..."
    npm run build --workspace=packages/shared --silent
    npm run build --workspace=apps/server --silent
    echo "==> [2/3] Syncing shared + server dist via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
    sync_server_assets
    backup_remote_db
    echo "==> [3/3] Restarting persim-pm.service & verifying health..."
    ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health 2>/dev/null && exit 0; sleep 0.5; done; exit 1'
    echo ""
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
  --all|*)
    check_remote_deps
    echo "==> [1/3] Building shared, server, web locally..."
    npm run build --workspace=packages/shared --silent
    npm run build --workspace=apps/server --silent
    npm run build --workspace=apps/web --silent
    echo "==> [2/3] Syncing dist bundles via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    sync_server_assets
    backup_remote_db
    echo "==> [3/3] Restarting persim-pm.service & verifying health..."
    ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health 2>/dev/null && exit 0; sleep 0.5; done; exit 1'
    echo ""
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
esac

END_TS=$(date +%s)
echo "==> Done ($MODE) in $((END_TS - START_TS))s!"
