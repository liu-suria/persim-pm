import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/ids.js';
import { getTableSql, hasColumn } from './migrations/helpers.js';

const SECURE_DELETE = ['OFF', 'ON', 'FAST'] as const;
/** Set while emptied token pages may still sit in the database file because no checkpoint has finished. */
const PENDING_KEY = 'guest_token_checkpoint_pending';

/** Whether a database still holds a full guest link token in the retired share_token column. */
export function holdsPlainGuestTokens(db: DatabaseSync): boolean {
  if (!hasColumn(db, 'guest_links', 'share_token')) return false;
  return Boolean(db.prepare('SELECT 1 FROM guest_links WHERE share_token IS NOT NULL LIMIT 1').get());
}

/** True while a scrub is waiting for a checkpoint to push the emptied pages over the old ones. */
export function guestTokenCheckpointPending(db: DatabaseSync): boolean {
  if (!getTableSql(db, 'persim_meta')) return false;
  return Boolean(db.prepare('SELECT 1 FROM persim_meta WHERE key=?').get(PENDING_KEY));
}

/**
 * Records the outcome of a full TRUNCATE checkpoint while a scrub is pending. A finished one (busy=0)
 * has written every emptied page into the database file and dropped the WAL, so the mark goes.
 */
export function noteGuestTokenCheckpoint(db: DatabaseSync, finished: boolean): void {
  if (!getTableSql(db, 'persim_meta')) return;
  if (finished) db.prepare('DELETE FROM persim_meta WHERE key=?').run(PENDING_KEY);
  else db.prepare('INSERT INTO persim_meta(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO NOTHING').run(PENDING_KEY, '1', nowIso());
}

/** Runs a TRUNCATE checkpoint; true only when it finished (no reader held the WAL). */
function checkpointFinished(db: DatabaseSync): boolean {
  try {
    const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy?: number } | undefined;
    return Number(row?.busy ?? 0) === 0;
  } catch {
    return false;
  }
}

/**
 * Owner decision 2026-12-04: a guest link is kept as its hash only. Releases before it stored the full
 * token in share_token, and a rolled-back release or a restored older backup can bring tokens back, so
 * every start (and every staged restore, which runs initSchema) empties the column with secure_delete
 * on. The text is gone from the file only once a checkpoint finishes: while a reader holds the WAL the
 * pending mark stays, and maintenance keeps checkpointing until one finishes. Returns links cleared.
 */
export function scrubRetiredGuestTokens(db: DatabaseSync): number {
  let cleared = 0;
  if (holdsPlainGuestTokens(db)) {
    const previous = Number((db.prepare('PRAGMA secure_delete').get() as { secure_delete: number }).secure_delete);
    db.exec('PRAGMA secure_delete = ON');
    try {
      cleared = Number(db.prepare('UPDATE guest_links SET share_token = NULL WHERE share_token IS NOT NULL').run().changes);
    } finally {
      db.exec(`PRAGMA secure_delete = ${SECURE_DELETE[previous] ?? 'OFF'}`);
    }
    noteGuestTokenCheckpoint(db, false);
  }
  if (guestTokenCheckpointPending(db)) noteGuestTokenCheckpoint(db, checkpointFinished(db));
  return cleared;
}
