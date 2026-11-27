import { pageInScope } from '../../dev-collab/content-scope.js';
import { PRODUCT_TOOLS } from '../tools.js';
import { checkRequirement, projectPage, deleteFlowRules, FlowError, mapFlowRuleRow, SELECT_FLOW_RULES_SQL, writeFlowRule, type FlowRuleRow } from '../../page-graph/flow-rules.js';
import { syncPageLinksForPage } from '../../page-graph/flow-links.js';
import type { FlowActionType, FlowExternalEntryType, FlowSourceType, PageFlowRule } from '@persim/shared';
import { createId, sha256 } from '../../../utils/ids.js';
import { toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';

const VALID_EXTERNAL_TYPES: FlowExternalEntryType[] = [
  'qrcode',
  'miniprogram_launch',
  'app_launch',
  'push_msg',
  'share_card',
  'h5_link',
  'other'
];

interface FlowRuleJoinRow extends FlowRuleRow {
  page_code: string;
  page_title: string;
}

function seesRule(ctx: ProductToolContext, row: FlowRuleRow) {
  const scope = ctx.auth.allowedRequirementIds;
  return !scope || ((!row.requirement_id || scope.has(row.requirement_id)) &&
    [row.page_id, row.source_page_id, row.target_page_id].every(id => !id || pageInScope(ctx.db, ctx.auth, id)));
}

function formatFlowRuleForMcp(row: FlowRuleJoinRow) {
  const rule = mapFlowRuleRow(row);
  return { ...rule, pageCode: row.page_code, pageTitle: row.page_title, externalChannel: rule.externalEntryType,
    conditionLabel: rule.conditionExpr, targetSubView: rule.targetEntryCode, toastText: rule.feedbackText, note: rule.paramsNote };
}

function normalizeExternalChannel(raw?: string | null): FlowExternalEntryType {
  const v = String(raw ?? '').trim().toLowerCase();
  if (VALID_EXTERNAL_TYPES.includes(v as FlowExternalEntryType)) {
    return v as FlowExternalEntryType;
  }
  if (v.includes('qr') || v.includes('扫码')) return 'qrcode';
  if (v.includes('mini') || v.includes('小程序')) return 'miniprogram_launch';
  if (v.includes('app')) return 'app_launch';
  if (v.includes('push') || v.includes('推送') || v.includes('消息')) return 'push_msg';
  if (v.includes('share') || v.includes('分享')) return 'share_card';
  if (v.includes('h5') || v.includes('link') || v.includes('链接')) return 'h5_link';
  return 'other';
}

function resolvePageByCodeInProject(
  ctx: ProductToolContext,
  projectId: string,
  pageCode: string
): { id: string; code: string; title: string } | undefined {
  return ctx.db
    .prepare(
      `SELECT id, code, title
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL
         AND (
           LOWER(code) = LOWER(?)
           OR (legacy_code != '' AND LOWER(legacy_code) = LOWER(?))
           OR (base_code != '' AND LOWER(base_code) = LOWER(?))
         )
       ORDER BY
         CASE
           WHEN LOWER(code) = LOWER(?) THEN 0
           WHEN legacy_code != '' AND LOWER(legacy_code) = LOWER(?) THEN 1
           ELSE 2
         END,
         version_num DESC,
         confirmed_version DESC,
         updated_at DESC
       LIMIT 1`
    )
    .get(projectId, pageCode, pageCode, pageCode, pageCode, pageCode) as
    | { id: string; code: string; title: string }
    | undefined;
}

export function handleListPageFlowRules(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const rawProjectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  const requirementId = typeof args.requirementId === 'string' ? args.requirementId.trim() : '';
  const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
  const rawDirection = typeof args.direction === 'string' ? args.direction.trim().toLowerCase() : 'both';
  const direction: 'outgoing' | 'incoming' | 'both' =
    rawDirection === 'outgoing' || rawDirection === 'incoming' ? rawDirection : 'both';

  let projectId = '';
  if (rawProjectId) {
    const proj = db
      .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
      .get(rawProjectId, rawProjectId) as { id: string } | undefined;
    if (!proj) {
      return toolResult({ error: `Project not found: ${rawProjectId}` }, true);
    }
    projectId = proj.id;
  } else if (pageId) {
    const pg = db
      .prepare('SELECT project_id FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(pageId) as { project_id: string } | undefined;
    if (!pg) {
      return toolResult({ error: `Page not found: ${pageId}` }, true);
    }
    projectId = pg.project_id;
  } else if (requirementId) {
    const req = db
      .prepare('SELECT project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as { project_id: string } | undefined;
    if (!req) {
      return toolResult({ error: `Requirement not found: ${requirementId}` }, true);
    }
    projectId = req.project_id;
  } else if (auth.tokenProjectId) {
    projectId = auth.tokenProjectId;
  } else {
    return toolResult({ error: 'projectId, requirementId, or pageId is required' }, true);
  }

  if (auth.tokenProjectId && projectId !== auth.tokenProjectId) {
    return toolResult({ error: '目标项目超出当前产品令牌的授权范围' }, true);
  }

  const conditions = ['r.project_id = ?'];
  const params: string[] = [projectId];

  if (requirementId) {
    checkRequirement(db, projectId, requirementId);
    conditions.push('r.requirement_id = ?');
    params.push(requirementId);
  }
  if (pageId) {
    projectPage(db, projectId, pageId);
    if (direction === 'outgoing') {
      conditions.push('(r.page_id = ? OR r.source_page_id = ?)');
      params.push(pageId, pageId);
    } else if (direction === 'incoming') {
      conditions.push('r.target_page_id = ?');
      params.push(pageId);
    } else {
      conditions.push('(r.page_id = ? OR r.source_page_id = ? OR r.target_page_id = ?)');
      params.push(pageId, pageId, pageId);
    }
  }

  const rows = db
    .prepare(
      `${SELECT_FLOW_RULES_SQL}
       WHERE ${conditions.join(' AND ')}
       ORDER BY r.sort_order ASC, r.created_at ASC, r.id ASC`
    )
    .all(...params) as unknown as FlowRuleJoinRow[];

  const rules = rows.filter(r => seesRule(ctx, r)).map(formatFlowRuleForMcp);
  return toolResult({
    projectId,
    count: rules.length,
    direction,
    rules
  });
}

const batchItemSchema = PRODUCT_TOOLS.find(tool => tool.name === 'upsert_page_flow_rules')!.inputSchema.properties.rules.items;

// The handler also accepts these legacy names. Give them the same input contract as their published aliases.
const fields = batchItemSchema.properties;
const batchFields = { ...fields, externalEntryType: fields.externalChannel, conditionExpr: fields.conditionLabel,
  targetEntryCode: fields.targetSubView, feedbackText: fields.toastText, paramsNote: fields.note };

function validateBatchItems(rules: unknown[]) {
  for (const [index, item] of rules.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return `rules[${index}] must be an object`;
    const row = item as Record<string, unknown>;
    for (const key of batchItemSchema.required) {
      if (!Object.hasOwn(row, key)) return `rules[${index}].${key} is required`;
    }
    for (const [key, field] of Object.entries(batchFields)) {
      if (!Object.hasOwn(row, key)) continue;
      const value = row[key];
      if (value === null && Array.isArray(field.type) && field.type.includes('null')) continue;
      if (typeof value !== 'string') return `rules[${index}].${key} must be ${[field.type].flat().join(' or ')}`;
      if ('enum' in field && !field.enum.some(option => option === value)) return `rules[${index}].${key} must be one of ${field.enum.join(', ')}`;
    }
  }
}

export function handleUpsertPageFlowRules(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const pageId = typeof args.pageId === 'string' ? args.pageId.trim() : '';
  if (!pageId) {
    return toolResult({ error: 'pageId is required' }, true);
  }
  if (!Array.isArray(args.rules)) {
    return toolResult({ error: 'rules array is required' }, true);
  }

  if (Object.hasOwn(args, 'projectId') && typeof args.projectId !== 'string') {
    return toolResult({ error: 'projectId must be a string' }, true);
  }
  const invalidItem = validateBatchItems(args.rules);
  if (invalidItem) return toolResult({ error: invalidItem }, true);

  const pageRow = db
    .prepare('SELECT id, project_id, requirement_id, code, title FROM pages WHERE id = ? AND deleted_at IS NULL')
    .get(pageId) as
    | { id: string; project_id: string; requirement_id: string | null; code: string; title: string }
    | undefined;
  if (!pageRow) {
    return toolResult({ error: `Page not found: ${pageId}` }, true);
  }

  const rawProjectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  if (rawProjectId) {
    const proj = db
      .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
      .get(rawProjectId, rawProjectId) as { id: string } | undefined;
    if (!proj) {
      return toolResult({ error: `Project not found: ${rawProjectId}` }, true);
    }
    if (proj.id !== pageRow.project_id) {
      return toolResult({ error: `Page ${pageId} does not belong to project ${rawProjectId}` }, true);
    }
  }

  if (auth.tokenProjectId && pageRow.project_id !== auth.tokenProjectId) {
    return toolResult({ error: '目标项目超出当前产品令牌的授权范围' }, true);
  }

  const mode = Object.hasOwn(args, 'mode') ? args.mode : 'append';
  if (mode !== 'replace' && mode !== 'append') {
    return toolResult({ error: 'mode must be replace or append' }, true);
  }

  const preparedRules: Array<{ id: string; parent: string | null; input: Partial<PageFlowRule> }> = [];
  const aliases = new Map<string, string>();

  for (let i = 0; i < args.rules.length; i += 1) {
    const item = args.rules[i] as Record<string, unknown>;
    const sourceType = (item.sourceType ?? 'page') as FlowSourceType;
    const actionType = item.actionType as FlowActionType;

    const triggerLabel = typeof item.triggerLabel === 'string' ? item.triggerLabel.trim() : '';
    if (!triggerLabel) {
      return toolResult({ error: `rules[${i}].triggerLabel is required` }, true);
    }

    const rawExternalChannel =
      typeof item.externalChannel === 'string' && item.externalChannel.trim()
        ? item.externalChannel.trim()
        : typeof item.externalEntryType === 'string'
          ? item.externalEntryType.trim()
          : '';
    const externalEntryType =
      sourceType === 'external' ? normalizeExternalChannel(rawExternalChannel) : '';
    const rawExternalLabel =
      typeof item.externalEntryLabel === 'string' ? item.externalEntryLabel.trim() : '';
    const externalEntryLabel =
      sourceType === 'external' ? rawExternalLabel || rawExternalChannel : '';

    function resolveRef(id: unknown, code: unknown): string | null {
      if (typeof id === 'string' && id.trim()) return id.trim();
      if (typeof code !== 'string' || !code.trim()) return null;
      const page = resolvePageByCodeInProject(ctx, pageRow!.project_id, code.trim());
      if (!page) throw new FlowError(404, `rules[${i}]: Page code not found in project: ${code}`);
      return page.id;
    }
    const sourcePageId = resolveRef(item.sourcePageId, item.sourcePageCode) ?? (sourceType === 'page' ? pageId : null);
    const targetPageId = resolveRef(item.targetPageId, item.targetPageCode);
    if (auth.allowedRequirementIds && ((item.requirementId && !auth.allowedRequirementIds.has(String(item.requirementId))) ||
      [sourcePageId, targetPageId].some(id => id && !pageInScope(db, auth, id)))) {
      throw new FlowError(403, '规则目标超出当前令牌的授权范围');
    }
    const conditionExpr =
      typeof item.conditionLabel === 'string' && item.conditionLabel.trim()
        ? item.conditionLabel.trim()
        : typeof item.conditionExpr === 'string'
          ? item.conditionExpr.trim()
          : '';
    const targetEntryCode =
      typeof item.targetSubView === 'string' && item.targetSubView.trim()
        ? item.targetSubView.trim()
        : typeof item.targetEntryCode === 'string'
          ? item.targetEntryCode.trim()
          : '';
    const feedbackText =
      typeof item.toastText === 'string' && item.toastText.trim()
        ? item.toastText.trim()
        : typeof item.feedbackText === 'string'
          ? item.feedbackText.trim()
          : '';
    const paramsNote =
      typeof item.note === 'string' && item.note.trim()
        ? item.note.trim()
        : typeof item.paramsNote === 'string'
          ? item.paramsNote.trim()
          : '';
    const scenarioName =
      typeof item.scenarioName === 'string' && item.scenarioName.trim()
        ? item.scenarioName.trim()
        : '主流程';
    const entryCode = typeof item.entryCode === 'string' ? item.entryCode.trim() : '';

    const id = createId('fr');
    const alias = typeof item.id === 'string' ? item.id.trim() : '';
    if (alias && aliases.has(alias)) throw new FlowError(400, `Duplicate batch rule id: ${alias}`);
    if (alias) aliases.set(alias, id);
    preparedRules.push({ id, parent: String(item.parentRuleId ?? '').trim() || null, input: {
      requirementId: item.requirementId === undefined ? pageRow.requirement_id : String(item.requirementId ?? '').trim() || null,
      modalEntryFile: String(item.modalEntryFile ?? '').trim(),
      entryCode,
      scenarioName,
      sourceType,
      sourcePageId,
      externalEntryType,
      externalEntryLabel,
      triggerLabel,
      conditionExpr,
      actionType,
      targetPageId,
      targetEntryCode,
      feedbackText,
      paramsNote
    } });
  }

  if (auth.allowedRequirementIds) {
    const existing = db.prepare('SELECT * FROM page_flow_rules WHERE page_id=? AND project_id=?').all(pageId, pageRow.project_id) as unknown as FlowRuleRow[];
    if (mode === 'replace' && existing.some(row => !seesRule(ctx, row))) throw new FlowError(403, '无法替换当前令牌授权范围外的规则');
    for (const rule of preparedRules) {
      if (rule.parent && !aliases.has(rule.parent) && !existing.some(row => row.id === rule.parent && seesRule(ctx, row))) {
        throw new FlowError(403, '父规则超出当前令牌的授权范围');
      }
    }
  }
  if (mode === 'replace') {
    const existing = db.prepare('SELECT * FROM page_flow_rules WHERE page_id=? AND project_id=? ORDER BY id')
      .all(pageId, pageRow.project_id);
    const revision = sha256(JSON.stringify([pageId, existing, args.rules]));
    if (args.preview === true) {
      return toolResult({ preview: true, revision, removedRules: existing.map(row => ({ id: row.id, triggerLabel: row.trigger_label })) });
    }
    if ((existing.length || args.expectedRuleRevision !== undefined) && args.expectedRuleRevision !== revision) {
      return toolResult({ error: '整页替换前请 preview 核对删除清单，再传回同一批规则与 expectedRuleRevision' }, true);
    }
  } else if (args.preview === true) {
    return toolResult({ error: 'preview requires replace mode' }, true);
  }
  let startOrder = 0;
  if (mode === 'append') {
    const maxRow = db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM page_flow_rules WHERE project_id = ? AND page_id = ?'
      )
      .get(pageRow.project_id, pageRow.id) as { max_order: number } | undefined;
    startOrder = Number(maxRow?.max_order ?? -1) + 1;
  }

  // Allocate rows before resolving batch-local parent IDs so children may appear first.
  const saved = preparedRules.map(({ id, input }, index) => writeFlowRule(db, pageRow.project_id, pageId,
    { ...input, sortOrder: startOrder + index }, { id, deferSync: true }));
  for (const [index, { parent }] of preparedRules.entries()) {
    if (!parent) continue;
    if (mode === 'replace' && !aliases.has(parent)) {
      throw new FlowError(400, '替换模式的父规则必须来自本批次');
    }
    writeFlowRule(db, pageRow.project_id, pageId, { parentRuleId: aliases.get(parent) ?? parent },
      { existing: saved[index], deferSync: true });
  }
  // The enclosing transaction keeps these rows private until every field and parent chain is valid.
  if (mode === 'replace') {
    deleteFlowRules(db, pageRow.project_id, { pageId, keepIds: saved.map(rule => rule.id) });
  } else {
    syncPageLinksForPage(db, pageRow.project_id, pageId);
  }

  const savedRows = db
    .prepare(
      `${SELECT_FLOW_RULES_SQL}
       WHERE r.project_id = ? AND r.page_id = ?
       ORDER BY r.sort_order ASC, r.created_at ASC, r.id ASC`
    )
    .all(pageRow.project_id, pageRow.id) as unknown as FlowRuleJoinRow[];

  const savedRules = savedRows.filter(r => seesRule(ctx, r)).map(formatFlowRuleForMcp);
  return toolResult({
    ok: true,
    projectId: pageRow.project_id,
    pageId: pageRow.id,
    pageCode: pageRow.code,
    mode,
    count: savedRules.length,
    rules: savedRules
  });
}
