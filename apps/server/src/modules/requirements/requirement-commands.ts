import { lintPrdMarkdownDraft } from '../drafts/lint.js';
import { recordWorkOrderOutput, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { allocateNextRequirementCode, createId, nowIso } from '../../utils/ids.js';
import { externalDraftPrecondition, saveWorkingDraft } from '../drafts/service.js';
import { isValidProjectPriority } from '../project-config/dictionaries.js';
import { getDefaultProjectStatus, lifecycleForReviewStatus, isValidProjectStatus, isValidRequirementLifecycleOrCustomStatus } from '../project-config/status-config.js';
import { LIFECYCLE_TO_REVIEW_STATUS } from './requirement-model.js';
import { CommandError } from '../../utils/command.js';

interface RequirementInput {
  title?: string;
  code?: string;
  endpointId?: string | null;
  endpointIds?: string[];
  status?: string;
  reviewStatus?: string;
  priority?: string;
  docMode?: string;
  summary?: string;
  jtbdJson?: string | null;
  pinned?: boolean;
  appetiteDays?: number | null;
  primaryKpiId?: string | null;
  initialPrdMarkdown?: string;
  /** REST only: the `updatedAt` the editor loaded. A mismatch means someone saved in between → 409. */
  expectedUpdatedAt?: string;
}

export interface RequirementPatchTarget {
  id: string;
  project_id: string;
  code: string;
  title: string;
  status: string;
  review_status: string;
}

export interface ProductCommandOptions {
  source: 'mcp';
  timestamp: string;
  actor: string;
  workOrder?: WorkOrderRow;
}

type Options = { source: 'rest'; actor: string } | ProductCommandOptions;

function resolveEndpointIds(db: DatabaseSync, projectId: string, body: RequirementInput, single: string | null | undefined) {
  const ids = Array.isArray(body.endpointIds)
    ? [...new Set(body.endpointIds.map(id => String(id ?? '').trim()).filter(Boolean))]
    : single ? [single] : [];
  const lookup = db.prepare('SELECT 1 FROM endpoints WHERE project_id=? AND id=?');
  for (const id of [...ids, ...(single ? [single] : [])]) {
    if (!lookup.get(projectId, id)) throw new CommandError(`端不存在或不属于本项目：${id}`, 400);
  }
  return ids;
}

function checkStatus(db: DatabaseSync, projectId: string, status: string) {
  if (!isValidRequirementLifecycleOrCustomStatus(db, projectId, status)) {
    throw new CommandError(`无效的需求状态：${status}`, 400);
  }
  return status;
}

function checkReviewStatus(db: DatabaseSync, projectId: string, value: string) {
  const status = String(value).trim();
  if (!isValidProjectStatus(db, projectId, 'requirement', status)) {
    throw new CommandError(`无效的需求评审状态：${status}`, 400);
  }
  return status;
}

function reviewStatusForLifecycle(db: DatabaseSync, projectId: string, status: string) {
  return LIFECYCLE_TO_REVIEW_STATUS[status] ??
    (isValidProjectStatus(db, projectId, 'requirement', status) ? status : null);
}

function checkPriority(db: DatabaseSync, projectId: string, priority: string) {
  if (!isValidProjectPriority(db, projectId, priority)) {
    throw new CommandError(`无效的优先级：${priority}`, 400);
  }
  return priority;
}

function resolveAppetiteDays(raw: unknown): number | null {
  if (raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  throw new CommandError('需求时间预算（appetiteDays）必须为正整数或 null', 400);
}

function resolvePrimaryKpiId(db: DatabaseSync, projectId: string, raw: unknown): string | null {
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new CommandError('关联的主 KPI 标识必须为字符串或 null', 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const exists = db.prepare('SELECT 1 FROM project_kpis WHERE id = ? AND project_id = ?').get(trimmed, projectId);
  if (!exists) {
    throw new CommandError(`关联的主 KPI 不存在或不属于本项目：${trimmed}`, 400);
  }
  return trimmed;
}

// Each entry point resolves its fields in its original validation order.
function createFields(db: DatabaseSync, projectId: string, body: RequirementInput, options: Options) {
  const requestedPriority = typeof body.priority === 'string' ? body.priority.trim() : '';
  if (options.source === 'mcp') {
    const id = createId('req');
    const code = (typeof body.code === 'string' && body.code.trim()) || allocateNextRequirementCode(db, projectId);
    const priority = checkPriority(db, projectId, requestedPriority.slice(0, 32) || (options.workOrder?.priority ?? 'p1'));
    // Status is human-only: agents and scripts always start a requirement at the project default.
    const reviewStatus = getDefaultProjectStatus(db, projectId, 'requirement');
    // requirements.status is the lifecycle column: store the lifecycle the default review status maps to.
    const status = checkStatus(db, projectId, lifecycleForReviewStatus(reviewStatus));
    const summary = String(body.summary ?? options.workOrder?.goal ?? '').trim();
    const endpointIds = resolveEndpointIds(db, projectId, body, typeof body.endpointId === 'string' ? body.endpointId.trim() : null);
    return { id, code, ts: options.timestamp, priority, status, reviewStatus, summary, endpointIds, endpointId: endpointIds[0] ?? null };
  }

  const defaultStatus = getDefaultProjectStatus(db, projectId, 'requirement');
  const status = body.status === undefined
    ? checkStatus(db, projectId, lifecycleForReviewStatus(defaultStatus))
    : checkStatus(db, projectId, String(body.status).trim());
  let reviewStatus = defaultStatus;
  if (body.reviewStatus !== undefined) reviewStatus = checkReviewStatus(db, projectId, body.reviewStatus);
  else if (body.status !== undefined) reviewStatus = reviewStatusForLifecycle(db, projectId, status) ?? defaultStatus;
  const endpointIds = resolveEndpointIds(db, projectId, body, body.endpointId);
  const endpointId = endpointIds[0] ?? null;
  const code = (body.code && body.code.trim()) || allocateNextRequirementCode(db, projectId);
  const id = createId('req');
  const ts = nowIso();
  const priority = checkPriority(db, projectId, requestedPriority || 'p1');
  return { id, code, ts, priority, status, reviewStatus, summary: String(body.summary ?? '').trim(), endpointIds, endpointId };
}

/**
 * Idempotently appends an endpointId to a requirement's endpoint_ids_json (and sets endpoint_id when empty).
 * Called when pages or flows under the requirement reference an endpoint so share links and filters never miss it.
 */
export function ensureRequirementEndpoint(
  db: DatabaseSync,
  requirementId: string | null | undefined,
  endpointId: string | null | undefined,
  ts: string
): boolean {
  const reqId = typeof requirementId === 'string' ? requirementId.trim() : '';
  const epId = typeof endpointId === 'string' ? endpointId.trim() : '';
  if (!reqId || !epId) return false;
  const row = db
    .prepare('SELECT project_id, endpoint_id, endpoint_ids_json FROM requirements WHERE id = ? AND deleted_at IS NULL')
    .get(reqId) as { project_id: string; endpoint_id: string | null; endpoint_ids_json: string | null } | undefined;
  if (!row) return false;
  const exists = db.prepare('SELECT 1 FROM endpoints WHERE id = ? AND project_id = ?').get(epId, row.project_id);
  if (!exists) return false;
  let list: string[] = [];
  if (row.endpoint_ids_json) {
    try {
      const parsed = JSON.parse(row.endpoint_ids_json);
      if (Array.isArray(parsed)) {
        list = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      }
    } catch {
      list = [];
    }
  }
  if (row.endpoint_id && !list.includes(row.endpoint_id)) {
    list.unshift(row.endpoint_id);
  }
  if (list.includes(epId) && row.endpoint_id) return false;
  const nextList = list.includes(epId) ? list : [...list, epId];
  const nextPrimary = row.endpoint_id || nextList[0] || epId;
  db.prepare('UPDATE requirements SET endpoint_id = ?, endpoint_ids_json = ?, updated_at = ? WHERE id = ?').run(
    nextPrimary,
    JSON.stringify(nextList),
    ts,
    reqId
  );
  return true;
}

export function createRequirement(db: DatabaseSync, projectId: string, body: RequirementInput, options: Options): string {
  if (!db.isTransaction) return runTransaction(db, () => createRequirement(db, projectId, body, options));
  const mcp = options.source === 'mcp';
  const title = String(body.title ?? (mcp ? options.workOrder?.title : '') ?? '').trim();
  if (!title) {
    throw new CommandError(mcp ? 'title is required when creating a new requirement' : '请填写需求标题', 400);
  }
  const { id, code, ts, priority, status, reviewStatus, summary, endpointIds, endpointId } = createFields(db, projectId, body, options);
  const docMode = body.docMode === 'quick_spec' ? 'quick_spec' : 'prd';
  if (db.prepare('SELECT 1 FROM requirements WHERE project_id=? AND code=?').get(projectId, code)) {
    throw new CommandError(`项目 ${projectId} 内的需求编号 ${code} 已存在`, 409);
  }
  const pinnedVal = !mcp && body.pinned ? 1 : 0;
  const appetiteDays = body.appetiteDays !== undefined ? resolveAppetiteDays(body.appetiteDays) : null;
  const primaryKpiId = body.primaryKpiId !== undefined ? resolvePrimaryKpiId(db, projectId, body.primaryKpiId) : null;
  db.prepare(
    `INSERT INTO requirements (
       id, project_id, endpoint_id, endpoint_ids_json, code, title, status, review_status, priority, doc_mode,
       jtbd_json, summary, pinned, appetite_days, primary_kpi_id, confirmed_version, confirmed_at, prd_score, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`
  ).run(id, projectId, endpointId, JSON.stringify(endpointIds), code, title, status, reviewStatus, priority,
    docMode, mcp ? null : body.jtbdJson ?? null, summary, pinnedVal, appetiteDays, primaryKpiId, ts, ts);

  if (!mcp && typeof body.initialPrdMarkdown === 'string' && body.initialPrdMarkdown.trim()) {
    saveWorkingDraft(db, {
      projectId, entityType: 'requirement_prd', entityId: id, content: body.initialPrdMarkdown,
      note: '初始 PRD 草稿', updatedBy: options.actor
    });
  }
  return id;
}

export function updateRequirement(db: DatabaseSync, existing: RequirementPatchTarget, body: RequirementInput, options: Options) {
  const projectId = existing.project_id;
  const mcp = options.source === 'mcp';
  const fields: Record<string, string | number | null> = {};
  if (typeof body.title === 'string' && body.title.trim()) fields.title = body.title.trim();
  if (Array.isArray(body.endpointIds) || (mcp ? typeof body.endpointId === 'string' : body.endpointId !== undefined)) {
    const single = mcp && typeof body.endpointId === 'string' ? body.endpointId.trim() : body.endpointId;
    const ids = resolveEndpointIds(db, projectId, body, single);
    fields.endpoint_id = ids[0] ?? null;
    fields.endpoint_ids_json = JSON.stringify(ids);
  }
  let nextReviewStatus: string | null = null;
  // Status is human-only: an agent (MCP) update never touches status or review_status.
  if (!mcp && body.status !== undefined) {
    fields.status = checkStatus(db, projectId, String(body.status).trim());
    if (!body.reviewStatus) nextReviewStatus = reviewStatusForLifecycle(db, projectId, fields.status);
  }
  if (!mcp && body.reviewStatus !== undefined) {
    nextReviewStatus = checkReviewStatus(db, projectId, body.reviewStatus);
    if (body.status === undefined) fields.status = lifecycleForReviewStatus(nextReviewStatus);
  }
  if (nextReviewStatus && nextReviewStatus !== existing.review_status) fields.review_status = nextReviewStatus;
  if (typeof body.priority === 'string' && body.priority.trim()) {
    fields.priority = checkPriority(db, projectId, body.priority.trim().slice(0, 32));
  }
  if (body.docMode === 'prd' || body.docMode === 'quick_spec') fields.doc_mode = body.docMode;
  if (typeof body.summary === 'string') fields.summary = body.summary.trim();
  if (!mcp && body.jtbdJson !== undefined) fields.jtbd_json = body.jtbdJson;
  if (!mcp && typeof body.pinned === 'boolean') fields.pinned = body.pinned ? 1 : 0;
  if (body.appetiteDays !== undefined) fields.appetite_days = resolveAppetiteDays(body.appetiteDays);
  if (body.primaryKpiId !== undefined) fields.primary_kpi_id = resolvePrimaryKpiId(db, projectId, body.primaryKpiId);

  if (!Object.keys(fields).length) return;
  function write(ts: string) {
    fields.updated_at = ts;
    const assignments = Object.keys(fields).map(column => `${column} = ?`).join(', ');
    db.prepare(`UPDATE requirements SET ${assignments} WHERE id = ?`).run(...Object.values(fields), existing.id);
  }
  if (mcp) return write(options.timestamp); // The caller already holds the product-tool transaction.
  runTransaction(db, () => {
    const current = db.prepare('SELECT updated_at FROM requirements WHERE id = ?').get(existing.id) as { updated_at: string } | undefined;
    if (typeof body.expectedUpdatedAt === 'string' && body.expectedUpdatedAt) {
      if (current && current.updated_at !== body.expectedUpdatedAt) {
        throw new CommandError('这条需求刚被其他人修改过。请关闭弹窗、重新打开后再保存，以免覆盖对方的改动。', 409);
      }
    }
    // updatedAt doubles as the version for that check, so every write must move it forward, even
    // two writes within the same millisecond.
    let ts = nowIso();
    const previous = current ? Date.parse(current.updated_at) : NaN;
    if (Number.isFinite(previous) && Date.parse(ts) <= previous) ts = new Date(previous + 1).toISOString();
    write(ts);
    db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, projectId);
    if (fields.review_status) {
      const previousStatus = existing.review_status || 'organizing';
      logAudit(db, {
        projectId, actor: options.actor, action: 'review.status_changed', entityType: 'requirement', entityId: existing.id,
        payload: {
          kind: 'requirement', code: existing.code, title: body.title?.trim() || existing.title,
          from: previousStatus, to: nextReviewStatus, previousStatus, reviewStatus: nextReviewStatus, origin: 'workbench'
        }
      });
    }
  });
}

export function saveRequirementToolOutput(
  db: DatabaseSync, requirementId: string, args: Record<string, unknown>, options: ProductCommandOptions
) {
  const { actor, workOrder: wo, timestamp: ts } = options;
  const reqRow = db
    .prepare(
      'SELECT id, project_id, code, title, status, priority, doc_mode, summary, appetite_days, primary_kpi_id FROM requirements WHERE id = ? AND deleted_at IS NULL'
    )
    .get(requirementId) as {
    id: string;
    project_id: string;
    code: string;
    title: string;
    status: string;
    priority: string;
    doc_mode: string;
    summary: string;
    appetite_days: number | null;
    primary_kpi_id: string | null;
  };

  if (wo) {
    if (wo.requirement_id !== reqRow.id) {
      db.prepare('UPDATE work_orders SET requirement_id = ?, updated_at = ? WHERE id = ?').run(
        reqRow.id,
        ts,
        wo.id
      );
    }
    recordWorkOrderOutput(db, wo.id, {
      type: 'requirement',
      id: reqRow.id,
      code: reqRow.code,
      title: reqRow.title,
      updatedAt: ts
    });
  }

  let revision: string | null = null;
  let prdScore: number | null = null;
  let lint = null;
  if (typeof args.prdMarkdown === 'string' && args.prdMarkdown.trim()) {
    const saved = saveWorkingDraft(db, {
      ...externalDraftPrecondition(args.expectedRevision),
      projectId: reqRow.project_id,
      entityType: 'requirement_prd',
      entityId: reqRow.id,
      content: args.prdMarkdown,
      note: typeof args.note === 'string' ? args.note : 'MCP 同步唯一 PRD',
      updatedBy: actor
    });
    revision = saved.draft.revision;
    prdScore = saved.grade?.score ?? null;
    lint = lintPrdMarkdownDraft(args.prdMarkdown, {
      db,
      projectId: reqRow.project_id,
      entityId: reqRow.id
    });
    if (wo) {
      recordWorkOrderOutput(db, wo.id, {
        type: 'prd',
        id: reqRow.id,
        code: reqRow.code,
        title: `${reqRow.title} (PRD)`,
        updatedAt: ts
      });
    }
  }

  const resolvedDocMode: 'prd' | 'quick_spec' =
    reqRow.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd';

  return {
    docMode: resolvedDocMode,
    requirement: {
      ...reqRow,
      docMode: resolvedDocMode,
      appetiteDays: reqRow.appetite_days ?? null,
      primaryKpiId: reqRow.primary_kpi_id ?? null
    },
    revision,
    prdSaved: Boolean(typeof args.prdMarkdown === 'string' && args.prdMarkdown.trim()),
    prdScore,
    ...(lint ? { lint } : {})
  };
}
