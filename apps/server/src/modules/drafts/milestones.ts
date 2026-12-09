import type { DatabaseSync } from 'node:sqlite';
import { gradePrdMarkdown, type DraftEntityType } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { isValidProjectStatus } from '../project-config/status-config.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { queueTransactionalWebhook } from '../system/webhooks-and-updates.js';
import { allocateNextVersionNum, formatVersionedCode, parseBaseCodeAndVersion } from '../../utils/page-code.js';

import { readCurrentDraft, type DraftPrecondition } from './service.js';
import type { SharedPackageFiles } from './package-fingerprint.js';
import { readMilestone, type MilestoneWithContent } from './milestone-history.js';
import { inspectMilestone } from './milestone-preview.js';
import { freezeMilestonePackage } from './milestone-packages.js';
import { missingLocalReferences } from '../prototype-v2/frozen-identity.js';
import { CommandError } from '../../utils/command.js';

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
  const valueObj = {
    id: key,
    title: input.title.trim(),
    content: input.content.trim(),
    publishedAt: ts,
    ...(input.projectWide ? { projectWide: true } : {}),
    requirementIds: Array.from(new Set(input.requirementIds ?? [])),
    pageIds: Array.from(new Set(input.pageIds ?? []))
  };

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
    sharedFiles?: SharedPackageFiles;
    /** Confirm the content only: requirement/page status stays as people set it (agent-driven acceptance). */
    keepStatus?: boolean;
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

  const currentRow = readCurrentDraft(db,entityType,entityId,input.assetsRootDir);
  if(input.expectedRevision !== undefined && input.expectedRevision !== (currentRow?.revision ?? null))
    throw new CommandError('草稿版本已变化，请核对最新稿后重试。', 409);
  if (!currentRow) throw new CommandError('当前没有可确认为里程碑的工作草稿', 400);
  const {basis,latest,decision,v2PackageId}=inspectMilestone(db,entityType,entityId,0,currentRow,input.assetsRootDir,options.sharedFiles);
  if (input.expectedFinalizationRevision !== undefined && input.expectedFinalizationRevision !== basis.revision) {
    throw new CommandError('页面包已变化，请重新核对后定稿', 409);
  }
  // A v2 head is frozen as a whole package, so every package-local file it references must be in it
  // (P2_ASSET_CLOSURE, which the save stage does not check); otherwise the version would freeze a broken link.
  // Checked before a reuse too: confirming a version that already froze such a head must not report success.
  if (entityType === 'page_html' && v2PackageId) {
    const missing = missingLocalReferences(db, v2PackageId);
    if (missing.length) {
      throw new CommandError('页面引用的本地文件不在页面包中：' + missing.join('、') + '，请补齐后再定稿', 422);
    }
  }
  // A v2 page reuses a version only when that version froze this very package (never re-pointed afterwards).
  if (latest && decision.action === 'reuse') {
    if (entityType==='page_html') freezeMilestonePackage(db,projectId,latest.id,input.assetsRootDir,basis);
    return {...readMilestone(db,latest.id),reused:true};
  }

  const nextVersion = decision.resultVersion;
  const milestoneId = createId('ms');
  const resolvedLabel = (label && label.trim()) || `v${nextVersion}`;
  const summaryObj: Record<string, unknown> = {
    packageHash: basis.packageHash,
    ...(entityType === 'page_html' ? { entryFile: basis.entryFile, packageFiles: basis.files ?? [] } : {}),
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

  if (entityType === 'page_html') freezeMilestonePackage(db,projectId,milestoneId,input.assetsRootDir,basis);

  const kind = entityType === 'requirement_prd' ? 'requirement' : 'page';
  const readyEnabled = !options.keepStatus && isValidProjectStatus(db, projectId, kind, 'ready');
  const promoteLifecycle = !options.keepStatus;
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

    if (!options.skipAutoReleaseLog && prevReq) {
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
    if (nextVersion > 1 && prevPage) {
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

    if (!options.skipAutoReleaseLog && prevPage) {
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
          title: `原型页面更新：${prevPage.code} ${prevPage.title}（v${nextVersion}）`,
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
      contentHash: currentRow.content_hash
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
