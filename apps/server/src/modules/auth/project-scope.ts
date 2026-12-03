import { resolveAnyProject } from '../../utils/primitives.js';
import type { DatabaseSync } from 'node:sqlite';
import { CommandError } from '../../utils/command.js';

export type ProjectScopeMode = 'all' | 'selected';

/** Only an explicit all grant (or admin role) is unrestricted. Missing accounts fail closed. */
export function getWorkbenchProjectScope(
  db: DatabaseSync,
  user: { id: string; role: string }
): Set<string> | null {
  if (user.role === 'admin') return null;
  const row = db.prepare('SELECT project_scope_mode FROM users WHERE id = ?').get(user.id);
  return row?.project_scope_mode === 'all' ? null : new Set(listUserProjectIds(db, user.id));
}

export function assertWorkbenchProjectAccess(scope: Set<string> | undefined, projectId: string): void {
  if (scope && !scope.has(projectId)) {
    throw new CommandError('当前账号无权访问该项目', 403);
  }
}

/** Bind the authorized ids once, including the empty set. Apply before pagination and counts. */
export function projectScopeSql(scope: Set<string> | undefined, column: string, includeGlobal = false) {
  if (!scope) return { sql: '1', params: [] };
  const selected = `${column} IN (SELECT value FROM json_each(?))`;
  return { sql: includeGlobal ? `(${column} IS NULL OR ${selected})` : selected, params: [JSON.stringify([...scope])] };
}

/**
 * Keeps rows whose project is not in the trash; rows owned by no project stay. Lists and bulk
 * actions that span projects use it, because a trashed project answers as missing (ADR-020).
 */
export function liveProjectSql(column: string): string {
  return `(${column} IS NULL OR EXISTS (SELECT 1 FROM projects lp WHERE lp.id = ${column} AND lp.deleted_at IS NULL))`;
}

export function listUserProjectIds(db: DatabaseSync, userId: string): string[] {
  return (
    db.prepare('SELECT project_id FROM workbench_user_projects WHERE user_id = ? AND project_id IS NOT NULL ORDER BY created_at').all(userId) as Array<{
      project_id: string;
    }>
  ).map(r => r.project_id);
}

export function setUserProjectIds(db: DatabaseSync, userId: string, mode: ProjectScopeMode, projectIds: string[], ts: string): void {
  db.prepare('UPDATE users SET project_scope_mode = ? WHERE id = ?').run(mode, userId);
  db.prepare('DELETE FROM workbench_user_projects WHERE user_id = ?').run(userId);
  if (mode === 'all') return;
  // Legacy servers treat zero assignment rows as unrestricted. NULL never grants a project,
  // and survives cascading deletion of the final real assignment.
  db.prepare('INSERT INTO workbench_user_projects(user_id, project_id, created_at) VALUES (?, NULL, ?)').run(userId, ts);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO workbench_user_projects (user_id, project_id, created_at) SELECT ?, id, ? FROM projects WHERE id = ?'
  );
  for (const pid of new Set(projectIds)) insert.run(userId, ts, pid);
}

/**
 * Entity URL prefix → table holding its project_id. Every `/api/<entity>/:id` route of a
 * project-owned entity must be listed so authorization and the trash guard see its project;
 * `project-entity-routes.test.ts` checks the registered routes against this list.
 */
export const ENTITY_ROUTES: Array<{ re: RegExp; table: string }> = [
  { re: /^\/api\/requirements\/([^/]+)/, table: 'requirements' },
  { re: /^\/api\/pages\/([^/]+)/, table: 'pages' },
  { re: /^\/api\/work-orders\/([^/]+)/, table: 'work_orders' },
  { re: /^\/api\/contracts\/([^/]+)/, table: 'api_contracts' },
  { re: /^\/api\/dev-issues\/([^/]+)/, table: 'dev_issues' },
  { re: /^\/api\/(?:knowledge-rules|knowledge\/rules)\/([^/]+)/, table: 'knowledge_rules' },
  { re: /^\/api\/lessons\/([^/]+)/, table: 'work_order_lessons' },
  { re: /^\/api\/notifications\/([^/]+)\/read$/, table: 'notifications' },
  { re: /^\/api\/annotations\/([^/]+)/, table: 'annotations' },
  { re: /^\/api\/guest-links\/([^/]+)/, table: 'guest_links' },
  { re: /^\/api\/page-links\/([^/]+)/, table: 'page_links' },
  { re: /^\/api\/integrations\/([^/]+)/, table: 'integrations' },
  // v2.7.11 AI governance entity routes
  { re: /^\/api\/ai-governance\/pages\/([^/]+)/, table: 'pages' },
  { re: /^\/api\/ai-governance\/work-orders\/([^/]+)/, table: 'work_orders' },
  { re: /^\/api\/ai-governance\/lint-guards\/([^/]+)/, table: 'custom_lint_guards' },
];

/**
 * The project a workbench URL acts on, or null when the URL is not project-bound.
 * Unknown entity ids resolve to null so the route itself answers 404.
 */
/**
 * Registered routes under /api/projects/ that act on no single project. Matched by route template,
 * never by path: `DELETE /api/projects/trash` still names the project slugged "trash".
 */
export const PROJECT_COLLECTION_ROUTES: ReadonlySet<string> = new Set(['/api/projects/trash', '/api/projects/import-portable']);

export function projectIdForPath(db: DatabaseSync, pathOnly: string): string | null {
  const proj = /^\/api\/(?:agent\/|ai-governance\/)?projects\/([^/]+)/.exec(pathOnly);
  if (proj) {
    const ref = decodeURIComponent(proj[1]);
    const row = resolveAnyProject(db, ref);
    return row?.id ?? null;
  }
  const draft = /^\/api\/drafts\/([^/]+)\/([^/]+)/.exec(pathOnly);
  if (draft) {
    const table = decodeURIComponent(draft[1]) === 'requirement_prd' ? 'requirements' : decodeURIComponent(draft[1]) === 'page_html' ? 'pages' : null;
    if (!table) return null;
    const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(decodeURIComponent(draft[2])) as
      | { project_id: string }
      | undefined;
    return row?.project_id ?? null;
  }
  for (const { re, table } of ENTITY_ROUTES) {
    const m = re.exec(pathOnly);
    if (!m) continue;
    const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(decodeURIComponent(m[1]));
    return row?.project_id ? String(row.project_id) : null;
  }
  return null;
}

const PROJECT_REF_TABLES: Array<{ key: string; table: string }> = [
  { key: 'requirementId', table: 'requirements' },
  { key: 'milestoneId', table: 'milestones' },
  { key: 'workOrderId', table: 'work_orders' },
  { key: 'pageId', table: 'pages' },
];

/**
 * Workbench routes that take their project from the query string or JSON
 * body (`projectId` id-or-slug, `requirementId`, `workOrderId`, `pageId`). Returns every project
 * those references resolve to; unknown references are skipped so the route itself answers 404.
 */
export function projectIdsForRequestRefs(db: DatabaseSync, ...sources: unknown[]): string[] {
  const out = new Set<string>();
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const obj = src as Record<string, unknown>;
    const pid = typeof obj.projectId === 'string' ? obj.projectId.trim() : '';
    if (pid) {
      const row = resolveAnyProject(db, pid);
      if (row) out.add(row.id);
    }
    const addRef = (table: string, value: unknown) => {
      const ref = typeof value === 'string' ? value.trim() : '';
      if (!ref) return;
      const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(ref);
      if (row?.project_id) out.add(String(row.project_id));
    };
    for (const { key, table } of PROJECT_REF_TABLES) addRef(table, obj[key]);
    if (obj.entityType === 'requirement_prd') addRef('requirements', obj.entityId);
    if (obj.entityType === 'page_html') addRef('pages', obj.entityId);
    if (obj.targetType === 'requirement') {
      addRef('requirements', obj.targetId);
      if (typeof obj.anchorText === 'string') addRef('requirements', obj.anchorText.replace(/^requirement:/, ''));
    }
    if (obj.targetType === 'page') addRef('pages', obj.targetId);
  }
  return [...out];
}

/**
 * v2.7.11: global lint guards apply to every project, so a project-scoped account may read
 * them but not create, change, re-baseline or delete them.
 */
export function isGlobalGuardMutation(
  db: DatabaseSync,
  method: string,
  pathOnly: string,
  body: unknown
): boolean {
  if (method === 'GET') return false;
  if (pathOnly === '/api/ai-governance/lint-guards' && method === 'POST') {
    const b = (body ?? {}) as Record<string, unknown>;
    return b.scope !== 'project' || typeof b.projectId !== 'string' || !b.projectId.trim();
  }
  const m = /^\/api\/ai-governance\/lint-guards\/([^/]+)/.exec(pathOnly);
  if (!m) return false;
  const row = db.prepare('SELECT project_id FROM custom_lint_guards WHERE id = ?').get(decodeURIComponent(m[1])) as
    | { project_id: string | null }
    | undefined;
  return Boolean(row && !row.project_id);
}

/** Cross-project list endpoints whose JSON responses are filtered for scoped users. */
export const SCOPED_LIST_ROUTES = new Set([
  '/api/search',
  '/api/ai-governance/lint-guards',
]);

/**
 * Removes array items that belong to a project outside the scope. Items are recognised by a
 * `projectId` field; the top-level `projects` list (and `/api/projects` items) by `id`.
 */
export function filterPayloadByScope(payload: unknown, scope: Set<string>, keyHint?: string): unknown {
  if (Array.isArray(payload)) {
    return payload
      .filter(item => {
        if (!item || typeof item !== 'object') return true;
        const obj = item as Record<string, unknown>;
        if (typeof obj.projectId === 'string') return scope.has(obj.projectId);
        if (keyHint === 'projects' && typeof obj.id === 'string') return scope.has(obj.id);
        return true;
      })
      .map(item => filterPayloadByScope(item, scope));
  }
  if (payload && typeof payload === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      out[k] = filterPayloadByScope(v, scope, k);
    }
    return out;
  }
  return payload;
}
