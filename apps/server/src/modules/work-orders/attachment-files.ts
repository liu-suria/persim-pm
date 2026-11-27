import { drainCleanupQueue } from '../../db/cleanup-queue.js';
import { realpathSync, unlinkSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

function removeStoredFile(root: string, stored: string) {
  const file = resolve(root, stored);
  try {
    if (!realpathSync(dirname(file)).startsWith(realpathSync(root) + sep)) throw new Error('附件目录无效');
    unlinkSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

// The delete trigger also covers cascades. A failed unlink stays queued for the next maintenance run.
export function removeDeletedAttachmentFiles(db: DatabaseSync, assetsRoot: string) {
  drainCleanupQueue(db, 'deleted_attachment_files', row => {
    const stored = String(row.storage_path);
    // A later deletion of the last owner will enqueue this path again.
    if (db.prepare('SELECT 1 FROM work_order_attachments WHERE storage_path=? LIMIT 1').get(stored)) return;
    if (db.prepare(`SELECT 1 FROM manual_cleanup_items WHERE relative_path=?
      OR (kind='purge' AND instr(?,relative_path||'/')=1) LIMIT 1`).get(stored,stored)) return;
    if (!/^[\w-]+\/work-order-attachments\/[^/\\]+$/.test(stored) || ['.', '..'].includes(stored.split('/').pop()!))
      throw new Error('附件存储路径无效');
    removeStoredFile(assetsRoot + '-private', stored);
    removeStoredFile(assetsRoot, stored);
  });
}

export function cleanExpiredAttachments(db: DatabaseSync, assetsRoot: string, now = Date.now()) {
  db.prepare(`DELETE FROM work_order_attachments WHERE work_order_id IS NULL AND uploaded_by IS NOT NULL AND created_at < ?`)
    .run(new Date(now - 24 * 60 * 60 * 1000).toISOString());
  removeDeletedAttachmentFiles(db, assetsRoot);
}
