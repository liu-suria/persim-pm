import { rollingBackupsDirectory } from '../db/rolling-backup-layout.js';
/**
 * Production-ready Restore Drill CLI (runs directly with `node dist/cli/restore-drill.js` inside Docker).
 */
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listRollingBackups, runRestoreDrill } from '../db/maintenance.js';
import { resolveRuntimeConfig } from '../config/env.js';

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
  const dir = rollingBackupsDirectory(dbPath);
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
