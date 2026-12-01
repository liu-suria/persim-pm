import type { DatabaseSync } from 'node:sqlite';
import { interruptActiveJobsInTx } from '../modules/jobs/service.js';
import { switchRestoreResources, reconcileRestoreResources } from './restore-switch.js';
import { rebuildPageSearchIndex } from './page-storage-index.js';

export function applyStagedDatabase(
  db: DatabaseSync,
  stagedPath: string,
  srcTables: string[],
  resources?: { dbPath: string; stagedFilesDir: string }
) {
  // Never revive ephemeral sessions, trash views, ops exchange grants, pairing grants, or OAuth tokens
  const EPHEMERAL_AUTH_TABLES = new Set([
    'sessions',
    'project_trash_views',
    'ops_exchange_codes',
    'device_pairing_requests',
    'device_pairing_reviews',
    'device_pairing_decisions',
    'oauth_codes',
    'oauth_tokens',
    'outbound_webhook_deliveries'
  ]);

  // Ordinary tables only: virtual tables (the FTS index) and their shadow tables are derived
  // data that SQLite forbids writing directly; they are rebuilt after the copy.
  const destTables = (
    db.prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{
      name: string;
    }>
  ).map((r) => r.name);
  const destTableSet = new Set(destTables);
  const sharedTables = srcTables.filter((t) => destTableSet.has(t) && !EPHEMERAL_AUTH_TABLES.has(t));
  const escapedStaged = stagedPath.replace(/'/g, "''");

  const prevFk =
    ((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined)?.foreign_keys ?? 1) === 1;
  const previousSync = Number(db.prepare('PRAGMA synchronous').get()?.synchronous ?? 1);

  let attached = false;
  let restoredTables = 0;

  try {
    db.exec('PRAGMA synchronous = FULL; PRAGMA foreign_keys = OFF');
    db.exec(`ATTACH DATABASE '${escapedStaged}' AS restore_src`);
    attached = true;

    db.exec('BEGIN IMMEDIATE');
    try {
      // Suspend application-owned triggers inside the transaction so replay never mutates restored rows
      const existingTriggers = db
        .prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL")
        .all() as Array<{ name: string; sql: string }>;
      for (const trig of existingTriggers) {
        db.exec(`DROP TRIGGER IF EXISTS main."${trig.name.replace(/"/g, '""')}"`);
      }

      // Capture live max member session_version BEFORE clearing tables so repeated restores of the same backup remain strictly monotonic
      let liveMaxSessionVer = 0;
      if (destTableSet.has('project_members')) {
        try {
          const row = db.prepare('SELECT COALESCE(MAX(session_version), 0) AS m FROM main.project_members').get() as
            { m?: number } | undefined;
          liveMaxSessionVer = Number(row?.m ?? 0);
        } catch {
          liveMaxSessionVer = 0;
        }
      }

      // Clear every destination table first to prevent stale orphan rows
      for (const table of destTables) {
        const safeTable = `"${table.replace(/"/g, '""')}"`;
        db.exec(`DELETE FROM main.${safeTable}`);
      }
      for (const table of sharedTables) {
        const safeTable = `"${table.replace(/"/g, '""')}"`;
        const destCols = (db.prepare(`PRAGMA main.table_info(${safeTable})`).all() as Array<{ name: string }>).map(
          (c) => c.name
        );
        const srcCols = new Set(
          (db.prepare(`PRAGMA restore_src.table_info(${safeTable})`).all() as Array<{ name: string }>).map(
            (c) => c.name
          )
        );
        const commonCols = destCols.filter((c) => srcCols.has(c));
        if (commonCols.length === 0) continue;
        const colList = commonCols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
        db.exec(`INSERT INTO main.${safeTable} (${colList}) SELECT ${colList} FROM restore_src.${safeTable}`);
        restoredTables++;
      }

      // Invalidate ALL pre-restore review member cookies (strictly monotonic even across repeated restores of the same backup)
      if (destTableSet.has('project_members')) {
        try {
          db.prepare('UPDATE main.project_members SET session_version = MAX(COALESCE(session_version, 0), ?) + 1').run(
            liveMaxSessionVer
          );
        } catch {
          // ignore if column absent in legacy schema
        }
      }
      // Mark any imported unfinished background jobs in `async_jobs` interrupted so snapshot publishing is never stranded
      if (destTableSet.has('async_jobs')) {
        try {
          interruptActiveJobsInTx(db, 'database_restored', '数据库恢复导致后台任务中断，请重新发起');
        } catch {
          // ignore
        }
      }

      rebuildPageSearchIndex(db);

      // Reinstall all triggers before committing
      for (const trig of existingTriggers) {
        db.exec(trig.sql);
      }

      const fkViolations = db.prepare('PRAGMA main.foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error(`备份数据存在 ${fkViolations.length} 条外键完整性冲突，已回滚恢复`);
      }
      if (resources) switchRestoreResources(db, resources.dbPath, resources.stagedFilesDir);
      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }
  } finally {
    if (attached) {
      try {
        db.exec('DETACH DATABASE restore_src');
      } catch {
        // ignore
      }
    }
    db.exec(`PRAGMA foreign_keys = ${prevFk ? 'ON' : 'OFF'}`);
    if (resources) reconcileRestoreResources(db, resources.dbPath);
    db.exec('PRAGMA synchronous = ' + previousSync);
  }

  return restoredTables;
}
