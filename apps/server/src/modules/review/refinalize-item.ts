import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { readLegacyPageSource } from '../drafts/legacy-page-source.js';
import { confirmMilestoneInTx } from '../drafts/milestones.js';
import type { SharedPackageFiles } from '../drafts/package-fingerprint.js';
import { readCurrentDraft, saveWorkingDraft } from '../drafts/service.js';
import { readHead } from '../prototype-v2/heads.js';
import { commitNewPageContent } from '../prototype-v2/new-page-content.js';

export interface RefinalizeReleaseItemInput {
  projectId: string;
  type: 'page' | 'requirement';
  id: string;
  note: string;
  actor: string;
  assetsRootDir: string;
  sharedFiles?: SharedPackageFiles;
  /** A requirement without a working draft restarts from its PRD text before its latest milestone. */
  preferPrdText?: boolean;
}

function latestMilestoneContent(db: DatabaseSync, projectId: string, entityType: string, entityId: string) {
  const row = db
    .prepare(
      `SELECT content FROM milestones WHERE project_id = ? AND entity_type = ? AND entity_id = ?
       ORDER BY version DESC LIMIT 1`
    )
    .get(projectId, entityType, entityId) as { content: string } | undefined;
  return row ? String(row.content) : null;
}

/**
 * Re-finalizes one release item (refreeze / confirm-pending) as a single unit: it runs in its own savepoint,
 * so a refusal anywhere (gate, freeze) leaves nothing of this item behind — no head, no milestone.
 *
 * A page is always frozen from a v2 head. A page without one is converted first, whatever legacy content it
 * still has: its legacy draft (row or page folder) is migration input, else its latest milestone, read with the
 * files the screen loads (readLegacyPageSource). A multi-screen or incomplete source is refused (409), HTML that
 * fails the atomic gate is refused (422); either way the page keeps no head. A PRD without a working draft gets
 * one back.
 */
export function refinalizeReleaseItem(db: DatabaseSync, input: RefinalizeReleaseItemInput) {
  return runTransaction(db, () => {
    const { projectId, id, note, actor, assetsRootDir } = input;
    const entityType = input.type === 'page' ? 'page_html' : 'requirement_prd';
    if (entityType === 'page_html') {
      if (!readHead(db, id)) {
        const legacy = readCurrentDraft(db, entityType, id, assetsRootDir)?.content;
        const html = legacy ?? latestMilestoneContent(db, projectId, entityType, id);
        // Blank legacy HTML with nothing else left still goes to the gate, which refuses it.
        const source = html === null ? undefined : (readLegacyPageSource(db, assetsRootDir, id) ?? { html, assets: undefined });
        if (source) {
          commitNewPageContent(db, {
            projectId, pageId: id, html: source.html, assets: source.assets, actor, origin: legacy === undefined ? 'restore' : 'migration',
            rejectedPrefix: '旧版页面转换为原子原型 v2 时未通过门禁，未重新定稿：'
          });
        }
      }
    } else if (!readCurrentDraft(db, entityType, id, assetsRootDir)) {
      let content: string | null = null;
      if (input.preferPrdText) {
        const row = db.prepare('SELECT prd_md FROM requirements WHERE id = ? AND project_id = ?').get(id, projectId) as
          | { prd_md: string | null }
          | undefined;
        if (typeof row?.prd_md === 'string') content = row.prd_md;
      }
      content ??= latestMilestoneContent(db, projectId, entityType, id);
      if (content !== null) saveWorkingDraft(db, { projectId, entityType, entityId: id, content, note, updatedBy: actor });
    }
    return confirmMilestoneInTx(
      db,
      { projectId, entityType, entityId: id, note, confirmedBy: actor, assetsRootDir },
      { skipAutoReleaseLog: true, sharedFiles: input.sharedFiles }
    );
  });
}
