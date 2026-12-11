import type { DatabaseSync } from 'node:sqlite';
import { parseJsonStringArray } from '../../utils/primitives.js';

export interface ProjectRequirementArtifact {
  id: string;
  code: string;
  title: string;
  status: string;
  priority: string;
  summary: string;
  endpointIds: string[];
  primaryKpiId: string | null;
  appetiteDays: number | null;
  prdContent: string;
  acceptanceText: string;
}

export interface ProjectPageArtifact {
  id: string;
  code: string;
  title: string;
  requirementId: string;
  endpointId: string | null;
  specMd: string;
  htmlContent: string;
}

export interface ProjectContractArtifact {
  id: string;
  requirementId: string | null;
  title: string;
  version: string;
  status: string;
  specText: string;
}

export interface ProjectRuleArtifact {
  id: string;
  title: string;
  scope: string;
  content: string;
}

export interface ProjectWorkOrderArtifact {
  id: string;
  requirementId: string | null;
  pageId: string | null;
  linkedRequirementIds: string[];
  linkedPageIds: string[];
  title: string;
  goal: string;
  description: string;
  brief: string;
  status: string;
}

export interface ProjectPageRefArtifact {
  requirementId: string;
  pageId: string;
  role: string;
}

export interface ProjectArtifactsSnapshot {
  requirements: ProjectRequirementArtifact[];
  pages: ProjectPageArtifact[];
  contracts: ProjectContractArtifact[];
  rules: ProjectRuleArtifact[];
  workOrders: ProjectWorkOrderArtifact[];
  pageRefs: ProjectPageRefArtifact[];
}

export interface ArtifactReaderOptions {
  canViewContracts?: boolean;
  confirmedOnly?: boolean;
  requirementIds?: string[];
  pageIds?: string[];
  contractIds?: string[];
  workOrderIds?: string[];
}

export function readProjectArtifacts(
  db: DatabaseSync,
  projectId: string,
  opts: ArtifactReaderOptions = {}
): ProjectArtifactsSnapshot {
  const confirmedOnly = Boolean(opts.confirmedOnly);
  const canViewContracts = opts.canViewContracts !== false;

  const reqFilter = opts.requirementIds ? new Set(opts.requirementIds) : null;
  const pageFilter = opts.pageIds ? new Set(opts.pageIds) : null;
  const contractFilter = opts.contractIds ? new Set(opts.contractIds) : null;
  const woFilter = opts.workOrderIds ? new Set(opts.workOrderIds) : null;

  const reqRows = db
    .prepare(
      `SELECT id, code, title, status, priority, summary, endpoint_id, endpoint_ids_json,
              primary_kpi_id, appetite_days, confirmed_version
       FROM requirements
       WHERE project_id = ? AND deleted_at IS NULL
         ${confirmedOnly ? 'AND confirmed_version > 0' : ''}
       ORDER BY code ASC, id ASC`
    )
    .all(projectId) as Array<{
    id: string;
    code: string;
    title: string;
    status: string;
    priority: string;
    summary: string;
    endpoint_id: string | null;
    endpoint_ids_json: string;
    primary_kpi_id: string | null;
    appetite_days: number | null;
    confirmed_version: number;
  }>;

  const prdDrafts = confirmedOnly
    ? new Map<string, string>()
    : new Map(
        (
          db
            .prepare(
              `SELECT entity_id, content FROM working_drafts
               WHERE project_id = ? AND entity_type = 'requirement_prd' AND slot = 'current'`
            )
            .all(projectId) as Array<{ entity_id: string; content: string }>
        ).map((r) => [r.entity_id, r.content ?? ''])
      );

  const prdMilestones = new Map<string, string>();
  for (const r of db
    .prepare(
      `SELECT m.entity_id, m.content FROM milestones m
       INNER JOIN requirements req ON req.id = m.entity_id AND req.confirmed_version = m.version
       WHERE m.project_id = ? AND m.entity_type = 'requirement_prd'`
    )
    .all(projectId) as Array<{ entity_id: string; content: string }>) {
    prdMilestones.set(r.entity_id, r.content ?? '');
  }

  const acMap = new Map<string, string[]>();
  for (const r of db
    .prepare(
      `SELECT requirement_id, title, given_text, when_text, then_text
       FROM requirement_acceptance_items
       WHERE project_id = ? ORDER BY sort_order ASC, id ASC`
    )
    .all(projectId) as Array<{
    requirement_id: string;
    title: string;
    given_text: string;
    when_text: string;
    then_text: string;
  }>) {
    const arr = acMap.get(r.requirement_id) ?? [];
    arr.push([r.title, r.given_text, r.when_text, r.then_text].filter(Boolean).join(' '));
    acMap.set(r.requirement_id, arr);
  }

  const requirements: ProjectRequirementArtifact[] = reqRows
    .filter((r) => !reqFilter || reqFilter.has(r.id))
    .map((r) => {
      const epSet = new Set<string>(parseJsonStringArray(r.endpoint_ids_json));
      if (r.endpoint_id) epSet.add(r.endpoint_id);
      const prdContent = confirmedOnly
        ? (prdMilestones.get(r.id) ?? '')
        : (prdDrafts.get(r.id) ?? prdMilestones.get(r.id) ?? '');
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        priority: r.priority,
        summary: r.summary ?? '',
        endpointIds: [...epSet],
        primaryKpiId: r.primary_kpi_id ?? null,
        appetiteDays: r.appetite_days === null || r.appetite_days === undefined ? null : Number(r.appetite_days),
        prdContent,
        acceptanceText: (acMap.get(r.id) ?? []).join('\n'),
      };
    });

  const pageRows = db
    .prepare(
      `SELECT id, code, title, requirement_id, endpoint_id, spec_md, confirmed_version
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL
         ${confirmedOnly ? 'AND confirmed_version > 0' : ''}
       ORDER BY code ASC, id ASC`
    )
    .all(projectId) as Array<{
    id: string;
    code: string;
    title: string;
    requirement_id: string;
    endpoint_id: string | null;
    spec_md: string;
    confirmed_version: number;
  }>;

  const pageDrafts = confirmedOnly
    ? new Map<string, string>()
    : new Map(
        (
          db
            .prepare(
              `SELECT entity_id, content FROM working_drafts
               WHERE project_id = ? AND entity_type = 'page_html' AND slot = 'current'`
            )
            .all(projectId) as Array<{ entity_id: string; content: string }>
        ).map((r) => [r.entity_id, r.content ?? ''])
      );

  const pageMilestones = new Map<string, string>();
  for (const r of db
    .prepare(
      `SELECT m.entity_id, m.content FROM milestones m
       INNER JOIN pages p ON p.id = m.entity_id AND p.confirmed_version = m.version
       WHERE m.project_id = ? AND m.entity_type = 'page_html'`
    )
    .all(projectId) as Array<{ entity_id: string; content: string }>) {
    pageMilestones.set(r.entity_id, r.content ?? '');
  }

  const pages: ProjectPageArtifact[] = pageRows
    .filter((p) => !pageFilter || pageFilter.has(p.id))
    .map((p) => ({
      id: p.id,
      code: p.code,
      title: p.title,
      requirementId: p.requirement_id,
      endpointId: p.endpoint_id ?? null,
      specMd: p.spec_md ?? '',
      htmlContent: confirmedOnly
        ? (pageMilestones.get(p.id) ?? '')
        : (pageDrafts.get(p.id) ?? pageMilestones.get(p.id) ?? ''),
    }));

  const contracts: ProjectContractArtifact[] = !canViewContracts
    ? []
    : (
        db
          .prepare(
            `SELECT id, requirement_id, title, version, status, spec_text
             FROM api_contracts
             WHERE project_id = ?
               ${confirmedOnly ? "AND status = 'published'" : ''}
             ORDER BY updated_at DESC, id ASC`
          )
          .all(projectId) as Array<{
          id: string;
          requirement_id: string | null;
          title: string;
          version: string;
          status: string;
          spec_text: string;
        }>
      )
        .filter((c) => !contractFilter || contractFilter.has(c.id))
        .map((c) => ({
          id: c.id,
          requirementId: c.requirement_id ?? null,
          title: c.title,
          version: c.version,
          status: c.status,
          specText: c.spec_text ?? '',
        }));

  const rules: ProjectRuleArtifact[] = (
    db
      .prepare(
        `SELECT r.id, r.title, r.scope, COALESCE(o.content, r.content) AS content
         FROM knowledge_rules r
         LEFT JOIN project_rule_overrides o ON o.rule_id = r.id AND o.project_id = ?
         WHERE r.enabled = 1
           AND COALESCE(o.enabled, 1) = 1
           AND r.category = 'rule'
           AND (r.project_id = ? OR (r.project_id IS NULL AND r.scope = 'global'))
         ORDER BY (r.scope = 'project') DESC, (r.task_stage IS NOT NULL) DESC, r.updated_at DESC, r.id ASC`
      )
      .all(projectId, projectId) as Array<{ id: string; title: string; scope: string; content: string }>
  ).map((r) => ({
    id: r.id,
    title: r.title,
    scope: r.scope,
    content: r.content ?? '',
  }));

  const workOrders: ProjectWorkOrderArtifact[] = confirmedOnly
    ? []
    : (
        db
          .prepare(
            `SELECT id, requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json,
                    title, goal, description, brief, status
             FROM work_orders
             WHERE project_id = ?
             ORDER BY updated_at DESC, id ASC`
          )
          .all(projectId) as Array<{
          id: string;
          requirement_id: string | null;
          page_id: string | null;
          linked_requirement_ids_json: string;
          linked_page_ids_json: string;
          title: string;
          goal: string;
          description: string;
          brief: string;
          status: string;
        }>
      )
        .filter((w) => !woFilter || woFilter.has(w.id))
        .map((w) => ({
          id: w.id,
          requirementId: w.requirement_id ?? null,
          pageId: w.page_id ?? null,
          linkedRequirementIds: parseJsonStringArray(w.linked_requirement_ids_json),
          linkedPageIds: parseJsonStringArray(w.linked_page_ids_json),
          title: w.title,
          goal: w.goal ?? '',
          description: w.description ?? '',
          brief: w.brief ?? '',
          status: w.status,
        }));

  const pageRefs = (
    db
      .prepare('SELECT requirement_id, page_id, role FROM requirement_page_refs WHERE project_id = ?')
      .all(projectId) as Array<{ requirement_id: string; page_id: string; role: string }>
  ).map((r) => ({
    requirementId: r.requirement_id,
    pageId: r.page_id,
    role: r.role,
  }));

  return { requirements, pages, contracts, rules, workOrders, pageRefs };
}
