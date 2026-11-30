import type { DatabaseSync } from 'node:sqlite';
import type { Snapshot } from './snapshot-content.js';
import { projectReviewFlows } from '../flows/review-projection.js';
import { listProjectFlows, listProjectFlowBlueprints } from '../flows/service.js';

export function readReviewStoryboard(db: DatabaseSync, projectId: string, snapshot: Snapshot | undefined,
  scope: ReadonlySet<string> | null, pages?: ReadonlySet<string>) {
  if (snapshot) {
    const captured = snapshot.manifest.catalog?.storyboard;
    if (!captured) return { requirementFlows: [], projectFlows: [] };
    const projected = projectReviewFlows(captured, scope, pages);
    if (projected.requirementFlows.length > 0) {
      const liveRows = db
        .prepare('SELECT id, review_status FROM requirement_flows WHERE project_id = ?')
        .all(projectId) as Array<{ id: string; review_status?: string }>;
      const liveMap = new Map(liveRows.map(r => [r.id, r.review_status || 'ready']));
      projected.requirementFlows = projected.requirementFlows.map(fl => ({
        ...fl,
        reviewStatus: liveMap.get(fl.id) ?? fl.reviewStatus ?? 'ready'
      }));
    }
    return projected;
  }
  const options = { allowedRequirementIds: scope };
  return projectReviewFlows({
    requirementFlows: listProjectFlows(db, projectId, options),
    projectFlows: listProjectFlowBlueprints(db, projectId)
  }, scope, pages);
}
