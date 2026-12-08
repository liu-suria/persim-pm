import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../src/db/connection.js';
import { confirmMilestoneInTx } from '../../src/modules/drafts/milestones.js';
import { readEditableDraft, saveWorkingDraft } from '../../src/modules/drafts/service.js';
import { resolveAssetsRootDir } from '../../src/utils/assets-root.js';
import { saveAtomicPage } from './atomic-page.js';

/** Give catalog/permissions fixtures a real release baseline, including file-backed pages. */
export function confirmReleaseFixture(app: FastifyInstance, projectId: string) {
  const db = app.db;
  const assetsRootDir = resolveAssetsRootDir(db.location());
  for (const [table, entityType] of [['requirements', 'requirement_prd'], ['pages', 'page_html']] as const) {
    for (const row of db.prepare('SELECT id,title FROM ' + table + ' WHERE project_id=? AND deleted_at IS NULL').all(projectId)) {
      const entityId = String(row.id);
      if (!readEditableDraft(db, entityType, entityId, assetsRootDir).current) {
        const existing = db.prepare('SELECT content FROM milestones WHERE entity_type=? AND entity_id=? ORDER BY version DESC LIMIT 1').get(entityType, entityId);
        const content = String(existing?.content ?? row.title);
        // Page content is atomic v2 only.
        if (entityType === 'page_html') saveAtomicPage(db, entityId, content);
        else saveWorkingDraft(db, {projectId, entityType, entityId, content});
      }
      runTransaction(db, () => confirmMilestoneInTx(db, {projectId, entityType, entityId, assetsRootDir}, {skipAutoReleaseLog:true}));
    }
  }
}
