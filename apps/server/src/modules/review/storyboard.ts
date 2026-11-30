import type { DatabaseSync } from 'node:sqlite';
import type { Snapshot } from './snapshot-content.js';
import { projectReviewFlows } from '../flows/review-projection.js';
import { listProjectFlows, listProjectFlowBlueprints } from '../flows/service.js';

export function readReviewStoryboard(db: DatabaseSync, projectId: string, snapshot: Snapshot | undefined,
  scope: ReadonlySet<string> | null, pages?: ReadonlySet<string>) {
  if (snapshot) {
    const captured = snapshot.manifest.catalog?.storyboard;
    return captured ? projectReviewFlows(captured, scope, pages) : { requirementFlows: [], projectFlows: [] };
  }
  const options = { allowedRequirementIds: scope };
  return projectReviewFlows({
    requirementFlows: listProjectFlows(db, projectId, options),
    projectFlows: listProjectFlowBlueprints(db, projectId)
  }, scope, pages);
}
