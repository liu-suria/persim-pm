import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { confirmMilestoneInTx } from '../drafts/milestones.js';
import { readCurrentDraft, saveWorkingDraft } from '../drafts/service.js';

export interface RefinalizeReleaseItemInput {
  projectId: string;
  type: 'page' | 'requirement';
  id: string;
  note: string;
  actor: string;
}

/**
 * Re-finalizes one release item (refreeze / confirm-pending) as a single unit in its own savepoint, so a
 * refusal leaves nothing of this item behind. A page is frozen from its head package (finalizing refuses a
 * page without one). A PRD without a working draft gets one back from its latest milestone, since a
 * requirement keeps its PRD only in drafts and milestones.
 */
export function refinalizeReleaseItem(db: DatabaseSync, input: RefinalizeReleaseItemInput) {
  return runTransaction(db, () => {
    const { projectId, id, note, actor } = input;
    const entityType = input.type === 'page' ? 'page_html' : 'requirement_prd';
    if (entityType === 'requirement_prd' && !readCurrentDraft(db, entityType, id)) {
      const row = db
        .prepare(
          `SELECT content FROM milestones WHERE project_id = ? AND entity_type = ? AND entity_id = ?
           ORDER BY version DESC LIMIT 1`
        )
        .get(projectId, entityType, id) as { content: string } | undefined;
      if (row) saveWorkingDraft(db, { projectId, entityType, entityId: id, content: String(row.content), note, updatedBy: actor });
    }
    return confirmMilestoneInTx(db, { projectId, entityType, entityId: id, note, confirmedBy: actor }, { skipAutoReleaseLog: true });
  });
}
