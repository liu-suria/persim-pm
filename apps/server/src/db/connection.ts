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

interface TransactionFrame {
  committed: Array<() => void>;
  finished: Array<() => void>;
}

/** Effect frames of the open transaction: [0] is the outermost, the last is the innermost savepoint. */
const transactionEffects = new WeakMap<DatabaseSync, TransactionFrame[]>();
let savepointSequence = 0;

function innermostFrame(db: DatabaseSync): TransactionFrame | undefined {
  const frames = transactionEffects.get(db);
  return frames?.[frames.length - 1];
}

/** External delivery must see the state committed by the enclosing command or batch. */
export function afterCommit(db: DatabaseSync, effect: () => void) {
  const pending = innermostFrame(db)?.committed;
  if (pending) pending.push(effect);
  else if (db.isTransaction) throw new Error(UNTRACKED_TRANSACTION);
  else effect();
}

/** Runs once the enclosing transaction has ended, committed or rolled back (e.g. a refusal audit). */
export function afterTransaction(db: DatabaseSync, effect: () => void) {
  const pending = innermostFrame(db)?.finished;
  if (pending) pending.push(effect);
  else if (db.isTransaction) throw new Error(UNTRACKED_TRANSACTION);
  else effect();
}

/**
 * A transaction opened by hand (BEGIN outside runTransaction) can still roll back after any
 * savepoint inside it is released, so effects cannot be timed against its end: registering one
 * there is refused instead of running too early.
 */
const UNTRACKED_TRANSACTION = '事务由调用方手动开启，无法确定何时提交：请改用 runTransaction 包住整个事务';

function runFinished(finished: Array<() => void>) {
  for (const effect of finished) {
    try {
      effect();
    } catch (error) {
      process.emitWarning('事务结束后的记录写入失败：' + String(error));
    }
  }
}

/**
 * Runs fn atomically. Called inside an open transaction it becomes a savepoint: its writes and
 * afterCommit effects are dropped if it throws, otherwise they join the enclosing transaction and
 * the effects run only after the outermost COMMIT. afterTransaction effects always wait for the
 * outermost transaction to end.
 */
export function runTransaction<T>(db: DatabaseSync, fn: () => T, beforeRollback?: () => void): T {
  if (db.isTransaction) return runSavepoint(db, fn, beforeRollback);
  db.exec('BEGIN IMMEDIATE');
  const frame: TransactionFrame = { committed: [], finished: [] };
  transactionEffects.set(db, [frame]);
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
    runFinished(frame.finished);
  }
  for (const effect of frame.committed) effect();
  return result;
}

function runSavepoint<T>(db: DatabaseSync, fn: () => T, beforeRollback?: () => void): T {
  const name = `persim_sp_${++savepointSequence}`;
  db.exec(`SAVEPOINT ${name}`);
  // Inside a transaction opened by hand there are no effect frames; afterCommit/afterTransaction
  // then refuse, because releasing this savepoint is not the commit.
  const frames = transactionEffects.get(db);
  const frame: TransactionFrame = { committed: [], finished: [] };
  frames?.push(frame);
  let result: T;
  let ok = false;
  try {
    result = fn();
    db.exec(`RELEASE ${name}`);
    ok = true;
  } catch (err) {
    try {
      beforeRollback?.();
    } finally {
      try {
        if (db.isTransaction) {
          db.exec(`ROLLBACK TO ${name}`);
          db.exec(`RELEASE ${name}`);
        }
      } catch {
        // the enclosing transaction may already have been rolled back by SQLite
      }
    }
    throw err;
  } finally {
    if (frames) {
      frames.pop();
      const parent = frames[frames.length - 1];
      parent.finished.push(...frame.finished);
      if (ok) parent.committed.push(...frame.committed);
    }
  }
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
