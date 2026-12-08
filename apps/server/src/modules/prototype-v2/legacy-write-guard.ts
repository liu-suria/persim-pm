import type { DatabaseSync } from 'node:sqlite';
import { afterTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { logAudit } from '../../utils/crypto.js';
import { readHead } from './heads.js';

const LEGACY_WRITE_ON_V2_PAGE = 'LEGACY_WRITE_ON_V2_PAGE';

/**
 * A page with a v2 head is read only from its atomic package; a legacy draft row or page folder
 * written for it would be silently ignored. Refuse instead, and keep the refusal audit even when
 * the command that tried the write rolls back.
 */
function rejectLegacyPageWrite(db: DatabaseSync, projectId: string, pageId: string, actor?: string): never {
  afterTransaction(db, () =>
    logAudit(db, { projectId, actor, action: 'legacy.write.rejected', entityType: 'page_html', entityId: pageId })
  );
  throw new CommandError(
    '该页面已切换到原子原型 v2，旧版草稿保存/恢复/文件写入不会生效，已拒绝；请通过原子原型（save_page_draft 提交单一 index.html）修改。',
    409,
    LEGACY_WRITE_ON_V2_PAGE
  );
}

/** Check the destination under the same writer lock as the draft or file mutation. */
export function assertLegacyPageWritable(db: DatabaseSync, pageId: string, actor?: string): void {
  const head = readHead(db, pageId);
  if (head) rejectLegacyPageWrite(db, head.project_id, pageId, actor);
}
