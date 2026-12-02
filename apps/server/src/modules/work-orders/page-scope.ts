import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../../utils/ids.js';
import { type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

export function pageScope(db: DatabaseSync, wo: WorkOrderRow) {
  const pages = db.prepare(`SELECT id, code, title FROM pages WHERE project_id = ? AND requirement_id = ?
    AND deleted_at IS NULL AND review_status != 'deprecated' ORDER BY id`).all(wo.project_id, wo.requirement_id) as Array<{
      id: string; code: string; title: string;
    }>;
  const scopeRevision = sha256(JSON.stringify([wo.requirement_id, pages.map(p => p.id)]));
  return { pages, scopeRevision };
}
