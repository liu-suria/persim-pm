/** Database loaders for work-order brief assembly. */
import type { DatabaseSync } from 'node:sqlite';
import type { TaskRuleScene } from '@persim/shared';
import { listProjectSpecs } from '../../../db/project-specs.js';
import type { ProjectSpecRow } from '../../project-config/config-shared.js';
import { specInScope, type AgentContentScope } from '../../auth/content-scope.js';
import { getWorkOrderPageGraphContext } from '../../page-graph/graph-queries.js';
import { listProjectFlowBlueprints, listProjectFlows } from '../../flows/service.js';
import type { WorkOrderRow } from '../../work-order-model/work-order-pipeline.js';
import type { PromptRole, PromptTemplateRow } from '../../prompts/prompt-model.js';

export interface BriefProjectRow {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
}

export interface BriefEndpointRow {
  code: string;
  name: string;
  kind: string;
  brand_color: string;
  logo_url: string | null;
  viewport_width?: number;
  viewport_height?: number;
  device_frame?: string;
  description?: string;
  target_users_json?: string;
  supported_features?: string;
  navigation_notes?: string;
  template_name: string | null;
  template_sop: string | null;
}

export interface BriefRequirementRow {
  id: string;
  code: string;
  title: string;
  status: string;
  priority: string;
  doc_mode?: string;
  summary: string;
  confirmed_version: number;
}

export interface BriefPrdDraftRow {
  content: string;
  note: string;
  updated_at: string;
}

export interface BriefPrdMilestoneRow {
  version: number;
  label: string;
  content: string;
  confirmed_at: string;
}

export interface BriefPageRow {
  id: string;
  code: string;
  title: string;
  confirmed_version: number;
}

export interface BriefReusablePageRow {
  id: string;
  code: string;
  title: string;
  endpoint_id: string | null;
  requirement_id: string;
  endpoint_name: string | null;
}

export interface BriefDelegationRow {
  task_id: unknown;
  agent: unknown;
}

export interface BriefStageSkillRow {
  id: string;
  title: string;
  content: string;
}

export interface BriefDevIssueRow {
  id: string;
  title: string;
  category: string;
  from_track: string;
  status: string;
  description: string;
}

export interface BriefWorkOrderData {
  project: BriefProjectRow | undefined;
  prompts: PromptTemplateRow[];
  specs: ProjectSpecRow[];
  endpoints: BriefEndpointRow[];
  reqRow: BriefRequirementRow | undefined;
  prdDraft: BriefPrdDraftRow | undefined;
  prdMilestone: BriefPrdMilestoneRow | undefined;
  pageRow: BriefPageRow | undefined;
  reusablePages: BriefReusablePageRow[];
  delegates: BriefDelegationRow[];
}

const BRIEF_SPEC_KINDS = new Set([
  'glossary',
  'persona',
  'field_constraint',
  'constraint',
  'reference_material',
  'special_spec'
]);

export function loadWorkOrderBriefData(
  db: DatabaseSync,
  wo: WorkOrderRow,
  roleList: PromptRole[],
  access?: AgentContentScope
): BriefWorkOrderData {
  const project = db
    .prepare('SELECT id, slug, name, company, summary FROM projects WHERE id = ?')
    .get(wo.project_id) as BriefProjectRow | undefined;

  const rolePlaceholders = roleList.map(() => '?').join(', ');
  const prompts = db
    .prepare(
      `SELECT * FROM prompt_templates
       WHERE enabled = 1 AND role IN (${rolePlaceholders})
       ORDER BY updated_at DESC, id DESC`
    )
    .all(...roleList) as unknown as PromptTemplateRow[];

  const specs = listProjectSpecs(db, wo.project_id).filter(
    sp => BRIEF_SPEC_KINDS.has(sp.kind) && (!access || specInScope(db, access, sp))
  );

  const endpoints = db
    .prepare(
      `SELECT e.code, e.name, e.kind, e.brand_color, e.logo_url,
              e.viewport_width, e.viewport_height, e.device_frame,
              e.description, e.target_users_json, e.supported_features, e.navigation_notes,
              t.name AS template_name, t.sop_rules AS template_sop
       FROM endpoints e
       LEFT JOIN prototype_templates t ON t.id = e.template_id OR t.slug = e.template_id
       WHERE e.project_id = ? AND e.status = 'active'
       ORDER BY e.created_at ASC, e.id ASC`
    )
    .all(wo.project_id) as unknown as BriefEndpointRow[];

  let reqRow: BriefRequirementRow | undefined;
  let prdDraft: BriefPrdDraftRow | undefined;
  let prdMilestone: BriefPrdMilestoneRow | undefined;

  if (wo.requirement_id) {
    reqRow = db
      .prepare(
        `SELECT id, code, title, status, priority, doc_mode, summary, confirmed_version
         FROM requirements WHERE id = ?`
      )
      .get(wo.requirement_id) as BriefRequirementRow | undefined;

    if (reqRow && access?.canViewPrd !== false) {
      prdDraft = db
        .prepare(
          `SELECT content, note, updated_at
           FROM working_drafts
           WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'`
        )
        .get(reqRow.id) as BriefPrdDraftRow | undefined;

      if (Number(reqRow.confirmed_version ?? 0) > 0) {
        prdMilestone = db
          .prepare(
            `SELECT version, label, content, confirmed_at
             FROM milestones
             WHERE entity_type = 'requirement_prd' AND entity_id = ?
             ORDER BY version DESC LIMIT 1`
          )
          .get(reqRow.id) as BriefPrdMilestoneRow | undefined;
      }
    }
  }

  let pageRow: BriefPageRow | undefined;
  if (wo.page_id) {
    pageRow = db
      .prepare('SELECT id, code, title, confirmed_version FROM pages WHERE id = ?')
      .get(wo.page_id) as BriefPageRow | undefined;
  }

  const reusablePages = (db
    .prepare(
      `SELECT pg.id, pg.code, pg.title, pg.endpoint_id, pg.requirement_id, e.name AS endpoint_name
       FROM pages pg
       LEFT JOIN endpoints e ON e.id = pg.endpoint_id
       WHERE pg.project_id = ? AND pg.deleted_at IS NULL AND pg.is_reusable = 1
       ORDER BY pg.sort_order ASC, pg.created_at ASC`
    )
    .all(wo.project_id) as unknown as BriefReusablePageRow[]).filter(
    p => !access?.allowedRequirementIds || access.allowedRequirementIds.has(p.requirement_id)
  );

  const delegates = db
    .prepare("SELECT task_id,agent FROM work_order_delegations WHERE work_order_id=? AND agent!='' ORDER BY task_id")
    .all(wo.id) as unknown as BriefDelegationRow[];

  return {
    project,
    prompts,
    specs,
    endpoints,
    reqRow,
    prdDraft,
    prdMilestone,
    pageRow,
    reusablePages,
    delegates
  };
}

export function loadBriefPageIds(
  db: DatabaseSync,
  wo: WorkOrderRow,
  reqId: string | undefined,
  access?: AgentContentScope
): string[] {
  return (
    db
      .prepare(
        `SELECT id, requirement_id FROM pages WHERE deleted_at IS NULL AND (id = ? OR (requirement_id = ? AND ? <> ''))
         ORDER BY sort_order ASC, created_at ASC`
      )
      .all(wo.page_id ?? '', reqId ?? '', reqId ?? '') as Array<{ id: string; requirement_id: string }>
  )
    .filter(p => !access?.allowedRequirementIds || access.allowedRequirementIds.has(p.requirement_id))
    .map(p => p.id);
}

export function loadBriefPageGraphContext(
  db: DatabaseSync,
  projectId: string,
  wo: WorkOrderRow,
  access?: AgentContentScope
): ReturnType<typeof getWorkOrderPageGraphContext> | null {
  try {
    const targetPageIds = new Set<string>();
    if (wo.page_id) targetPageIds.add(wo.page_id);
    if (wo.requirement_id) {
      const reqPageIds = db
        .prepare('SELECT id FROM pages WHERE requirement_id = ? AND deleted_at IS NULL')
        .all(wo.requirement_id) as Array<{ id: string }>;
      for (const r of reqPageIds) targetPageIds.add(r.id);
    }
    return getWorkOrderPageGraphContext(
      db,
      projectId,
      Array.from(targetPageIds),
      access?.allowedRequirementIds
    );
  } catch {
    return null;
  }
}

export function loadBriefFlowContext(
  db: DatabaseSync,
  projectId: string,
  reqId: string | undefined,
  access?: AgentContentScope
): {
  blueprints: ReturnType<typeof listProjectFlowBlueprints>;
  reqFlows: ReturnType<typeof listProjectFlows>;
} | null {
  try {
    const blueprints = listProjectFlowBlueprints(db, projectId, {
      allowedRequirementIds: access?.allowedRequirementIds
    });
    const reqFlows = reqId
      ? listProjectFlows(db, projectId, {
          requirementId: reqId,
          allowedRequirementIds: access?.allowedRequirementIds
        })
      : [];
    return { blueprints, reqFlows };
  } catch {
    return null;
  }
}

export function loadBriefStageSkills(
  db: DatabaseSync,
  stage: TaskRuleScene,
  projectId: string
): BriefStageSkillRow[] {
  try {
    return (
      db
        .prepare(
          `SELECT id, title, content FROM knowledge_rules WHERE category = 'skill' AND enabled = 1 AND task_stage = ? AND (scope = 'global' OR project_id = ?) ORDER BY id LIMIT 3`
        )
        .all(stage, projectId) as unknown as BriefStageSkillRow[]
    ).slice(0, 2);
  } catch {
    return [];
  }
}

export function loadBriefOpenDevIssues(
  db: DatabaseSync,
  wo: WorkOrderRow,
  access?: AgentContentScope
): BriefDevIssueRow[] {
  if (!wo.requirement_id) return [];
  if (access?.canViewPrd === false) return [];
  if (access?.allowedRequirementIds && !access.allowedRequirementIds.has(wo.requirement_id)) {
    return [];
  }
  try {
    return db
      .prepare(
        `SELECT id, title, category, from_track, status, description
         FROM dev_issues
         WHERE project_id = ? AND requirement_id = ? AND status = 'open'
         ORDER BY updated_at DESC, id DESC
         LIMIT 5`
      )
      .all(wo.project_id, wo.requirement_id) as unknown as BriefDevIssueRow[];
  } catch {
    return [];
  }
}
