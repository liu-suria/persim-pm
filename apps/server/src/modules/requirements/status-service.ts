import { REVIEW_STATUS_ALIASES } from '@persim/shared';
import { doesPageStatusMatchForCascade } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { dispatchRoutedNotification, type NotificationActor } from '../notifications/delivery.js';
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


/** Collapses legacy aliases so "same status" comparisons survive renamed keys. */
function normalizeReviewStatusForSync(raw: string | null | undefined): string {
  const key = String(raw ?? '').trim().toLowerCase();
  if (!key) return 'ready';
  return REVIEW_STATUS_ALIASES[key] ?? key;
}

export { lifecycleForReviewStatus };

export interface StatusChangeTarget {
  id: string;
  code: string;
  title?: string | null;
  review_status: string | null;
}

export type StatusChangeInput = {
  projectId: string;
  kind: 'requirement' | 'page';
  target: StatusChangeTarget;
  status: string;
  /** Optional status-change remark included in audit logs and notifications. */
  note?: string | null;
  /** Requirement only: move child pages that were in the same (normalised) status. */
  syncMatchingPages?: boolean;
} & (
  | { origin: 'review'; actor: NotificationActor }
  | {
      origin: 'dev_gateway';
      actor: string;
      actorLabel?: string;
      /** The responsible person's verbatim reply approving this change; required when the status changes. */
      ownerConfirmation: string;
    }
);

export interface StatusChangeResult {
  changed: boolean;
  syncedPageIds: string[];
}

export function applyReviewStatusChange(db: DatabaseSync, input: StatusChangeInput): StatusChangeResult {
  const { projectId, kind, target, status, origin } = input;
  const actor = input.origin === 'review' ? input.actor.name : input.actor;
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  const prevStatus = (target.review_status || 'ready').trim();
  let changed = prevStatus.toLowerCase() !== status.trim().toLowerCase();
  const auditAction = origin === 'review' ? 'review.status_changed' : 'dev_gateway.status_updated';
  const ownerConfirmation = input.origin === 'dev_gateway' ? input.ownerConfirmation.trim() : '';
  const syncedPageIds: string[] = [];

  runTransaction(db, () => {
    const ts = nowIso();
    let writeStatus = true;
    if (input.origin === 'dev_gateway') {
      // Decided inside the write transaction on the row as it is now. An agent's call either moves the
      // review status (exact key, so a case-only difference is a change) with the owner's confirmation,
      // or writes nothing: it never rewrites the lifecycle column on its own, so a lifecycle someone set
      // in the workbench (e.g. archived) survives a repeated report of the same review status.
      const table = kind === 'requirement' ? 'requirements' : 'pages';
      const fresh = db.prepare(`SELECT review_status FROM ${table} WHERE id = ? AND project_id = ?`)
        .get(target.id, projectId) as { review_status: string | null } | undefined;
      if ((fresh?.review_status ?? null) !== (target.review_status ?? null)) {
        throw new CommandError('状态已被他人修改，请重新读取最新状态后再提交。', 409);
      }
      changed = prevStatus !== status.trim();
      writeStatus = changed;
      if (changed && !ownerConfirmation) {
        const fromLabel = getProjectStatusLabel(db, projectId, kind, prevStatus);
        const toLabel = getProjectStatusLabel(db, projectId, kind, status);
        throw new CommandError(
          `改状态需要负责人明确确认：请先向负责人说明要把 ${target.code} 从「${fromLabel}」改为「${toLabel}」，` +
            '得到明确同意后，把负责人的原话放进 ownerConfirmation 再提交。状态未改动。',
          400
        );
      }
    }
    if (!writeStatus) {
      // Nothing to write; the caller records any progress note on its own.
    } else if (kind === 'requirement') {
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
          ...(ownerConfirmation ? { ownerConfirmation } : {}),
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
      const actorName = input.origin === 'review' ? input.actor.name : input.actorLabel ?? actor;
      const bodyParts = [`${actorName} 将状态从「${prevLabel}」更新为「${nextLabel}」`];
      if (note) {
        bodyParts.push(`备注：${note}`);
      }
      const title = `${kindLabel}状态变更：${name}（${prevLabel} → ${nextLabel}）`;
      const body = bodyParts.join('\n');

      dispatchRoutedNotification(db, {
        projectId,
        eventKey: 'status_changed',
        targetStatus: status,
        title,
        body,
        targetTab: 'review',
        targetId: target.id,
        entityType: kind,
        entityId: target.id,
        actor: input.origin === 'review' ? input.actor : undefined
      });
    } catch {
      // best effort: a notification failure never rolls back the status change
    }
  }

  return { changed, syncedPageIds };
}
