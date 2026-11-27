import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { runTransaction } from './connection.js';

type Queue = 'deleted_attachment_files';

// Check ownership and unlink under the same writer lock, independently for each item.
export function drainCleanupQueue(db: DatabaseSync, table: Queue,
  dispose: (row: Record<string, SQLOutputValue>) => string | void, now = Date.now()) {
  const due = db.prepare(`SELECT rowid AS id FROM ${table} WHERE next_attempt_at<=? ORDER BY next_attempt_at,rowid LIMIT 100`).all(now);
  for (const { id } of due) {
    runTransaction(db, () => {
      const row = db.prepare(`SELECT * FROM ${table} WHERE rowid=? AND next_attempt_at<=?`).get(id, now);
      if (!row) return;
      try {
        const retained = dispose(row);
        if (retained) {
          db.prepare(`UPDATE ${table} SET last_error=?,next_attempt_at=?,attempts=0 WHERE rowid=?`).run(retained, now + 3600000, id);
        } else db.prepare(`DELETE FROM ${table} WHERE rowid=?`).run(id);
      } catch (error) {
        const attempts = Number(row.attempts) + 1;
        const delay = Math.min(3600000, 5000 * 2 ** Math.min(10, attempts - 1));
        db.prepare(`UPDATE ${table} SET attempts=?,last_error=?,next_attempt_at=? WHERE rowid=?`)
          .run(attempts, String(error).slice(0, 512), now + delay, id);
      }
    });
  }
}

export function cleanupQueueStatus(db: DatabaseSync) {
  const count = (table: Queue) => {
    const row = db.prepare(`SELECT count(*) AS pending,
    count(*) FILTER (WHERE attempts>0) AS failed, count(*) FILTER (WHERE last_error!='' AND attempts=0) AS retained,
    min(next_attempt_at) AS nextAttemptAt FROM ${table}`).get()!;
    const failure = db.prepare(`SELECT last_error FROM ${table} WHERE attempts>0 ORDER BY next_attempt_at DESC LIMIT 1`).get();
    return { pending: Number(row.pending), failed: Number(row.failed), retained: Number(row.retained),
      nextAttemptAt: row.nextAttemptAt === null ? null : Number(row.nextAttemptAt), lastError: failure ? String(failure.last_error) : null };
  };
  const manual = Number(db.prepare('SELECT count(*) n FROM manual_cleanup_items WHERE disposition IS NULL').get()!.n);
  return { assets: { pending: manual, failed: 0, retained: manual, nextAttemptAt: null, lastError: null },
    attachments: count('deleted_attachment_files') };
}
