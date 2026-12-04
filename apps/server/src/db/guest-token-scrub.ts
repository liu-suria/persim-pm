import type { DatabaseSync } from 'node:sqlite';
import { hasColumn } from './migrations/helpers.js';

const SECURE_DELETE = ['OFF', 'ON', 'FAST'] as const;

/** Whether a database still holds a full guest link token in the retired share_token column. */
export function holdsPlainGuestTokens(db: DatabaseSync): boolean {
  if (!hasColumn(db, 'guest_links', 'share_token')) return false;
  return Boolean(db.prepare('SELECT 1 FROM guest_links WHERE share_token IS NOT NULL LIMIT 1').get());
}

/**
 * Owner decision 2026-12-04: a guest link is kept as its hash only. Releases before it stored the full
 * token in share_token, and a rolled-back release or a restored older backup can bring tokens back, so
 * every start (and every staged restore, which runs initSchema) empties the column. Overwritten pages
 * are zeroed (secure_delete) and the WAL is folded back so the text does not linger in either file.
 * Returns how many links were cleared.
 */
export function scrubRetiredGuestTokens(db: DatabaseSync): number {
  if (!holdsPlainGuestTokens(db)) return 0;
  const previous = Number((db.prepare('PRAGMA secure_delete').get() as { secure_delete: number }).secure_delete);
  db.exec('PRAGMA secure_delete = ON');
  let cleared: number;
  try {
    cleared = Number(db.prepare('UPDATE guest_links SET share_token = NULL WHERE share_token IS NOT NULL').run().changes);
  } finally {
    db.exec(`PRAGMA secure_delete = ${SECURE_DELETE[previous] ?? 'OFF'}`);
  }
  try {
    db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  } catch {
    // Not in WAL mode, or a reader holds the WAL: the next maintenance checkpoint folds it back.
  }
  return cleared;
}
