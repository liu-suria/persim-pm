import { rollingBackupsDirectory } from './rolling-backup-layout.js';
import { reconcileRestoreResources } from './restore-switch.js';
import { existsSync } from 'node:fs';
import { privateDirectory, privateFile, protectBackupDirectory } from './private-storage.js';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    privateDirectory(dirname(dbPath));
    privateFile(dbPath, true);
    protectBackupDirectory(rollingBackupsDirectory(dbPath));
    for (const ext of ['-wal','-shm','-journal']) if (existsSync(dbPath + ext)) privateFile(dbPath + ext);
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16384;
    PRAGMA mmap_size = 67108864;
  `);
  if (dbPath !== ':memory:') {
    try { reconcileRestoreResources(db,dbPath); } catch (err) { db.close(); throw err; }
  }
  return db;
}

const transactionEffects = new WeakMap<DatabaseSync, {
  committed: Array<() => void>;
  finished: Array<() => void>;
}>();

/** External delivery must see the state committed by the enclosing command or batch. */
export function afterCommit(db: DatabaseSync, effect: () => void) {
  const pending = transactionEffects.get(db)?.committed;
  if (pending) pending.push(effect);
  else effect();
}

/** Runs once the enclosing transaction has ended, committed or rolled back (e.g. a refusal audit). */
export function afterTransaction(db: DatabaseSync, effect: () => void) {
  const pending = transactionEffects.get(db)?.finished;
  if (pending) pending.push(effect);
  else effect();
}

export function runTransaction<T>(db: DatabaseSync, fn: () => T, beforeRollback?: () => void): T {
  db.exec('BEGIN IMMEDIATE');
  const committed: Array<() => void> = [];
  const finished: Array<() => void> = [];
  transactionEffects.set(db, { committed, finished });
  let result: T;
  try {
    result = fn();
    db.exec('COMMIT');
  } catch (err) {
    try {
      beforeRollback?.();
    } finally {
      try {
        if (db.isTransaction) db.exec('ROLLBACK');
      } catch {
        // ignore rollback errors if connection already rolled back
      }
    }
    throw err;
  } finally {
    transactionEffects.delete(db);
    for (const effect of finished) {
      try {
        effect();
      } catch (error) {
        process.emitWarning('事务结束后的记录写入失败：' + String(error));
      }
    }
  }
  for (const effect of committed) effect();
  return result;
}

export function getJournalMode(db: DatabaseSync): string {
  const row = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
  return String(row?.journal_mode ?? '').toLowerCase();
}

export function getForeignKeysEnabled(db: DatabaseSync): boolean {
  const row = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
  return Number(row?.foreign_keys ?? 0) === 1;
}

/**
 * Ordinary tables of a database (main schema or an attached one). Virtual tables such as the
 * page search index, and their shadow tables, are derived data: they are rebuilt, never copied
 * or required from a backup.
 */
export function listTables(db: DatabaseSync, schema = 'main'): string[] {
  const rows = db
    .prepare("SELECT name FROM pragma_table_list WHERE schema = ? AND type = 'table' AND substr(name, 1, 7) <> 'sqlite_' ORDER BY name")
    .all(schema) as Array<{ name: string }>;
  return rows.map(r => r.name);
}
