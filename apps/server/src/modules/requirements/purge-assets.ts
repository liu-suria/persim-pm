import type { DatabaseSync } from 'node:sqlite';
import { registerManualCleanup } from '../../db/manual-cleanup.js';

/** A purged project's private attachment folder is left for manual review (page content lives in the database). */
export function recordPurgedDirectory(db: DatabaseSync, projectId: string, slug: string) {
  registerManualCleanup(db, 'purge', 'assets-private', slug, projectId, '项目已彻底删除，附件目录待人工核对');
}

export function collectUnreferencedData(db: DatabaseSync) {
  db.exec(`DELETE FROM review_content_blobs WHERE NOT EXISTS (
    SELECT 1 FROM review_snapshot_files f WHERE f.hash=review_content_blobs.hash);
    DELETE FROM runtime_revisions WHERE substr(key,1,instr(key,':')-1) IN ('page_links','page_flow_rules','page_notifications','review_storyboard')
    AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=substr(key,instr(key,':')+1))`);
}
