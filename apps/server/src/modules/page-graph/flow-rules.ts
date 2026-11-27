import type { DatabaseSync } from 'node:sqlite';
import { CreateFlowRuleSchema, type PageFlowRule, type FlowActionType, type FlowExternalEntryType } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { crossEndpoint } from './page-endpoint.js';
import { syncPageLinksForPage } from './flow-links.js';

const VALID_ACTION_TYPES: FlowActionType[] = ['forward', 'return_to_source', 'toast_stay', 'stay_end'];

export interface FlowRuleRow {
  id: string;
  project_id: string;
  requirement_id: string | null;
  page_id: string;
  parent_rule_id?: string | null;
  modal_entry_file?: string;
  entry_code: string;
  scenario_name: string;
  source_type: string;
  source_page_id: string | null;
  source_page_code: string | null;
  source_page_title: string | null;
  external_entry_type: string;
  external_entry_label: string;
  trigger_label: string;
  condition_expr: string;
  action_type: string;
  target_page_id: string | null;
  target_page_code: string | null;
  target_page_title: string | null;
  target_entry_code: string;
  feedback_text: string;
  params_note: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export function mapFlowRuleRow(r: FlowRuleRow): PageFlowRule {
  return {
    id: r.id,
    projectId: r.project_id,
    requirementId: r.requirement_id ?? null,
    pageId: r.page_id,
    parentRuleId: r.parent_rule_id ?? null,
    modalEntryFile: String(r.modal_entry_file ?? ''),
    entryCode: String(r.entry_code ?? ''),
    scenarioName: String(r.scenario_name ?? '主流程'),
    sourceType: r.source_type === 'external' ? 'external' : 'page',
    sourcePageId: r.source_page_id ?? null,
    sourcePageCode: r.source_page_code ?? undefined,
    sourcePageTitle: r.source_page_title ?? undefined,
    externalEntryType: (r.external_entry_type || '') as FlowExternalEntryType | '',
    externalEntryLabel: String(r.external_entry_label ?? ''),
    triggerLabel: String(r.trigger_label ?? ''),
    conditionExpr: String(r.condition_expr ?? ''),
    actionType: VALID_ACTION_TYPES.includes(r.action_type as FlowActionType)
      ? (r.action_type as FlowActionType)
      : 'forward',
    targetPageId: r.target_page_id ?? null,
    targetPageCode: r.target_page_code ?? undefined,
    targetPageTitle: r.target_page_title ?? undefined,
    targetEntryCode: String(r.target_entry_code ?? ''),
    feedbackText: String(r.feedback_text ?? ''),
    paramsNote: String(r.params_note ?? ''),
    sortOrder: Number(r.sort_order ?? 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const SELECT_FLOW_RULES_SQL = `
  SELECT
    r.*, op.code AS page_code, op.title AS page_title,
    sp.code AS source_page_code,
    sp.title AS source_page_title,
    tp.code AS target_page_code,
    tp.title AS target_page_title
  FROM page_flow_rules r
  JOIN pages op ON op.id = r.page_id AND op.project_id = r.project_id AND op.deleted_at IS NULL
  LEFT JOIN pages sp ON sp.id = r.source_page_id AND sp.project_id = r.project_id AND sp.deleted_at IS NULL
  LEFT JOIN pages tp ON tp.id = r.target_page_id AND tp.project_id = r.project_id AND tp.deleted_at IS NULL
`;

export class FlowError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

export function projectPage(db: DatabaseSync, projectId: string, id: string) {
  const row = db.prepare('SELECT id, requirement_id, endpoint_id, code FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL')
    .get(id, projectId) as { id: string; requirement_id: string; endpoint_id: string | null; code: string } | undefined;
  if (!row) throw new FlowError(404, 'Page not found in this project');
  return row;
}

export function checkRequirement(db: DatabaseSync, projectId: string, id: string | null, scope?: Set<string> | null) {
  if (!id) return;
  if (!db.prepare('SELECT 1 FROM requirements WHERE id=? AND project_id=? AND deleted_at IS NULL').get(id, projectId)) {
    throw new FlowError(404, 'Requirement not found in this project');
  }
  if (scope && !scope.has(id)) throw new FlowError(403, '当前账号无权操作该需求范围');
}

export function checkRelatedPage(db: DatabaseSync, projectId: string, owner: ReturnType<typeof projectPage>, id: string, scope?: Set<string> | null) {
  const related = projectPage(db, projectId, id);
  checkRequirement(db, projectId, related.requirement_id, scope);
  if (crossEndpoint(owner, related)) throw new FlowError(400, '关联页面必须与当前页面同端，不允许跨端');
}

export function readFlowRule(db: DatabaseSync, projectId: string, id: string) {
  const row = db.prepare(`${SELECT_FLOW_RULES_SQL} WHERE r.project_id=? AND r.id=?`).get(projectId, id) as unknown as FlowRuleRow | undefined;
  if (!row) throw new FlowError(404, 'Flow rule not found');
  return mapFlowRuleRow(row);
}

function checkParent(db: DatabaseSync, projectId: string, pageId: string, id: string, parent: string | null, scope?: Set<string> | null) {
  const seen = new Set([id]);
  while (parent) {
    if (seen.has(parent)) throw new FlowError(400, '父规则不能自指或形成循环');
    seen.add(parent);
    const row = db.prepare('SELECT requirement_id, parent_rule_id FROM page_flow_rules WHERE id=? AND project_id=? AND page_id=?')
      .get(parent, projectId, pageId);
    if (!row) throw new FlowError(400, '父规则必须属于同一项目、同一页面');
    checkRequirement(db, projectId, row.requirement_id as string | null, scope);
    parent = row.parent_rule_id as string | null;
  }
}

const ruleColumns = {
  requirementId: 'requirement_id', parentRuleId: 'parent_rule_id', modalEntryFile: 'modal_entry_file',
  entryCode: 'entry_code', scenarioName: 'scenario_name', sourceType: 'source_type', sourcePageId: 'source_page_id',
  externalEntryType: 'external_entry_type', externalEntryLabel: 'external_entry_label', triggerLabel: 'trigger_label',
  conditionExpr: 'condition_expr', actionType: 'action_type', targetPageId: 'target_page_id',
  targetEntryCode: 'target_entry_code', feedbackText: 'feedback_text', paramsNote: 'params_note', sortOrder: 'sort_order'
};

// REST starts a write transaction; MCP calls this inside its batch transaction.
export function writeFlowRule(db: DatabaseSync, projectId: string, pageId: string, input: Partial<PageFlowRule>,
  options: { existing?: PageFlowRule; deferSync?: boolean; id?: string; scope?: Set<string> | null } = {}) {
  const { existing, scope } = options;
  const owner = projectPage(db, projectId, pageId);
  checkRequirement(db, projectId, owner.requirement_id, scope);
  if (existing) {
    if (existing.requirementId) {
      const requirement = db.prepare('SELECT id FROM requirements WHERE id=? AND project_id=? AND deleted_at IS NULL')
        .get(existing.requirementId, projectId);
      if (!requirement || (scope && !scope.has(existing.requirementId))) {
        throw new FlowError(403, '原规则所属需求超出当前账号的范围');
      }
    }
    for (const ref of [existing.sourcePageId, existing.targetPageId]) {
      if (!ref) continue;
      const related = db.prepare('SELECT requirement_id FROM pages WHERE project_id=? AND id=? AND deleted_at IS NULL')
        .get(projectId, ref);
      if (!related || (scope && !scope.has(String(related.requirement_id)))) {
        throw new FlowError(403, '原规则关联页面超出当前账号的范围');
      }
    }
  }
  const parsed = CreateFlowRuleSchema.safeParse({ ...existing, ...input, pageId });
  if (!parsed.success) throw new FlowError(400, parsed.error.issues[0].message);
  const body = parsed.data;
  const id = existing?.id ?? options.id ?? createId('fr');
  const requirementId = body.requirementId === undefined ? owner.requirement_id : body.requirementId || null;
  checkRequirement(db, projectId, requirementId, scope);
  for (const ref of [body.sourcePageId, body.targetPageId]) {
    if (ref) checkRelatedPage(db, projectId, owner, ref, scope);
  }
  checkParent(db, projectId, pageId, id, body.parentRuleId || null, scope);
  const typedFields = {
    sourcePageId: body.sourceType === 'page' ? body.sourcePageId || null : null,
    targetPageId: body.actionType === 'forward' ? body.targetPageId || null : null,
    targetEntryCode: body.actionType === 'forward' ? body.targetEntryCode : '',
    externalEntryLabel: body.sourceType === 'external' ? body.externalEntryLabel : '',
    externalEntryType: body.sourceType === 'external' ? body.externalEntryType || 'other' : '' };
  const values = { ...body, ...typedFields, requirementId, parentRuleId: body.parentRuleId || null,
    scenarioName: body.scenarioName || '主流程' };
  const keys = (Object.keys(ruleColumns) as Array<keyof typeof ruleColumns>).filter(key =>
    !existing || Object.hasOwn(input, key) || (Object.hasOwn(typedFields, key) && existing[key] !== values[key]));
  const columns = keys.map(k => ruleColumns[k]);
  const params = keys.map(k => values[k]);
  const ts = nowIso();
  if (!existing) {
    db.prepare(`INSERT INTO page_flow_rules (id, project_id, page_id, created_at, updated_at, ${columns.join(',')})
      VALUES (?, ?, ?, ?, ?, ${keys.map(() => '?').join(',')})`).run(id, projectId, pageId, ts, ts, ...params);
  } else if (keys.length) {
    db.prepare(`UPDATE page_flow_rules SET ${columns.map(c => c+'=?').join(',')}, updated_at=? WHERE project_id=? AND id=?`)
      .run(...params, ts, projectId, id);
  }
  if (!options.deferSync) syncPageLinksForPage(db, projectId, pageId);
  return readFlowRule(db, projectId, id);
}

export class CascadeConflict extends FlowError {
  constructor(public actualDescendantIds: string[]) {
    super(409, `删除范围已变化：当前会删除本规则及 ${actualDescendantIds.length} 条后代规则，请重新核对。`);
  }
}

export function deleteFlowRules(
  db: DatabaseSync, projectId: string, selection: { id: string; expectedDescendantIds?: string[]; expectedVersions?: Record<string, string>; requireSeen?: boolean } | { pageId: string; keepIds?: string[] }, scope?: Set<string> | null
) {
  const byId = 'id' in selection;
  const where = byId ? 'id=? AND project_id=?' : 'page_id=? AND project_id=? AND id NOT IN (SELECT value FROM json_each(?))';
  const args = [byId ? selection.id : selection.pageId, projectId];
  if (!byId) args.push(JSON.stringify(selection.keepIds ?? []));
  const affected = db.prepare(`WITH RECURSIVE descendants(id) AS (
    SELECT id FROM page_flow_rules WHERE ${where}
    UNION SELECT r.id FROM page_flow_rules r JOIN descendants d ON r.parent_rule_id=d.id
  ) SELECT r.* FROM page_flow_rules r JOIN descendants d ON r.id=d.id`).all(...args) as unknown as FlowRuleRow[];
  if (byId && !affected.length) throw new FlowError(404, 'Flow rule not found');
  const pages = new Set<string>();
  for (const rule of affected) {
    if (rule.project_id !== projectId) throw new FlowError(409, '级联涉及其他项目的旧规则');
    if (!pages.has(rule.page_id)) {
      const owner = projectPage(db, projectId, rule.page_id);
      checkRequirement(db, projectId, owner.requirement_id, scope);
      pages.add(rule.page_id);
    }
    if (scope) {
      if (rule.requirement_id && !scope.has(rule.requirement_id)) {
        throw new FlowError(403, '无法删除：规则所属需求超出当前账号的范围');
      }
      for (const [ref, label] of [[rule.source_page_id, '来源页'], [rule.target_page_id, '目标页']] as const) {
        if (!ref) continue;
        const page = db.prepare('SELECT requirement_id FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL').get(ref, projectId);
        if (!page || !scope.has(String(page.requirement_id))) {
          throw new FlowError(403, `无法删除：规则的${label}超出当前账号的需求范围`);
        }
      }
    }
    checkRequirement(db, projectId, rule.requirement_id);
  }
  if (byId && selection.requireSeen) {
    // v2.13.1: the formal review site shows a frozen release while deletes hit the live draft. The client
    // must say exactly which rules (root + branches) it saw and at which version; anything added,
    // removed or edited since then is refused so unpublished drafts are never deleted unseen.
    const seen = selection.expectedVersions;
    if (!seen) throw new FlowError(428, '页面内容已更新，请刷新页面后再删除');
    const live = new Map(affected.map(rule => [rule.id, rule.updated_at]));
    const sameSet = live.size === Object.keys(seen).length && [...live.keys()].every(id => id in seen);
    const sameVersions = sameSet && [...live].every(([id, at]) => seen[id] === at);
    if (!sameVersions) {
      throw new CascadeConflict(affected.map(rule => rule.id).filter(id => id !== selection.id).sort());
    }
  }
  if (byId && selection.expectedDescendantIds !== undefined) {
    const expected = new Set(selection.expectedDescendantIds);
    const actual = affected.map(rule => rule.id).filter(id => id !== selection.id).sort();
    if (actual.length !== expected.size || actual.some(id => !expected.has(id))) throw new CascadeConflict(actual);
  }
  db.prepare(`DELETE FROM page_flow_rules WHERE ${where}`).run(...args);
  if (!byId) pages.add(selection.pageId);
  for (const page of pages) syncPageLinksForPage(db, projectId, page);
  return affected.map(r => r.id);
}
