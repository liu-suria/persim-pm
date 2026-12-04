import { sha256 } from '../../utils/ids.js';
import type { DatabaseSync } from 'node:sqlite';
import { liveProjectSql, projectScopeSql } from '../auth/project-scope.js';
import type { MilestoneItem } from '@persim/shared';

export interface MilestoneWithContent extends MilestoneItem {
  content: string;
  /** v2.7.14: true when the draft matched the latest milestone and no new version was created. */
  reused?: boolean;
}
const columns = `id,project_id AS projectId,entity_type AS entityType,entity_id AS entityId,
  version,label,note,content_hash AS contentHash,confirmed_by AS confirmedBy,confirmed_at AS confirmedAt,content`;

function projectMilestone(row: MilestoneWithContent): MilestoneWithContent {
  return { ...row, version: Number(row.version), contentHash: row.contentHash || sha256(row.content) };
}

/** Load the immutable row selected by the write transaction's reuse decision. */
export function readMilestone(db: DatabaseSync, id: string): MilestoneWithContent {
  const row = db.prepare(`SELECT ${columns} FROM milestones WHERE id=?`).get(id) as unknown as MilestoneWithContent;
  return projectMilestone(row);
}

/** Current work lists exclude milestones whose owning project, requirement or page was retired. */
export const liveMilestoneOwnerSql = `EXISTS (SELECT 1 FROM projects p WHERE p.id=m.project_id AND p.deleted_at IS NULL)
  AND (m.entity_type!='requirement_prd' OR EXISTS (SELECT 1 FROM requirements r
    WHERE r.project_id=m.project_id AND r.id=m.entity_id AND r.deleted_at IS NULL))
  AND (m.entity_type!='page_html' OR EXISTS (SELECT 1 FROM pages pg JOIN requirements r ON r.id=pg.requirement_id
    WHERE pg.id=m.entity_id AND pg.project_id=m.project_id AND r.project_id=m.project_id AND pg.deleted_at IS NULL AND r.deleted_at IS NULL))`;

export function listMilestones(
  db: DatabaseSync,
  filters: { projectId?: string; entityType?: string; entityId?: string; scope?: Set<string> }
): MilestoneWithContent[] {
  const clauses: string[] = [];
  const params: Array<string> = [];

  clauses.push(liveMilestoneOwnerSql);
  const scope = projectScopeSql(filters.scope, 'project_id');
  clauses.push(scope.sql, liveProjectSql('project_id'));
  params.push(...scope.params);
  if (filters.projectId) {
    clauses.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.entityType) {
    clauses.push('entity_type = ?');
    params.push(filters.entityType);
  }
  if (filters.entityId) {
    clauses.push('entity_id = ?');
    params.push(filters.entityId);
  }

  const rows = db
    .prepare(
      `SELECT ${columns} FROM milestones m WHERE ${clauses.join(' AND ')}
    ORDER BY confirmed_at DESC,version DESC`
    )
    .all(...params) as unknown as MilestoneWithContent[];
  return rows.map(projectMilestone);
}
