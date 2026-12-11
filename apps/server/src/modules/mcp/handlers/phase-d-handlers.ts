/** Phase D Product MCP handlers: dev issues, structured acceptance criteria, and tracking events. */
import type { TrackingEventProperty, TrackingEventStatus } from '@persim/shared';
import { CommandError } from '../../../utils/command.js';
import { logAudit } from '../../../utils/crypto.js';
import { createId, nowIso } from '../../../utils/ids.js';
import { PROJECT_NOT_FOUND, resolveActiveProject } from '../../../utils/primitives.js';
import { ARCHIVED_MESSAGE, projectArchived } from '../../../utils/project-archive.js';
import { listTrackingEvents, upsertTrackingEvent } from '../../lifecycle/tracking-service.js';
import { getOpenDevIssueStatuses } from '../../project-config/dictionaries.js';
import { readAcceptanceItems } from '../../requirements/acceptance-items.js';
import { toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';

const DEV_ISSUE_SELECT = `id, project_id AS projectId, requirement_id AS requirementId,
  contract_id AS contractId, page_id AS pageId, work_order_id AS workOrderId,
  from_track AS fromTrack, to_track AS toTrack, category, title, description,
  reply, status, created_at AS createdAt, updated_at AS updatedAt`;

interface DevIssueDto {
  id: string;
  projectId: string;
  requirementId: string | null;
  contractId: string | null;
  pageId: string | null;
  workOrderId: string | null;
  fromTrack: string;
  toTrack: string;
  category: string;
  title: string;
  description: string;
  reply: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

const VALID_DEV_ISSUE_REPLY_STATUSES = new Set(['open', 'resolved', 'wontfix']);
const VALID_AC_STATUSES = new Set(['pending', 'passed', 'failed', 'waived']);

function resolveAuthorizedProject(
  ctx: ProductToolContext,
  rawProjectId: unknown,
  fallbackProjectId?: string
): { ok: true; projectId: string } | { ok: false; result: ProductToolResult } {
  const pinnedId =
    ctx.auth.tokenProjectId ??
    (ctx.auth.projectScope?.size === 1 ? [...ctx.auth.projectScope][0] : '');
  const ref =
    typeof rawProjectId === 'string' && rawProjectId.trim()
      ? rawProjectId.trim()
      : fallbackProjectId || pinnedId;
  if (!ref) {
    return { ok: false, result: toolResult({ error: '请提供 projectId' }, true) };
  }
  const project = resolveActiveProject(ctx.db, ref);
  if (!project) {
    return { ok: false, result: toolResult({ error: PROJECT_NOT_FOUND }, true) };
  }
  if (ctx.auth.projectScope && !ctx.auth.projectScope.has(project.id)) {
    return {
      ok: false,
      result: toolResult({ error: '请求的资源超出当前令牌的项目授权范围' }, true),
    };
  }
  return { ok: true, projectId: project.id };
}

export function handleListDevIssues(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const resolved = resolveAuthorizedProject(ctx, args.projectId);
  if (!resolved.ok) return resolved.result;
  const { projectId } = resolved;

  const statusFilter =
    typeof args.status === 'string' && args.status.trim() ? args.status.trim() : 'open';
  if (!['open', 'resolved', 'wontfix', 'all'].includes(statusFilter)) {
    return toolResult({ error: `无效的 status 参数：${statusFilter}` }, true);
  }

  const requirementId =
    typeof args.requirementId === 'string' && args.requirementId.trim()
      ? args.requirementId.trim()
      : '';
  const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? args.limit : 50;
  const limit = Math.max(1, Math.min(100, Math.floor(rawLimit)));

  const clauses: string[] = ['project_id = ?'];
  const params: Array<string | number> = [projectId];

  if (requirementId) {
    clauses.push('requirement_id = ?');
    params.push(requirementId);
  }
  if (statusFilter === 'open') {
    const openStatuses = getOpenDevIssueStatuses(ctx.db, projectId);
    const list = openStatuses.length > 0 ? openStatuses : ['open'];
    clauses.push(`status IN (${list.map(() => '?').join(', ')})`);
    params.push(...list);
  } else if (statusFilter !== 'all') {
    clauses.push('status = ?');
    params.push(statusFilter);
  }

  const rows = ctx.db
    .prepare(
      `SELECT ${DEV_ISSUE_SELECT} FROM dev_issues
       WHERE ${clauses.join(' AND ')}
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`
    )
    .all(...params, limit) as unknown as DevIssueDto[];

  return toolResult({
    projectId,
    issues: rows,
  });
}

export function handleReplyDevIssue(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const issueId = typeof args.issueId === 'string' ? args.issueId.trim() : '';
  const reply = typeof args.reply === 'string' ? args.reply.trim() : '';
  if (!issueId) return toolResult({ error: '请提供 issueId' }, true);
  if (!reply) return toolResult({ error: '请提供回复内容（reply）' }, true);

  const rawStatus =
    typeof args.status === 'string' && args.status.trim() ? args.status.trim() : undefined;
  if (rawStatus !== undefined && !VALID_DEV_ISSUE_REPLY_STATUSES.has(rawStatus)) {
    return toolResult({ error: 'status 仅支持 open / resolved / wontfix' }, true);
  }

  const existing = ctx.db
    .prepare(`SELECT ${DEV_ISSUE_SELECT} FROM dev_issues WHERE id = ?`)
    .get(issueId) as unknown as DevIssueDto | undefined;
  if (!existing) {
    return toolResult({ error: `研发问题不存在：${issueId}` }, true);
  }

  const resolved = resolveAuthorizedProject(ctx, args.projectId, existing.projectId);
  if (!resolved.ok) return resolved.result;
  if (resolved.projectId !== existing.projectId) {
    return toolResult({ error: '研发问题不属于指定项目' }, true);
  }
  if (projectArchived(ctx.db, existing.projectId)) {
    return toolResult({ error: ARCHIVED_MESSAGE }, true);
  }

  const nextStatus = rawStatus ?? existing.status;
  const now = nowIso();
  ctx.db
    .prepare(
      'UPDATE dev_issues SET reply = ?, status = ?, updated_at = ? WHERE id = ? AND project_id = ?'
    )
    .run(reply.slice(0, 4000), nextStatus, now, existing.id, existing.projectId);

  logAudit(ctx.db, {
    projectId: existing.projectId,
    actor: ctx.auth.actor,
    action: 'mcp.reply_dev_issue',
    entityType: 'dev_issue',
    entityId: existing.id,
    payload: { status: nextStatus },
  });

  const updated = ctx.db
    .prepare(`SELECT ${DEV_ISSUE_SELECT} FROM dev_issues WHERE id = ?`)
    .get(existing.id) as unknown as DevIssueDto;
  return toolResult({ ok: true, issue: updated });
}

export function handleUpsertAcceptanceCriteria(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const requirementId = typeof args.requirementId === 'string' ? args.requirementId.trim() : '';
  if (!requirementId) return toolResult({ error: '请提供 requirementId' }, true);
  if (!Array.isArray(args.items) || args.items.length === 0) {
    return toolResult({ error: 'items 必须为非空数组' }, true);
  }
  if (args.items.length > 100) {
    return toolResult({ error: '单次最多更新 100 条验收标准' }, true);
  }

  const reqRow = ctx.db
    .prepare('SELECT id, project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
    .get(requirementId) as { id: string; project_id: string } | undefined;
  if (!reqRow) {
    return toolResult({ error: `需求不存在：${requirementId}` }, true);
  }

  const resolved = resolveAuthorizedProject(ctx, args.projectId, reqRow.project_id);
  if (!resolved.ok) return resolved.result;
  if (resolved.projectId !== reqRow.project_id) {
    return toolResult({ error: '需求不属于指定项目' }, true);
  }
  if (projectArchived(ctx.db, reqRow.project_id)) {
    return toolResult({ error: ARCHIVED_MESSAGE }, true);
  }

  const now = nowIso();
  const maxRow = ctx.db
    .prepare(
      'SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_acceptance_items WHERE requirement_id = ?'
    )
    .get(requirementId) as { m: number };
  let nextOrder = Number(maxRow?.m ?? -1) + 1;

  for (const rawItem of args.items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return toolResult({ error: '每条验收标准必须为对象' }, true);
    }
    const item = rawItem as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 200) : '';
    if (!title) {
      return toolResult({ error: '验收条目 title 不能为空' }, true);
    }
    const givenText = typeof item.givenText === 'string' ? item.givenText.slice(0, 1000) : '';
    const whenText = typeof item.whenText === 'string' ? item.whenText.slice(0, 1000) : '';
    const thenText = typeof item.thenText === 'string' ? item.thenText.slice(0, 1000) : '';
    const rawStatus =
      typeof item.status === 'string' && item.status.trim() ? item.status.trim() : undefined;
    if (rawStatus !== undefined && !VALID_AC_STATUSES.has(rawStatus)) {
      return toolResult({ error: `无效的验收状态：${rawStatus}` }, true);
    }

    const itemId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    if (itemId) {
      const existing = ctx.db
        .prepare(
          'SELECT * FROM requirement_acceptance_items WHERE id = ? AND project_id = ? AND requirement_id = ?'
        )
        .get(itemId, reqRow.project_id, requirementId) as Record<string, string> | undefined;
      if (!existing) {
        return toolResult({ error: `验收条目不存在：${itemId}` }, true);
      }
      const contentModified =
        title !== existing.title ||
        givenText !== existing.given_text ||
        whenText !== existing.when_text ||
        thenText !== existing.then_text;
      let nextStatus = rawStatus ?? existing.status;
      let nextVerifiedBy = existing.verified_by;
      if (
        contentModified &&
        rawStatus === undefined &&
        (existing.status === 'passed' || existing.status === 'failed')
      ) {
        nextStatus = 'pending';
        nextVerifiedBy = '';
      } else if (rawStatus !== undefined && rawStatus !== existing.status) {
        nextVerifiedBy = nextStatus === 'passed' || nextStatus === 'failed' ? ctx.auth.actor : '';
      }
      ctx.db
        .prepare(
          `UPDATE requirement_acceptance_items
           SET title = ?, given_text = ?, when_text = ?, then_text = ?, status = ?, verified_by = ?, updated_at = ?
           WHERE id = ? AND project_id = ? AND requirement_id = ?`
        )
        .run(
          title,
          givenText,
          whenText,
          thenText,
          nextStatus,
          nextVerifiedBy,
          now,
          itemId,
          reqRow.project_id,
          requirementId
        );
    } else {
      const newId = createId('ac');
      const status = rawStatus ?? 'pending';
      const verifiedBy = status === 'passed' || status === 'failed' ? ctx.auth.actor : '';
      ctx.db
        .prepare(
          `INSERT INTO requirement_acceptance_items (
             id, project_id, requirement_id, title, given_text, when_text, then_text,
             status, verified_by, sort_order, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          newId,
          reqRow.project_id,
          requirementId,
          title,
          givenText,
          whenText,
          thenText,
          status,
          verifiedBy,
          nextOrder++,
          now,
          now
        );
    }
  }

  logAudit(ctx.db, {
    projectId: reqRow.project_id,
    actor: ctx.auth.actor,
    action: 'mcp.upsert_acceptance_criteria',
    entityType: 'requirement',
    entityId: requirementId,
    payload: { count: args.items.length },
  });

  return toolResult({
    ok: true,
    projectId: reqRow.project_id,
    requirementId,
    items: readAcceptanceItems(ctx.db, reqRow.project_id, requirementId),
  });
}

export function handleListTrackingEvents(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const requirementId =
    typeof args.requirementId === 'string' && args.requirementId.trim()
      ? args.requirementId.trim()
      : undefined;
  let fallbackProjectId: string | undefined;
  if (requirementId) {
    const req = ctx.db
      .prepare('SELECT project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as { project_id: string } | undefined;
    fallbackProjectId = req?.project_id;
  }

  const resolved = resolveAuthorizedProject(ctx, args.projectId, fallbackProjectId);
  if (!resolved.ok) return resolved.result;

  try {
    let events = listTrackingEvents(ctx.db, resolved.projectId, {
      requirementId,
      endpointId:
        typeof args.endpointId === 'string' && args.endpointId.trim()
          ? args.endpointId.trim()
          : undefined,
      kpiId:
        typeof args.kpiId === 'string' && args.kpiId.trim() ? args.kpiId.trim() : undefined,
      status:
        typeof args.status === 'string' && args.status.trim()
          ? (args.status.trim() as TrackingEventStatus)
          : undefined,
    });
    if (ctx.auth.allowedRequirementIds) {
      const allowed = ctx.auth.allowedRequirementIds;
      events = events.filter(e => Boolean(e.requirementId && allowed.has(e.requirementId)));
    }
    return toolResult({ projectId: resolved.projectId, events });
  } catch (err) {
    if (err instanceof CommandError) {
      return toolResult({ error: err.message, status: err.statusCode }, true);
    }
    throw err;
  }
}

export function handleUpsertTrackingEvent(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const requirementId =
    typeof args.requirementId === 'string' && args.requirementId.trim()
      ? args.requirementId.trim()
      : args.requirementId === null
        ? null
        : undefined;
  let fallbackProjectId: string | undefined;
  if (typeof requirementId === 'string') {
    const req = ctx.db
      .prepare('SELECT project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as { project_id: string } | undefined;
    fallbackProjectId = req?.project_id;
  }

  const resolved = resolveAuthorizedProject(ctx, args.projectId, fallbackProjectId);
  if (!resolved.ok) return resolved.result;
  if (projectArchived(ctx.db, resolved.projectId)) {
    return toolResult({ error: ARCHIVED_MESSAGE }, true);
  }

  try {
    const { event, created } = upsertTrackingEvent(
      ctx.db,
      resolved.projectId,
      {
        upsertByKey: true,
        eventKey: typeof args.eventKey === 'string' ? args.eventKey : undefined,
        eventName: typeof args.eventName === 'string' ? args.eventName : undefined,
        triggerAction: typeof args.triggerAction === 'string' ? args.triggerAction : undefined,
        requirementId,
        endpointId:
          typeof args.endpointId === 'string'
            ? args.endpointId.trim() || null
            : args.endpointId === null
              ? null
              : undefined,
        kpiId:
          typeof args.kpiId === 'string'
            ? args.kpiId.trim() || null
            : args.kpiId === null
              ? null
              : undefined,
        properties: args.properties as TrackingEventProperty[] | undefined,
        status:
          typeof args.status === 'string' ? (args.status as TrackingEventStatus) : undefined,
        owner: typeof args.owner === 'string' ? args.owner : undefined,
      },
      ctx.auth.actor
    );
    return toolResult({ ok: true, created, event });
  } catch (err) {
    if (err instanceof CommandError) {
      return toolResult({ error: err.message, status: err.statusCode }, true);
    }
    throw err;
  }
}
