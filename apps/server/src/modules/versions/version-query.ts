import type { DatabaseSync } from 'node:sqlite';

export interface ProjectVersionRow {
  id: string;
  project_id: string;
  code: string;
  title: string;
  status: string;
  notes: string;
  planned_date: string | null;
  launchedDate: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// A confirmed instant takes precedence over a date-only report. local_date is the
// calendar date captured by the project at the time, independent of later zone edits.
export const versionLaunchDateSql = `(SELECT local_date FROM version_rollouts
  WHERE version_id=v.id ORDER BY kind, released_at, recorded_at, CASE WHEN kind='reported' THEN rowid END, id LIMIT 1)`;

export const selectVersionSql = `SELECT v.id,v.project_id,v.code,v.title,v.status,v.notes,v.planned_date,
  v.sort_order,v.created_at,v.updated_at,${versionLaunchDateSql} AS launchedDate FROM project_versions v`;

export function listProjectVersionsWithBindings(db: DatabaseSync, projectId: string) {
  const rows = db
    .prepare(
      `${selectVersionSql}
       WHERE project_id = ?
       ORDER BY sort_order DESC, created_at DESC`
    )
    .all(projectId) as unknown as ProjectVersionRow[];

  const bindings = db
    .prepare(
      `SELECT pvr.version_id, pvr.requirement_id
       FROM project_version_requirements pvr
       JOIN project_versions pv ON pv.id = pvr.version_id
       JOIN requirements r ON r.id = pvr.requirement_id AND r.project_id = pv.project_id
       WHERE pv.project_id = ?`
    )
    .all(projectId) as Array<{ version_id: string; requirement_id: string }>;

  const reqsByVersion = new Map<string, string[]>();
  for (const b of bindings) {
    const arr = reqsByVersion.get(b.version_id) ?? [];
    arr.push(b.requirement_id);
    reqsByVersion.set(b.version_id, arr);
  }

  return rows.map(r => ({
    id: r.id,
    projectId: r.project_id,
    code: r.code,
    title: r.title,
    status: r.status,
    notes: r.notes,
    plannedDate: r.planned_date,
    launchedDate: r.launchedDate,
    sortOrder: Number(r.sort_order ?? 0),
    requirementIds: reqsByVersion.get(r.id) ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}
