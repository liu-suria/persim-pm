import type { DatabaseSync } from 'node:sqlite';

export function registerManualCleanup(db: DatabaseSync, kind: string, root: 'assets' | 'assets-private',
  path: string, source: string, reason: string) {
  db.prepare(`INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
    VALUES (?,?,?,?,?)`).run(kind, root, path, source, reason);
}

export function installManualCleanup(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS manual_cleanup_items (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, root TEXT NOT NULL, relative_path TEXT NOT NULL,
    source_id TEXT NOT NULL, reason TEXT NOT NULL, recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    disposition TEXT, resolved_at TEXT, resolved_by TEXT, note TEXT,
    UNIQUE(kind,root,relative_path,source_id));
    CREATE INDEX IF NOT EXISTS idx_manual_cleanup_pending ON manual_cleanup_items(disposition,id);
    CREATE TRIGGER IF NOT EXISTS manual_legacy_attachment AFTER INSERT ON work_order_attachments WHEN NEW.uploaded_by IS NULL
    BEGIN INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
      SELECT 'legacy_attachment',root,NEW.storage_path,NEW.id,'历史附件缺少上传人，保留文件并重新上传'
      FROM (SELECT 'assets' AS root UNION ALL SELECT 'assets-private'); END;
    CREATE TRIGGER IF NOT EXISTS refuse_unknown_attachment_claim BEFORE UPDATE OF work_order_id,uploaded_by ON work_order_attachments
      WHEN OLD.uploaded_by IS NULL AND OLD.work_order_id IS NULL AND (NEW.work_order_id IS NOT NULL OR NEW.uploaded_by IS NOT NULL)
      BEGIN SELECT RAISE(ABORT,'请重新上传该附件'); END;
    INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
      SELECT 'legacy_attachment',root,storage_path,id,'历史附件缺少上传人，保留文件并重新上传'
      FROM work_order_attachments CROSS JOIN (SELECT 'assets' AS root UNION ALL SELECT 'assets-private') WHERE uploaded_by IS NULL;
    INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
      SELECT 'purge','assets',slug || CASE WHEN page_id='' THEN '' ELSE '/pages/' || page_id END,
        page_id,'从旧目录清理队列转入人工核对' FROM pending_asset_purges;
    INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
      SELECT 'purge','assets-private',slug,'','从旧项目清理队列转入人工核对' FROM pending_asset_purges WHERE page_id='';
    DELETE FROM pending_asset_purges;
    INSERT OR IGNORE INTO manual_cleanup_items(kind,root,relative_path,source_id,reason)
      SELECT 'queued_attachment',root,storage_path,'','旧删除队列无法证明文件归属'
      FROM deleted_attachment_files CROSS JOIN (SELECT 'assets' AS root UNION ALL SELECT 'assets-private');
    DELETE FROM deleted_attachment_files;`);
}
