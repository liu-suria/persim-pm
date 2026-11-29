import type { DatabaseSync } from 'node:sqlite';

export interface PublishedAcceptanceItem {
  id: string;
  title: string;
  givenText: string;
  whenText: string;
  thenText: string;
  status: string;
}

export function readAcceptanceItems(db: DatabaseSync, projectId: string, requirementId: string) {
  return db.prepare(`SELECT id,title,given_text AS givenText,when_text AS whenText,then_text AS thenText,
      status,verified_by AS verifiedBy,sort_order AS sortOrder,updated_at AS updatedAt
    FROM requirement_acceptance_items WHERE project_id=? AND requirement_id=?
    ORDER BY sort_order,created_at,id`).all(projectId, requirementId) as unknown as
    Array<PublishedAcceptanceItem & { verifiedBy: string; sortOrder: number; updatedAt: string }>;
}
