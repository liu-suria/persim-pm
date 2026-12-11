import { withReleaseScope } from '../auth/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import { gradePrdMarkdown, type DraftEntityType } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { isValidProjectStatus } from '../project-config/status-config.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { queueTransactionalWebhook } from '../system/webhooks-and-updates.js';
import { allocateNextVersionNum, formatVersionedCode, parseBaseCodeAndVersion } from '../../utils/page-code.js';

import { readCurrentDraft, type DraftPrecondition } from './service.js';
import { readMilestone, type MilestoneWithContent } from './milestone-history.js';
import { inspectMilestone } from './milestone-preview.js';
import { missingLocalReferences } from '../prototype-v2/page-source.js';
import { CommandError } from '../../utils/command.js';
import { evaluateArchitectureCompliance } from '../architecture/compliance.js';

export interface ConfirmMilestoneInput extends DraftPrecondition {
  expectedFinalizationRevision?: string | null;
  projectId: string;
  entityType: DraftEntityType;
  entityId: string;
  label?: string;
  note?: string;
  confirmedBy?: string;
}

export function upsertProjectReleaseLog(
  db: DatabaseSync,
  input: {
    projectId: string;
    key?: string;
    title: string;
    content: string;
    requirementIds?: string[];
    pageIds?: string[];
    publishedAt?: string;
    projectWide?: boolean;
  }
): void {
  const ts = input.publishedAt || nowIso();
  const key = (input.key && input.key.trim()) || `rel_${Date.now()}_${createId('log').slice(-6)}`;
  const id = `${input.projectId}:release_log:${key}`;
  const valueObj = withReleaseScope({
    id: key,
    title: input.title.trim(),
    content: input.content.trim(),
    publishedAt: ts,
    ...(input.projectWide ? { projectWide: true } : {}),
    requirementIds: Array.from(new Set(input.requirementIds ?? [])),
    pageIds: Array.from(new Set(input.pageIds ?? []))
  });

  db.prepare(
    `INSERT INTO project_release_logs (id, project_id, log_key, label, value_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, log_key) DO UPDATE SET
       label = excluded.label,
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(id, input.projectId, key, valueObj.title, JSON.stringify(valueObj), ts);
}

export function confirmMilestoneInTx(
  db: DatabaseSync,
  input: ConfirmMilestoneInput,
  options: {
    skipAutoReleaseLog?: boolean;
    /** Confirm the content only: requirement/page status stays as people set it (agent-driven acceptance). */
    keepStatus?: boolean;
    /**
     * A system baseline: records the page's current package as a new version without touching anything
     * people see as a change (page code, status, release log, notifications, webhooks).
     */
    baseline?: boolean;
  } = {}
): MilestoneWithContent {
  const {
    projectId,
    entityType,
    entityId,
    label,
    note = '',
    confirmedBy = 'pm'
  } = input;

  const ts = nowIso();

  const currentRow = readCurrentDraft(db, entityType, entityId);
  if (!currentRow && entityType === 'page_html') throw new CommandError('页面还没有原型包，无法定稿', 409);
  if(input.expectedRevision !== undefined && input.expectedRevision !== (currentRow?.revision ?? null))
    throw new CommandError('草稿版本已变化，请核对最新稿后重试。', 409);
  if (!currentRow) throw new CommandError('当前没有可确认为里程碑的工作草稿', 400);
  const { revision, latest, decision, v2PackageId } = inspectMilestone(db, entityType, entityId, 0, currentRow);
  if (input.expectedFinalizationRevision !== undefined && input.expectedFinalizationRevision !== revision) {
    throw new CommandError('页面包已变化，请重新核对后定稿', 409);
  }
  // A page version is its head package, frozen whole: every package-local file it references must be in it
  // (P2_ASSET_CLOSURE, which the save stage does not check). Checked before a reuse too.
  if (entityType === 'page_html') {
    if (!v2PackageId) throw new CommandError('页面还没有原型包，无法定稿', 409);
    const missing = missingLocalReferences(db, v2PackageId);
    if (missing.length) {
      throw new CommandError('页面引用的本地文件不在页面包中：' + missing.join('、') + '，请补齐后再定稿', 422);
    }
  }
  if (!options.baseline) {
    const extraArtifacts = entityType === 'page_html'
      ? (() => {
          const pg = db.prepare('SELECT code, title, endpoint_id FROM pages WHERE id = ?').get(entityId) as
            | { code: string; title: string; endpoint_id: string | null }
            | undefined;
          return [{
            sourceKind: 'page',
            sourceId: entityId,
            sourceTitle: pg ? `${pg.code} ${pg.title}` : entityId,
            text: currentRow.content,
            endpointIds: pg?.endpoint_id ? [pg.endpoint_id] : [],
          }];
        })()
      : [];
    const compliance = evaluateArchitectureCompliance(db, projectId, {
      ...(entityType === 'requirement_prd' ? { requirementIds: [entityId] } : { pageIds: [entityId] }),
      extraArtifacts,
      includeStrategyGaps: false,
    });
    if (compliance.errorCount > 0) {
      const first = compliance.findings.find(f => f.severity === 'error') ?? compliance.findings[0];
      throw new CommandError(
        `架构合规校验未通过（${compliance.errorCount} 项阻塞）：${first.observed} — ${first.remediation}`,
        409,
        'architecture_noncompliant',
        { findings: compliance.findings }
      );
    }
  }
  if (latest && decision.action === 'reuse') return { ...readMilestone(db, latest.id), reused: true };

  const nextVersion = decision.resultVersion;
  const milestoneId = createId('ms');
  const resolvedLabel = (label && label.trim()) || `v${nextVersion}`;
  const summaryObj: Record<string, unknown> = {
    ...(entityType === 'page_html' ? { packageId: v2PackageId } : {}),
    ...(options.baseline ? { baseline: true } : {}),
    contentLength: currentRow.content.length,
    draftNote: currentRow.note
  };

  if (entityType === 'requirement_prd') {
    const grade = gradePrdMarkdown(currentRow.content);
    summaryObj.prdScore = grade.score;
    summaryObj.prdLevel = grade.level;
  }

  db.prepare(
    `INSERT INTO milestones (
       id, project_id, entity_type, entity_id, version, label, note,
       content, content_hash, summary_json, confirmed_by, confirmed_at, package_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    milestoneId,
    projectId,
    entityType,
    entityId,
    nextVersion,
    resolvedLabel,
    note,
    currentRow.content,
    currentRow.content_hash,
    JSON.stringify(summaryObj),
    confirmedBy,
    ts,
    v2PackageId
  );

  const kind = entityType === 'requirement_prd' ? 'requirement' : 'page';
  const quiet = Boolean(options.baseline);
  const keepStatus = options.keepStatus || quiet;
  const readyEnabled = !keepStatus && isValidProjectStatus(db, projectId, kind, 'ready');
  const promoteLifecycle = !keepStatus;
  const skipAutoReleaseLog = options.skipAutoReleaseLog || quiet;
  if (entityType === 'requirement_prd') {
    const prevReq = db
      .prepare('SELECT code, title, review_status FROM requirements WHERE id = ?')
      .get(entityId) as { code: string; title: string; review_status: string } | undefined;

    db.prepare(
      `UPDATE requirements
       SET confirmed_version = ?,
           confirmed_at = ?,
           status = CASE WHEN ? AND status IN ('idea', 'draft', 'in_review') THEN 'confirmed' ELSE status END,
           review_status = CASE WHEN ? AND review_status IN ('draft', 'organizing') THEN 'ready' ELSE review_status END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextVersion, ts, Number(promoteLifecycle), Number(readyEnabled), ts, entityId);

    queueTransactionalWebhook(db, 'requirement.confirmed', {
      projectId,
      requirementId: entityId,
      code: prevReq?.code ?? '',
      title: prevReq?.title ?? '',
      version: nextVersion,
      actor: confirmedBy,
    });

    if (readyEnabled && prevReq && (prevReq.review_status === 'draft' || prevReq.review_status === 'organizing')) {
      db.prepare(
        `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
         VALUES (?, ?, ?, 'review.status_changed', 'requirement', ?, ?, ?)`
      ).run(
        createId('aud'),
        projectId,
        confirmedBy,
        entityId,
        JSON.stringify({
          kind: 'requirement',
          code: prevReq.code,
          title: prevReq.title,
          from: prevReq.review_status,
          to: 'ready',
          previousStatus: prevReq.review_status,
          reviewStatus: 'ready',
          origin: 'milestone_confirm'
        }),
        ts
      );
    }

    if (!skipAutoReleaseLog && prevReq) {
      upsertProjectReleaseLog(db, {
        projectId,
        title: `更新需求 ${prevReq.code} ${prevReq.title}`,
        content: note.trim() || `PRD 定稿发布：${resolvedLabel}（v${nextVersion}）`,
        requirementIds: [entityId],
        pageIds: [],
        publishedAt: ts
      });
      try {
        dispatchRoutedNotification(db, {
          projectId,
          eventKey: 'requirement_updated',
          title: `需求文档更新：${prevReq.code} ${prevReq.title}（v${nextVersion}）`,
          body: note.trim() || `${confirmedBy} 定稿发布了最新 PRD 版本 ${resolvedLabel}`,
          targetTab: 'requirements',
          targetId: entityId,
          entityType: 'requirement',
          entityId
        });
      } catch {
        // best effort
      }
    }
  } else if (entityType === 'page_html') {
    const prevPage = db
      .prepare('SELECT code, base_code, endpoint_id, project_id, title, requirement_id, review_status FROM pages WHERE id = ?')
      .get(entityId) as
      | { code: string; base_code: string | null; endpoint_id: string | null; project_id: string; title: string; requirement_id: string; review_status: string }
      | undefined;

    db.prepare(
      `UPDATE pages
       SET confirmed_version = ?,
           confirmed_at = ?,
           review_status = CASE WHEN ? AND review_status IN ('draft', 'organizing') THEN 'ready' ELSE review_status END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextVersion, ts, Number(readyEnabled), ts, entityId);

    let effectivePageCode = prevPage?.code ?? '';
    if (nextVersion > 1 && prevPage && !quiet) {
      // Older versioned pages can have a suffix but no stored base_code.
      const parsed = parseBaseCodeAndVersion(prevPage.code);
      const baseCode = prevPage.base_code?.trim().toUpperCase() || (parsed.versionNum !== null ? parsed.baseCode : '');
      if (baseCode) {
        const versionNum = allocateNextVersionNum(db, prevPage.project_id, prevPage.endpoint_id, baseCode);
        effectivePageCode = formatVersionedCode(baseCode, versionNum);
        db.prepare('UPDATE pages SET base_code=?, version_num=?, code=?, updated_at=? WHERE id=?')
          .run(baseCode, versionNum, effectivePageCode, ts, entityId);
      }
    }

    if (readyEnabled && prevPage && (prevPage.review_status === 'draft' || prevPage.review_status === 'organizing')) {
      db.prepare(
        `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
         VALUES (?, ?, ?, 'review.status_changed', 'page', ?, ?, ?)`
      ).run(
        createId('aud'),
        projectId,
        confirmedBy,
        entityId,
        JSON.stringify({
          kind: 'page',
          code: effectivePageCode || prevPage.code,
          title: prevPage.title,
          from: prevPage.review_status,
          to: 'ready',
          previousStatus: prevPage.review_status,
          reviewStatus: 'ready',
          origin: 'milestone_confirm'
        }),
        ts
      );
    }

    if (!skipAutoReleaseLog && prevPage) {
      const parentReq = db
        .prepare('SELECT id, code, title FROM requirements WHERE id = ?')
        .get(prevPage.requirement_id) as { id: string; code: string; title: string } | undefined;
      const displayCode = effectivePageCode || prevPage.code;
      upsertProjectReleaseLog(db, {
        projectId,
        title: parentReq
          ? `更新原型 ${parentReq.code} · ${displayCode} ${prevPage.title}`
          : `更新原型页面 ${displayCode} ${prevPage.title}`,
        content: note.trim() || `原型页面定稿发布：${resolvedLabel}（v${nextVersion}）`,
        requirementIds: parentReq ? [parentReq.id] : [],
        pageIds: [entityId],
        publishedAt: ts
      });
      try {
        dispatchRoutedNotification(db, {
          projectId,
          eventKey: 'page_updated',
          title: `原型页面更新：${displayCode} ${prevPage.title}（v${nextVersion}）`,
          body: note.trim() || `${confirmedBy} 定稿发布了最新原型版本 ${resolvedLabel}`,
          targetTab: 'requirements',
          targetId: entityId,
          entityType: 'page',
          entityId
        });
      } catch {
        // best effort
      }
    }
  }

  db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(ts, projectId);

  db.prepare(
    `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('aud'),
    projectId,
    confirmedBy,
    'milestone.confirm',
    entityType,
    entityId,
    JSON.stringify({
      milestoneId,
      version: nextVersion,
      label: resolvedLabel,
      contentHash: currentRow.content_hash,
      ...(options.baseline ? { baseline: true } : {})
    }),
    ts
  );

  return {
    id: milestoneId,
    projectId,
    entityType,
    entityId,
    version: nextVersion,
    label: resolvedLabel,
    note,
    contentHash: currentRow.content_hash,
    confirmedBy,
    confirmedAt: ts,
    content: currentRow.content
  };
}

export function confirmMilestone(
  db: DatabaseSync,
  input: ConfirmMilestoneInput
): MilestoneWithContent {
  return runTransaction(db, () => confirmMilestoneInTx(db, input));
}
