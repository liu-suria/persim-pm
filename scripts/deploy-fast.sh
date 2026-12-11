#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSH_KEY="${PERSIM_SSH_KEY:-$HOME/.ssh/suria-pm-deploy-ed25519}"
REMOTE="${PERSIM_REMOTE:-root@persim.shual.cn}"
REMOTE_DIR="${PERSIM_REMOTE_DIR:-/opt/persim-pm}"
SSH_OPTS="-i $SSH_KEY -o StrictHostKeyChecking=accept-new"
RSYNC_OPTS_BASE="-rlzt --no-owner --no-group --chmod=Du=rwx,Dg=rx,Do=rx,Fu=rw,Fg=r,Fo=r"
RSYNC_OPTS="$RSYNC_OPTS_BASE --delete"

# Before anything on the host changes: migrations run on start, so take a hot copy of the database the
# service actually uses (PERSIM_DB_PATH from its env file), integrity-check it, and stop if anything fails.
# The copy is written under a temporary name and only renamed once verified; only verified
# pre-deploy-<14 digits>.db files are rotated (newest 3 kept), never other backups in that folder.
backup_remote_db() {
  echo "==> Backing up the live database before deploying..."
  ssh $SSH_OPTS "$REMOTE" "REMOTE_DIR=$(printf %q "$REMOTE_DIR") bash -s" <<'REMOTE_EOF'
set -euo pipefail
cd "$REMOTE_DIR"
DB=$(sed -n 's/^PERSIM_DB_PATH=//p' .env.systemd 2>/dev/null | tail -n 1)
if [ -z "$DB" ]; then
  if [ ! -e "$REMOTE_DIR/apps/server/data/persim.db" ] && [ -e "$REMOTE_DIR/apps/server/data/suria-v2.db" ]; then
    DB="$REMOTE_DIR/apps/server/data/suria-v2.db"
  else
    DB="$REMOTE_DIR/apps/server/data/persim.db"
  fi
fi
case "$DB" in /*) ;; *) DB="$REMOTE_DIR/$DB" ;; esac
[ -s "$DB" ] || { echo "!! database not found at $DB" >&2; exit 1; }
DIR="$(dirname "$DB")/backups"; mkdir -p "$DIR"
# The copy holds the main file plus whatever the WAL has not checkpointed yet; keep twice that free.
wal=0; [ -f "$DB-wal" ] && wal=$(stat -c %s "$DB-wal")
need=$(( ($(stat -c %s "$DB") + wal) * 2 / 1024 )); free=$(df -Pk "$DIR" | awk 'NR==2 {print $4}')
[ "$free" -gt "$need" ] || { echo "!! not enough disk for a backup: ${free}K free, ${need}K needed" >&2; exit 1; }
OUT="$DIR/pre-deploy-$(date +%Y%m%d%H%M%S).db"; TMP="$OUT.tmp"
trap 'rm -f "$TMP"' EXIT
/opt/node24/bin/node - "$DB" "$TMP" <<'NODE_EOF'
const { DatabaseSync } = require('node:sqlite');
const [db, out] = process.argv.slice(2);
const src = new DatabaseSync(db, { readOnly: true });
src.exec('PRAGMA busy_timeout = 10000');
src.prepare('VACUUM INTO ?').run(out);
src.close();
const copy = new DatabaseSync(out, { readOnly: true });
const ok = copy.prepare('PRAGMA integrity_check').get().integrity_check;
copy.close();
if (ok !== 'ok') { console.error('backup check failed:', ok); process.exit(1); }
NODE_EOF
mv "$TMP" "$OUT"
echo "backup ok: $OUT"
find "$DIR" -maxdepth 1 -type f -name 'pre-deploy-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9].db' | sort -r | tail -n +4 | while IFS= read -r old; do rm -f -- "$old"; done
REMOTE_EOF
}

# The server reads the PC admin kit (apps/server/assets/desktop-admin) at runtime; dist alone is not enough.
# Only that folder is mirrored, so nothing else under the host's apps/server/assets is touched.
sync_server_assets() {
  ssh $SSH_OPTS "$REMOTE" "mkdir -p $(printf %q "$REMOTE_DIR/apps/server/assets")"
  rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/assets/desktop-admin/" "$REMOTE:$REMOTE_DIR/apps/server/assets/desktop-admin/"
}

# Dependencies are not synced: stop when the host's lockfile differs from ours, or when its last
# npm install did not finish after that lockfile was written (node_modules/.package-lock.json is older).
check_remote_deps() {
  local local_hash remote_state rdir
  rdir=$(printf %q "$REMOTE_DIR")
  local_hash=$(shasum -a 256 "$ROOT_DIR/package-lock.json" | cut -d' ' -f1)
  remote_state=$(ssh $SSH_OPTS "$REMOTE" "cd $rdir && sha256sum package-lock.json | cut -d' ' -f1 && { [ node_modules/.package-lock.json -nt package-lock.json ] && echo installed || echo stale; }")
  if [ "$remote_state" != "$local_hash"$'\n'"installed" ]; then
    echo "!! host dependencies do not match package-lock.json: sync package.json/package-lock.json and run npm ci on the host first." >&2
    exit 1
  fi
}

MODE="${1:---all}"
START_TS=$(date +%s)
cd "$ROOT_DIR"

case "$MODE" in
  --web)
    echo "==> [1/3] Building shared + web locally..."
    npm --workspace=@persim/shared run build --silent
    npm --workspace=@persim/web run build --silent
    echo "==> [2/3] Syncing web dist via rsync (preserving old assets until verified)..."
    rsync $RSYNC_OPTS_BASE -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    echo "==> [3/3] Checking live endpoints & pruning stale web assets..."
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    ;;
  --server)
    check_remote_deps
    echo "==> [1/3] Building shared + server locally..."
    npm run build --workspace=packages/shared --silent
    npm run build --workspace=apps/server --silent
    backup_remote_db
    echo "==> [2/3] Syncing shared + server dist via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
    sync_server_assets
    echo "==> [3/3] Restarting persim-pm.service & verifying health..."
    ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health 2>/dev/null && exit 0; sleep 0.5; done; exit 1'
    echo ""
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
  --all)
    check_remote_deps
    echo "==> [1/3] Building shared, server, web locally..."
    npm run build --workspace=packages/shared --silent
    npm run build --workspace=apps/server --silent
    npm run build --workspace=apps/web --silent
    backup_remote_db
    echo "==> [2/3] Syncing dist bundles via rsync..."
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/packages/shared/dist/" "$REMOTE:$REMOTE_DIR/packages/shared/dist/"
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/server/dist/" "$REMOTE:$REMOTE_DIR/apps/server/dist/"
    rsync $RSYNC_OPTS_BASE -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    sync_server_assets
    echo "==> [3/3] Restarting persim-pm.service & verifying health..."
    ssh $SSH_OPTS "$REMOTE" 'systemctl restart persim-pm && for i in $(seq 1 20); do curl -fsS http://127.0.0.1:4201/api/health 2>/dev/null && exit 0; sleep 0.5; done; exit 1'
    echo ""
    rsync $RSYNC_OPTS -e "ssh $SSH_OPTS" "$ROOT_DIR/apps/web/dist/" "$REMOTE:$REMOTE_DIR/apps/web/dist/"
    curl -fsS -o /dev/null -w "persim.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://persim.shual.cn/api/health
    curl -fsS -o /dev/null -w "gome.shual.cn HTTP %{http_code} (%{time_total}s)\n" https://gome.shual.cn/
    ;;
  *)
    echo "Unknown mode: $MODE (expected --web, --server, or --all)" >&2
    exit 1
    ;;
esac

END_TS=$(date +%s)
echo "==> Done ($MODE) in $((END_TS - START_TS))s!"
