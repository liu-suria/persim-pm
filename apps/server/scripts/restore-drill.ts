/**
 * Restore drill (v2.7.10): `npm run backup:drill -- [backup-file | backups-dir]`
 *
 * Defaults to the newest automatic backup next to DB_PATH (or apps/server/data/suria-v2.db).
 * Opens the backup read-only, runs PRAGMA quick_check and counts core tables. Exit code 1 when
 * the backup is missing or unusable — wire it into cron / CI to prove backups restore.
 */
import { statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRollingBackups, runRestoreDrill } from '../src/db/maintenance.js';

import { resolveRuntimeConfig } from '../src/config/env.js';

const arg = process.argv[2];
const dbPath = resolveRuntimeConfig().dbPath;

let target: string | undefined;
if (arg) {
  const p = resolve(arg);
  target = statSync(p, { throwIfNoEntry: false })?.isDirectory()
    ? (() => {
        const newest = listRollingBackups(p)[0];
        return newest ? join(p, newest.filename) : undefined;
      })()
    : p;
} else {
  const dir = join(dirname(resolve(dbPath)), 'backups');
  const newest = listRollingBackups(dir)[0];
  target = newest ? join(dir, newest.filename) : undefined;
}

if (!target) {
  console.error('[restore-drill] no backup found');
  process.exit(1);
}

const report = runRestoreDrill(target);
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error('[restore-drill] FAILED');
  process.exit(1);
}
console.log(
  '[restore-drill] OK — to restore: stop the server, restore this SQLite file (removing -wal/-shm), restore the sibling <db>.files directory (pages & assets), and restore .persim-secret (or PERSIM_SECRET), then start the server.'
);
