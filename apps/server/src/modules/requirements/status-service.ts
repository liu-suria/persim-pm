import { doesPageStatusMatchForCascade } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { createNotification, dispatchRoutedNotification } from '../notifications/delivery.js';
import { getProjectNotificationRules } from '../notifications/rules.js';
import type { RolePermissionSet } from '../project-config/permissions.js';
import { getProjectStatusLabel, isValidProjectStatus, isStatusAllowedForRole, lifecycleForReviewStatus } from '../project-config/status-config.js';

/**
 * Status domain service (v2.7.5): one write path for requirement / page review-status
 * changes, shared by the Formal Review Site and the Dev Gateway (REST + Dev MCP).
 *
 * Validation (is the key enabled, may this actor pick it) stays with the caller because the
 * two entry points authorise differently; everything after that — entity update, lifecycle
 * mapping, child-page sync, audit trail and routed notification — lives here and runs the
 * DB writes in a single transaction.
 */

export function memberStatusDenial(db: DatabaseSync, projectId: string, kind: 'requirement' | 'page',
  status: string, permissions?: RolePermissionSet) {
  if (!permissions) return null; // Workbench or project-managed token
  if (!permissions.canChangeStatus || !permissions.allowedReviewStatuses.includes(status)) {
    return '当前角色无权将状态修改为该目标状态';
  }
  return isStatusAllowedForRole(db, projectId, kind, status, permissions.normalizedRole)
    ? null : '该状态仅限指定角色设置';
}

const SYNC_ALIASES: Record<string, string> = {
  draft: 'draft',
  todo: 'draft',
  pending: 'draft',
  organizing: 'organizing',
  in_review: 'organizing',
  reviewing: 'organizing',
  designing: 'designing',
  design: 'designing',
  ready: 'ready',
  confirmed: 'ready',
  approved: 'ready',
  in_progress: 'in_progress',
  in_dev: 'in_progress',
  developing: 'in_progress',
  queued: 'queued',
  ready_for_qa: 'queued',
  testing: 'testing',
  qa: 'testing',
  defect: 'defect',
  bug: 'defect',
  retest: 'retest',
  regression: 'regression',
  accepting: 'accepting',
  pending_acceptance: 'accepting',
  done: 'done',
  completed: 'done',
  released: 'done',
  deprecated: 'deprecated',
  archived: 'deprecated',
  cancelled: 'deprecated'
};

/** Collapses legacy aliases so "same status" comparisons survive renamed keys. */
export function normalizeReviewStatusForSync(raw: string | null | undefined): string {
  const key = String(raw ?? '').trim().toLowerCase();
  if (!key) return 'ready';
  return SYNC_ALIASES[key] ?? key;
}

export { lifecycleForReviewStatus };

export interface StatusChangeTarget {
  id: string;
  code: string;
  title?: string | null;
  review_status: string | null;
}

export interface StatusChangeInput {
  projectId: string;
  kind: 'requirement' | 'page';
  target: StatusChangeTarget;
  status: string;
  /** Actor shown in audit logs and notification body. */
  actor: string;
  origin: 'review' | 'dev_gateway';
  /** Display name for notifications (defaults to `actor`). */
  actorLabel?: string;
  /** Optional status-change remark included in audit logs and notifications. */
  note?: string | null;
  /** Requirement only: move child pages that were in the same (normalised) status. */
  syncMatchingPages?: boolean;
  excludeMemberId?: string | null;
  excludeActorUsername?: string | null;
}

export interface StatusChangeResult {
  changed: boolean;
  syncedPageIds: string[];
}

export function applyReviewStatusChange(db: DatabaseSync, input: StatusChangeInput): StatusChangeResult {
  const { projectId, kind, target, status, actor, origin } = input;
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  const prevStatus = (target.review_status || 'ready').trim();
  const changed = prevStatus.toLowerCase() !== status.trim().toLowerCase();
  const auditAction = origin === 'review' ? 'review.status_changed' : 'dev_gateway.status_updated';
  const syncedPageIds: string[] = [];

  runTransaction(db, () => {
    const ts = nowIso();
    if (kind === 'requirement') {
      db.prepare(
        'UPDATE requirements SET review_status = ?, status = ?, updated_at = ? WHERE id = ? AND project_id = ?'
      ).run(status, lifecycleForReviewStatus(status), ts, target.id, projectId);

      const fromRaw = (target.review_status || 'ready').trim();
      const toRaw = status.trim();
      const fromNorm = normalizeReviewStatusForSync(target.review_status);
      const fromIsExactCustom =
        fromRaw.toLowerCase() !== fromNorm.toLowerCase() &&
        isValidProjectStatus(db, projectId, 'requirement', fromRaw);
      const isStatusChange = fromRaw.toLowerCase() !== toRaw.toLowerCase();
      if (input.syncMatchingPages && isStatusChange && isValidProjectStatus(db, projectId, 'page', status)) {
        const children = db
          .prepare('SELECT id, code, title, review_status FROM pages WHERE requirement_id = ? AND project_id = ? AND deleted_at IS NULL')
          .all(target.id, projectId) as Array<{ id: string; code: string; title: string; review_status: string | null }>;
        const updatePage = db.prepare(
          'UPDATE pages SET review_status = ?, updated_at = ? WHERE id = ? AND project_id = ?'
        );
        for (const pg of children) {
          const pgRaw = (pg.review_status || 'ready').trim();
          const pgNorm = normalizeReviewStatusForSync(pgRaw);
          const pgIsExactCustom =
            pgRaw.toLowerCase() !== pgNorm.toLowerCase() &&
            isValidProjectStatus(db, projectId, 'page', pgRaw);
          if (
            !doesPageStatusMatchForCascade(
              fromRaw,
              pgRaw,
              normalizeReviewStatusForSync,
              fromIsExactCustom,
              pgIsExactCustom
            )
          ) {
            continue;
          }
          updatePage.run(status, ts, pg.id, projectId);
          syncedPageIds.push(pg.id);
          const pgPrev = (pg.review_status || 'ready').trim();
          logAudit(db, {
            projectId,
            actor,
            action: auditAction,
            entityType: 'page',
            entityId: pg.id,
            payload: {
              kind: 'page',
              code: pg.code,
              title: pg.title,
              from: pgPrev,
              to: status,
              previousStatus: pgPrev,
              reviewStatus: status,
              origin,
              syncedFromRequirementId: target.id,
              ...(note ? { note } : {})
            }
          });
        }
      }
    } else {
      db.prepare('UPDATE pages SET review_status = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(
        status,
        ts,
        target.id,
        projectId
      );
    }

    if (changed) {
      logAudit(db, {
        projectId,
        actor,
        action: auditAction,
        entityType: kind,
        entityId: target.id,
        payload: {
          kind,
          code: target.code,
          title: target.title ?? undefined,
          from: prevStatus,
          to: status,
          previousStatus: prevStatus,
          reviewStatus: status,
          origin,
          ...(note ? { note } : {}),
          ...(syncedPageIds.length > 0 ? { syncedPageCount: syncedPageIds.length } : {})
        }
      });
    }
  });

  if (changed) {
    try {
      const kindLabel = kind === 'requirement' ? '需求' : '页面';
      const prevLabel = getProjectStatusLabel(db, projectId, kind, prevStatus);
      const nextLabel = getProjectStatusLabel(db, projectId, kind, status);
      const name = [target.code, target.title].filter(Boolean).join(' ');
      const actorName = input.actorLabel ?? actor;
      const bodyParts = [`${actorName} 将状态从「${prevLabel}」更新为「${nextLabel}」`];
      if (note) {
        bodyParts.push(`备注：${note}`);
      }
      const title = `${kindLabel}状态变更：${name}（${prevLabel} → ${nextLabel}）`;
      const body = bodyParts.join('\n');

      const dispatched = dispatchRoutedNotification(db, {
        projectId,
        eventKey: 'status_changed',
        targetStatus: status,
        title,
        body,
        targetTab: 'review',
        targetId: target.id,
        entityType: kind,
        entityId: target.id,
        excludeMemberId: input.excludeMemberId ?? null,
        excludeActorUsername: input.excludeActorUsername ?? null
      });
      if (!dispatched) {
        const rules = getProjectNotificationRules(db, projectId);
        if (rules.options.enableStatusNotify && !(status in rules.statusRules)) {
          createNotification(db, {
            projectId,
            type: 'status_changed',
            title,
            body,
            targetTab: 'review',
            targetId: target.id,
            entityType: kind,
            entityId: target.id,
            targetMemberIds: []
          });
        }
      }
    } catch {
      // best effort: a notification failure never rolls back the status change
    }
  }

  return { changed, syncedPageIds };
}
