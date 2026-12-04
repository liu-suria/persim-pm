import type { DatabaseSync } from 'node:sqlite';
import { MEMBER_SCOPE_TYPES, memberRoleEnabled } from './permissions.js';

interface AvailableMember {
  id: string;
  role: string;
  scope_type: string;
  scope_ids_json: string;
  can_view_prd: number;
}

/** The same live account, role and scope checks apply to a signed session and a notification recipient. */
export function availableProjectMembers(
  db: DatabaseSync, projectId: string, options: { id?: string; sessionVersion?: number; allowInactiveProject?: boolean } = {}
): AvailableMember[] {
  const conditions = ['m.project_id = ?', 'm.enabled = 1'];
  const params: Array<string | number> = [projectId];
  if (!options.allowInactiveProject) {
    conditions.push("EXISTS (SELECT 1 FROM projects p WHERE p.id=m.project_id AND p.deleted_at IS NULL AND p.status='active')");
  }
  if (options.id !== undefined) {
    conditions.push('m.id = ?');
    params.push(options.id);
  }
  if (options.sessionVersion !== undefined) {
    conditions.push('m.session_version = ?');
    params.push(options.sessionVersion);
  }
  const rows = db.prepare(`SELECT m.id, m.role, m.scope_type, m.scope_ids_json, m.can_view_prd
    FROM project_members m WHERE ${conditions.join(' AND ')}`).all(...params) as unknown as AvailableMember[];
  return rows.filter(row => MEMBER_SCOPE_TYPES.some(type => type === row.scope_type) && memberRoleEnabled(db, projectId, row.role));
}
