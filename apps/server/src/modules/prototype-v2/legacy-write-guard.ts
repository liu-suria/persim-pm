import type { DatabaseSync } from 'node:sqlite';
import { afterTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { logAudit } from '../../utils/crypto.js';

const LEGACY_WRITE_ON_V2_PAGE = 'LEGACY_WRITE_ON_V2_PAGE';

/**
 * Prototypes are atomic v2 only: page content lives in page_heads + sealed page_packages. A legacy
 * page_html draft row or page folder is never written again, for any page, with or without a head
 * (old rows stay readable as migration input). Refuse, and keep the refusal audit even when the
 * command that tried the write rolls back.
 */
export function rejectLegacyPageWrite(db: DatabaseSync, pageId: string, actor?: string): never {
  const page = db.prepare('SELECT project_id FROM pages WHERE id = ?').get(pageId) as { project_id: string } | undefined;
  if (page) {
    afterTransaction(db, () =>
      logAudit(db, { projectId: page.project_id, actor, action: 'legacy.write.rejected', entityType: 'page_html', entityId: pageId })
    );
  }
  throw new CommandError(
    '原型只支持原子原型 v2，旧版草稿保存/恢复/页面文件写入已停用，已拒绝；请通过原子原型（save_page_draft 提交单一 index.html）修改页面。',
    409,
    LEGACY_WRITE_ON_V2_PAGE
  );
}
