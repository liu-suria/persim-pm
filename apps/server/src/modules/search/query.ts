import { findings } from '../materials/library.js';
import { context as materialReader } from '../intake/service.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import type {
  SearchKnowledgeRow,
  SearchRuleRow,
  SearchContractRow,
  SearchDevIssueRow,
  SearchFieldRow,
  SearchMilestoneRow,
  SearchPageRow,
  SearchProjectRow,
  SearchPromptRow,
  SearchRequirementRow,
  SearchResponse,
  SearchWorkOrderRow,
} from '@persim/shared';
import { projectScopeSql } from '../auth/project-scope.js';
import { liveMilestoneOwnerSql } from '../drafts/milestone-history.js';

type SearchKind =
  | 'all'
  | 'project'
  | 'requirement'
  | 'page'
  | 'field'
  | 'contract'
  | 'milestone'
  | 'work_order'
  | 'dev_issue'
  | 'rule'
  | 'knowledge'
  | 'prompt';

const VALID_KINDS = new Set<SearchKind>([
  'all',
  'project',
  'requirement',
  'page',
  'field',
  'contract',
  'milestone',
  'work_order',
  'dev_issue',
  'prompt',
  'knowledge',
  'rule',
]);

function summarizeSpecValue(valueJson: string): string {
  const raw = String(valueJson ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'string') {
      return parsed.slice(0, 160);
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      for (const key of ['summary', 'description', 'rule', 'definition', 'meaning', 'constraint', 'value']) {
        const v = obj[key];
        if (typeof v === 'string' && v.trim()) {
          return v.trim().slice(0, 160);
        }
      }
      const parts: string[] = [];
      for (const [k, v] of Object.entries(obj)) {
        if (v === null || v === undefined || v === '') continue;
        parts.push(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
        if (parts.join(' · ').length >= 140) break;
      }
      return parts.join(' · ').slice(0, 160);
    }
    return JSON.stringify(parsed).slice(0, 160);
  } catch {
    return raw.slice(0, 160);
  }
}

export interface SearchQuery {
  q?: string;
  projectId?: string;
  kind?: string;
}

export function searchWorkbench(
  db: DatabaseSync,
  request: FastifyRequest,
  query: SearchQuery,
  options?: { targets: readonly SearchKind[]; includeCatalog?: boolean },
) {
  const q = String(query.q ?? '').trim();
  const projectId = query.projectId?.trim() || undefined;
  const rawKind = String(query.kind ?? 'all')
    .trim()
    .toLowerCase() as SearchKind;
  const kind: SearchKind = VALID_KINDS.has(rawKind) ? rawKind : 'all';

  const hasQuery = q.length > 0;
  const pattern = (value: string) => `%${value.replace(/[!%_]/g, '!$&')}%`;
  const like = pattern(q);
  const visibleLike = pattern(q.replace(/\s+/g, ' '));
  const shouldSearch = (target: SearchKind): boolean =>
    (!options || options.targets.includes(target)) && (kind === 'all' || kind === target);

  const projectLimit = hasQuery ? 20 : 8;
  const reqLimit = hasQuery ? 30 : 8;
  const pageLimit = hasQuery ? 30 : 8;
  const fieldLimit = hasQuery ? 20 : 8;
  const contractLimit = hasQuery ? 20 : 8;
  const msLimit = hasQuery ? 20 : 8;
  const woLimit = hasQuery ? 20 : 8;
  const issueLimit = hasQuery ? 20 : 8;
  const promptLimit = hasQuery ? 20 : 8;

  // Project-scoped accounts: restrict every project-owned list in SQL, before ORDER BY/LIMIT,
  // so GET and its auto-generated HEAD both describe the same authorised result.
  const scope = request.workbenchProjectScope;
  const scoped = (conds: string[], params: Array<string | number>, column: string) => {
    const s = projectScopeSql(scope, column);
    conds.push(s.sql);
    params.push(...s.params);
  };

  let projects: SearchProjectRow[] = [];
  if (shouldSearch('project')) {
    const conds = ['deleted_at IS NULL'];
    const params: Array<string | number> = [];
    scoped(conds, params, 'id');
    if (projectId) {
      conds.push('id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(
        `(name LIKE ? ESCAPE '!' OR company LIKE ? ESCAPE '!' OR summary LIKE ? ESCAPE '!' OR slug LIKE ? ESCAPE '!')`,
      );
      params.push(like, like, like, like);
    }
    params.push(projectLimit);
    projects = db
      .prepare(
        `SELECT id, slug, name, company, summary, brand_color AS brandColor, status, updated_at AS updatedAt
         FROM projects
         WHERE ${conds.join(' AND ')}
         ORDER BY updated_at DESC, id DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchProjectRow[];
  }

  let requirements: SearchRequirementRow[] = [];
  if (shouldSearch('requirement')) {
    const conds = ['p.deleted_at IS NULL', 'r.deleted_at IS NULL'];
    const params: Array<string | number> = [];
    scoped(conds, params, 'r.project_id');
    if (projectId) {
      conds.push('r.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(
        `(r.code LIKE ? ESCAPE '!' OR r.title LIKE ? ESCAPE '!' OR r.summary LIKE ? ESCAPE '!' OR suria_plain_preview(r.title) LIKE ? ESCAPE '!' OR suria_plain_preview(r.summary) LIKE ? ESCAPE '!')`,
      );
      params.push(like, like, like, visibleLike, visibleLike);
    }
    params.push(reqLimit);
    requirements = db
      .prepare(
        `SELECT r.id, r.project_id AS projectId, p.name AS projectName, r.code, r.title, r.status, r.review_status AS reviewStatus, r.priority, r.summary, r.prd_score AS prdScore, r.updated_at AS updatedAt
         FROM requirements r
         JOIN projects p ON p.id = r.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY r.updated_at DESC, r.id DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchRequirementRow[];
  }

  let pages: SearchPageRow[] = [];
  if (shouldSearch('page')) {
    const conds = [
      'p.deleted_at IS NULL',
      'pg.deleted_at IS NULL',
      'EXISTS (SELECT 1 FROM requirements r WHERE r.id=pg.requirement_id AND r.project_id=pg.project_id AND r.deleted_at IS NULL)',
    ];
    const params: Array<string | number> = [];
    scoped(conds, params, 'pg.project_id');
    if (projectId) {
      conds.push('pg.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(
        `(pg.code LIKE ? ESCAPE '!' OR pg.base_code LIKE ? ESCAPE '!' OR pg.legacy_code LIKE ? ESCAPE '!' OR pg.title LIKE ? ESCAPE '!' OR pg.entry_file LIKE ? ESCAPE '!')`,
      );
      params.push(like, like, like, like, like);
    }
    params.push(pageLimit);
    pages = db
      .prepare(
        `SELECT pg.id, pg.project_id AS projectId, pg.requirement_id AS requirementId, p.name AS projectName,
                pg.code, pg.base_code AS baseCode, pg.version_num AS versionNum, pg.legacy_code AS legacyCode,
                pg.title, pg.entry_file AS entryFile, pg.updated_at AS updatedAt
         FROM pages pg
         JOIN projects p ON p.id = pg.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY pg.updated_at DESC, pg.id DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchPageRow[];
  }

  let fields: SearchFieldRow[] = [];
  if (shouldSearch('field')) {
    const conds = ['p.deleted_at IS NULL', "ps.kind IN ('field_constraint', 'constraint', 'glossary')"];
    const params: Array<string | number> = [];
    scoped(conds, params, 'ps.project_id');
    if (projectId) {
      conds.push('ps.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(`(ps.key LIKE ? ESCAPE '!' OR ps.label LIKE ? ESCAPE '!' OR ps.value_json LIKE ? ESCAPE '!')`);
      params.push(like, like, like);
    }
    params.push(fieldLimit);
    const rawFields = db
      .prepare(
        `SELECT ps.id, ps.project_id AS projectId, p.name AS projectName, ps.kind, ps.key, ps.label, ps.value_json AS valueJson, ps.updated_at AS updatedAt
         FROM project_standard_overrides ps
         JOIN projects p ON p.id = ps.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY ps.updated_at DESC, ps.id DESC LIMIT ?`,
      )
      .all(...params) as Array<{
      id: string;
      projectId: string;
      projectName: string;
      kind: string;
      key: string;
      label: string;
      valueJson: string;
      updatedAt: string;
    }>;
    fields = rawFields.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      projectName: row.projectName,
      kind: row.kind,
      key: row.key,
      label: row.label,
      summary: summarizeSpecValue(row.valueJson),
      updatedAt: row.updatedAt,
    }));
  }

  let contracts: SearchContractRow[] = [];
  if (shouldSearch('contract')) {
    const conds = ['p.deleted_at IS NULL'];
    const params: Array<string | number> = [];
    scoped(conds, params, 'ac.project_id');
    if (projectId) {
      conds.push('ac.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(
        `(ac.title LIKE ? ESCAPE '!' OR ac.version LIKE ? ESCAPE '!' OR ac.paths_summary_json LIKE ? ESCAPE '!')`,
      );
      params.push(like, like, like);
    }
    params.push(contractLimit);
    contracts = db
      .prepare(
        `SELECT ac.id, ac.project_id AS projectId, p.name AS projectName, ac.requirement_id AS requirementId, ac.title, ac.version, ac.status, ac.endpoint_count AS endpointCount, ac.updated_at AS updatedAt
         FROM api_contracts ac
         JOIN projects p ON p.id = ac.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY ac.updated_at DESC, ac.id DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchContractRow[];
  }

  let milestones: SearchMilestoneRow[] = [];
  if (shouldSearch('milestone')) {
    const conds = [liveMilestoneOwnerSql];
    const params: Array<string | number> = [];
    scoped(conds, params, 'm.project_id');
    if (projectId) {
      conds.push('m.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(`(m.label LIKE ? ESCAPE '!' OR m.note LIKE ? ESCAPE '!' OR m.content LIKE ? ESCAPE '!')`);
      params.push(like, like, like);
    }
    params.push(msLimit);
    milestones = db
      .prepare(
        `SELECT m.id, m.project_id AS projectId, p.name AS projectName, m.entity_type AS entityType, m.entity_id AS entityId,
           (SELECT pg.requirement_id FROM pages pg WHERE pg.id = m.entity_id AND pg.project_id = m.project_id AND m.entity_type = 'page_html') AS requirementId,
           m.version, m.label, m.note, m.confirmed_by AS confirmedBy, m.confirmed_at AS confirmedAt
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY m.confirmed_at DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchMilestoneRow[];
  }

  let workOrders: SearchWorkOrderRow[] = [];
  if (shouldSearch('work_order')) {
    const conds = ['p.deleted_at IS NULL'];
    const params: Array<string | number> = [];
    scoped(conds, params, 'wo.project_id');
    if (projectId) {
      conds.push('wo.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      // Lists show the title and the first non-empty of goal / brief / description through
      // plainTextPreview; match exactly that visible text too (same function, registered in SQLite).
      conds.push(`(wo.title LIKE ? ESCAPE '!' OR suria_plain_preview(wo.title) LIKE ? ESCAPE '!'
        OR wo.goal LIKE ? ESCAPE '!' OR wo.description LIKE ? ESCAPE '!' OR wo.brief LIKE ? ESCAPE '!'
        OR suria_plain_preview(COALESCE(NULLIF(TRIM(wo.goal), ''), NULLIF(TRIM(wo.brief), ''), wo.description)) LIKE ? ESCAPE '!')`);
      params.push(like, visibleLike, like, like, like, visibleLike);
    }
    params.push(woLimit);
    workOrders = db
      .prepare(
        `SELECT wo.id, wo.project_id AS projectId, p.name AS projectName, wo.title, wo.goal AS summary, wo.status, wo.priority, wo.assignee, wo.updated_at AS updatedAt
         FROM work_orders wo
         JOIN projects p ON p.id = wo.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY wo.updated_at DESC, wo.id DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchWorkOrderRow[];
  }

  let devIssues: SearchDevIssueRow[] = [];
  if (shouldSearch('dev_issue')) {
    const conds = ['p.deleted_at IS NULL'];
    const params: Array<string | number> = [];
    scoped(conds, params, 'd.project_id');
    if (projectId) {
      conds.push('d.project_id = ?');
      params.push(projectId);
    }
    if (hasQuery) {
      conds.push(`(d.title LIKE ? ESCAPE '!' OR d.description LIKE ? ESCAPE '!' OR d.reply LIKE ? ESCAPE '!')`);
      params.push(like, like, like);
    }
    params.push(issueLimit);
    devIssues = db
      .prepare(
        `SELECT d.id, d.project_id AS projectId, p.name AS projectName, d.title, d.description, d.from_track AS fromTrack, d.to_track AS toTrack, d.category, d.status, d.updated_at AS updatedAt
         FROM dev_issues d
         JOIN projects p ON p.id = d.project_id
         WHERE ${conds.join(' AND ')}
         ORDER BY d.updated_at DESC, d.id DESC LIMIT ?`,
      )
      .all(...params) as unknown as SearchDevIssueRow[];
  }

  let prompts: SearchPromptRow[] = [];
  if (shouldSearch('prompt')) {
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (hasQuery) {
      conds.push(`(title LIKE ? ESCAPE '!' OR slug LIKE ? ESCAPE '!' OR description LIKE ? ESCAPE '!')`);
      params.push(like, like, like);
    }
    params.push(promptLimit);
    const whereClause = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    prompts = (
      db
        .prepare(
          `SELECT id, slug, role, title, description, version, enabled, updated_at AS updatedAt
         FROM prompt_templates
         ${whereClause}
         ORDER BY updated_at DESC, id DESC LIMIT ?`,
        )
        .all(...params) as unknown as Array<Omit<SearchPromptRow, 'enabled'> & { enabled: number }>
    )
      // SQLite stores booleans as 0/1; the client expects a real boolean.
      .map((row) => ({ ...row, enabled: Boolean(row.enabled) }));
  }

  const knowledge: SearchKnowledgeRow[] = [];
  if (shouldSearch('knowledge') && (hasQuery || kind === 'knowledge')) {
    const permitted = projectScopeSql(scope, 'p.id');
    const sourceProjects = db
      .prepare(
        `SELECT DISTINCT p.id FROM material_sources s JOIN projects p ON p.id=s.project_id
      WHERE p.deleted_at IS NULL AND ${permitted.sql} AND (? IS NULL OR p.id=?) ORDER BY p.id`,
      )
      .all(...permitted.params, projectId ?? null, projectId ?? null);
    for (const row of sourceProjects) {
      const project = String(row.id);
      const hits = findings(db, materialReader(db, request, project), { query: q });
      for (const hit of hits.slice(0, 20 - knowledge.length))
        knowledge.push({
          id: hit.id,
          projectId: project,
          sourceId: hit.sourceId,
          versionId: hit.versionId,
          title: hit.title,
          statement: hit.statement,
        });
      if (knowledge.length >= 20) break;
    }
  }
  let rules: SearchRuleRow[] = [];
  if (shouldSearch('rule') && (hasQuery || kind === 'rule')) {
    const permitted = projectScopeSql(scope, 'r.project_id', true);
    rules = db
      .prepare(
        `SELECT r.id, r.title, r.category, r.project_id AS projectId FROM knowledge_rules r
      WHERE r.enabled=1 AND (r.category!='rule' OR r.first_public_version IS NOT NULL)
      AND ${options?.includeCatalog ? '1' : "r.category='rule' AND NOT EXISTS (SELECT 1 FROM skill_metadata m WHERE m.rule_id=r.id)"}
      AND (r.project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id=r.project_id AND p.deleted_at IS NULL))
      AND ${permitted.sql} AND (? IS NULL OR r.project_id IS NULL OR r.project_id=?) AND r.title LIKE ? ESCAPE '!'
      ORDER BY r.updated_at DESC, r.id DESC LIMIT 20`,
      )
      .all(...permitted.params, projectId ?? null, projectId ?? null, like) as unknown as SearchRuleRow[];
  }
  return {
    rules,
    knowledge,
    query: q,
    kind,
    projects,
    requirements,
    pages,
    fields,
    contracts,
    milestones,
    workOrders,
    devIssues,
    prompts,
  } satisfies SearchResponse;
}
