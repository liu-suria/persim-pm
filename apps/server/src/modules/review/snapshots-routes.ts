import { availableProjectMembers } from '../project-config/available-members.js';
import { parseJsonOr } from '../../utils/json.js';
import { resolveActiveProject } from '../../utils/primitives.js';
import { ARCHIVED_MESSAGE, projectArchived } from '../../utils/project-archive.js';
import { initializeMilestonePackages } from '../drafts/milestone-packages.js';
import { confirmMilestoneInTx, upsertProjectReleaseLog } from '../drafts/milestones.js';
import type { SharedPackageFiles } from '../drafts/package-fingerprint.js';
import { readCurrentDraft, saveWorkingDraft } from '../drafts/service.js';
import { commitNewPageContent } from '../prototype-v2/new-page-content.js';
import { createNotification } from '../notifications/delivery.js';
import type { DatabaseSync } from 'node:sqlite';
import { selectConfirmedRelease } from './confirmed-release.js';
import type { ChangelogSuggestionsResponse, ConfirmPendingReleaseResponse, OkIdResponse, RefreezeChangedSnapshotsResponse, ReviewSnapshotResponse, ReviewSnapshotsListResponse } from '@persim/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { queueTransactionalWebhook } from '../system/webhooks-and-updates.js';
import { captureSharedProjectFiles, RetiredPageDependency } from './snapshot-content.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { type SnapshotRow, type SnapshotListRow, snapshotListColumns, type SnapshotManifest, mapSnapshotListItem } from './snapshot-manifest.js';
import { registerVerdictAndConsistencyRoutes } from './verdict-consistency-routes.js';
import { workbenchActor } from '../../utils/actor.js';
import {
  markJobFailed,
  markJobRunning,
  markJobSucceeded,
} from '../jobs/service.js';
import { runSnapshotWorker, SnapshotWorkerError } from './snapshot-worker-runner.js';
import type { ActivateCheckResult, PreparedPublishResult } from './snapshot-worker-task.js';

import { claimPublication, publicationReceipt } from './publish-requests.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { CommandError } from '../../utils/command.js';

class EmptyReleasePages extends Error {
  constructor(readonly pageCodes: string[]) { super('页面主入口为空：' + pageCodes.join('、')); }
  response() { return { error: this.message, code: 'empty_release_pages', pageCodes: this.pageCodes }; }
}

// Call inside the activation transaction. Consuming the draft makes retries and rollback
// to an already-published release silent. createNotification dispatches after commit.
function publishReleaseDraft(db: DatabaseSync, projectId: string, id: string, ts: string) {
  const draft = db.prepare('SELECT log_json,notify_members FROM review_release_drafts WHERE snapshot_id=?').get(id);
  if (!draft) return;
  const log = JSON.parse(String(draft.log_json)) as { title: string; content: string; requirementIds: string[]; pageIds: string[] };
  upsertProjectReleaseLog(db, { ...log, projectId, key: id, projectWide: true, publishedAt: ts });
  if (draft.notify_members) {
    const members = availableProjectMembers(db, projectId).filter(m => m.scope_type === 'project' && m.can_view_prd);
    createNotification(db, {
      projectId, type: 'release_published', title: log.title, body: log.content, targetTab: 'review',
      targetId: id, entityType: 'release', entityId: id, targetMemberIds: members.map(m => m.id)
    });
  }
  db.prepare('DELETE FROM review_release_drafts WHERE snapshot_id=?').run(id);
}

function sendWorkerError(reply: FastifyReply, error: unknown) {
  if (error instanceof SnapshotWorkerError) {
    if (error.code === 'unconfirmed_changes' || error.code === 'milestone_unavailable') {
      return reply.code(409).send({ code: error.code, error: error.message, unconfirmed: error.unconfirmed ?? [] });
    }
    if (error.code === 'empty_release_pages') {
      return reply.code(409).send({ error: error.message, code: error.code, pageCodes: error.pageCodes ?? [] });
    }
    if (error.code === 'retired_page_dependency') {
      return reply.code(409).send({ code: error.code, error: error.message });
    }
    if (error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
    throw error;
  }
  if (error instanceof Error && 'unconfirmed' in error) {
    const unconfirmed = (error as { unconfirmed?: unknown }).unconfirmed;
    return reply.code(409).send({ code: 'unconfirmed_changes', error: error.message, unconfirmed });
  }
  if (error instanceof EmptyReleasePages) return reply.code(409).send(error.response());
  if (error instanceof RetiredPageDependency) return reply.code(409).send({ code: 'retired_page_dependency', error: error.message });
  if (error instanceof Error && (error as { statusCode?: number }).statusCode === 409) {
    return reply.code(409).send({ error: error.message });
  }
  throw error;
}

function commitPreparedSnapshot(
  db: DatabaseSync,
  assetsRootDir: string,
  opts: {
    projectId: string;
    prepared: PreparedPublishResult;
    versionLabel?: string;
    note?: string;
    activate: boolean;
    createdBy: string;
    changelog?: { title?: string; notes: string; notifyMembers?: boolean };
    jobId?: string;
  }
): ReviewSnapshotResponse {
  const { projectId, prepared, activate, createdBy, changelog, jobId } = opts;
  const insertedHashes: string[] = [];
  try {
    // Write newly introduced blobs outside the final BEGIN IMMEDIATE writer lock to minimize lock duration.
    if (prepared.newBlobs.length > 0) {
      const insertBlob = db.prepare('INSERT OR IGNORE INTO review_content_blobs(hash,bytes) VALUES(?,?)');
      for (const blob of prepared.newBlobs) {
        const res = insertBlob.run(blob.hash, Buffer.from(blob.bytes));
        if (Number(res.changes ?? 0) > 0) insertedHashes.push(blob.hash);
      }
    }

    // Re-verify project shared files & live unconfirmed set before entering the short final transaction.
    const latestShared = captureSharedProjectFiles(assetsRootDir, prepared.projectSlug, () => {})
      .map(([path, hash]) => ['assets/' + path, hash] as [string, string])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const latestSharedDigest = sha256(JSON.stringify(latestShared));
    if (latestSharedDigest !== prepared.sharedFilesDigest) {
      throw new CommandError('发布期间项目共享文件发生变化，请重新发布', 409);
    }
    const rechecked = selectConfirmedRelease(db, projectId, assetsRootDir);
    if (JSON.stringify(rechecked.unconfirmed) !== JSON.stringify(prepared.unconfirmed)) {
      throw Object.assign(new Error('冻结期间草稿已变化，请核对排除清单'), {
        statusCode: 409,
        unconfirmed: rechecked.unconfirmed,
      });
    }

    const created = runTransaction(db, () => {
      if (projectArchived(db, projectId)) throw new CommandError(ARCHIVED_MESSAGE, 423);
      const projRow = db.prepare('SELECT review_rev, deleted_at FROM projects WHERE id=?').get(projectId) as
        | { review_rev: number; deleted_at: string | null }
        | undefined;
      if (!projRow || projRow.deleted_at) {
        throw new CommandError('项目不存在或已移入回收站，取消发布', 404);
      }
      if (projRow.review_rev !== prepared.projectReviewRev) {
        throw new CommandError('冻结期间项目已变更，请重新生成快照', 409);
      }

    const labels = db.prepare('SELECT version_label FROM review_snapshots WHERE project_id=?').all(projectId);
    const highest = labels.reduce((max, row) => {
      const match = /^R(\d+)$/i.exec(String(row.version_label));
      return match && BigInt(match[1]) > max ? BigInt(match[1]) : max;
    }, 0n);
    const versionLabel = String(opts.versionLabel ?? '').trim() || `R${highest + 1n}`;
    const note = String(opts.note ?? '').trim();

    const id = createId('snap');
    const ts = nowIso();
    const status = activate ? 'active' : 'candidate';
    const activatedAt = activate ? ts : null;

    if (activate) {
      db.prepare(
        `UPDATE review_snapshots
         SET status = 'archived'
         WHERE project_id = ? AND status = 'active'`
      ).run(projectId);
    }

    db.prepare(
      `INSERT INTO review_snapshots
        (id,project_id,version_label,note,status,manifest_json,diff_summary_json,created_by,created_at,activated_at,
         requirement_count,page_count,list_diff_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id, projectId, versionLabel, note, 'candidate', prepared.manifestJson, prepared.fullDiff, createdBy, ts, activatedAt,
      prepared.requirementCount, prepared.pageCount, prepared.listDiff
    );

    const linked = db.prepare(
      `INSERT INTO review_snapshot_files(snapshot_id,path,hash)
       SELECT ?, j.key, b.hash FROM json_each(?) j JOIN review_content_blobs b ON b.hash=j.value`
    ).run(id, prepared.refsJson);
    if (Number(linked.changes) !== prepared.filesSize) {
      throw new CommandError('冻结期间资源已被清理，请重新生成快照', 409);
    }

    if (activate) {
      db.prepare("UPDATE review_snapshots SET status='active' WHERE id=?").run(id);
      queueTransactionalWebhook(db, 'release.published', {
        projectId,
        snapshotId: id,
        versionLabel,
        requirementCount: prepared.requirementCount,
        pageCount: prepared.pageCount,
        actor: createdBy,
      });
    }

    logAudit(db, {
      projectId,
      actor: createdBy,
      action: 'review_snapshot.created',
      entityType: 'review_snapshot',
      entityId: id,
      payload: {
        versionLabel,
        status,
        excludedUnconfirmed: prepared.unconfirmed,
        requirementCount: prepared.requirementCount,
        pageCount: prepared.pageCount
      }
    });

    if (changelog) {
      const log = {
        title: changelog.title?.trim() || versionLabel,
        content: changelog.notes.trim(),
        requirementIds: [
          ...prepared.diffSummary.addedRequirements,
          ...prepared.diffSummary.changedRequirements,
          ...prepared.diffSummary.removedRequirements
        ].map(r => r.id),
        pageIds: [
          ...prepared.diffSummary.addedPages,
          ...prepared.diffSummary.changedPages,
          ...prepared.diffSummary.removedPages
        ].map(p => p.id)
      };
      db.prepare('INSERT INTO review_release_drafts(snapshot_id,log_json,notify_members) VALUES (?,?,?)')
        .run(id, JSON.stringify(log), changelog.notifyMembers ? 1 : 0);
      if (activate) publishReleaseDraft(db, projectId, id, ts);
    }

    const snapshotRow = db.prepare(`SELECT ${snapshotListColumns} FROM review_snapshots WHERE id=?`).get(id) as unknown as SnapshotListRow;
    const response: ReviewSnapshotResponse = {
      snapshot: mapSnapshotListItem(snapshotRow, { ...prepared.diffSummary })
    };

    // Atomically mark async job succeeded inside the SAME transaction; if ownership was lost
    // (e.g. another restart already marked it failed), roll back the entire snapshot publish.
    if (jobId) {
      const updatedJob = markJobSucceeded(db, jobId, response, '发布快照已完成');
      if (!updatedJob) {
        throw new CommandError('发布任务状态已失效（可能已被中断），已取消提交以避免重复发布', 409);
      }
    }

    return response;
    });

    return created;
  } catch (err) {
    if (insertedHashes.length > 0) {
      db.prepare(
        `DELETE FROM review_content_blobs
         WHERE hash IN (SELECT value FROM json_each(?))
           AND NOT EXISTS (SELECT 1 FROM review_snapshot_files f WHERE f.hash = review_content_blobs.hash)`
      ).run(JSON.stringify(insertedHashes));
    }
    throw err;
  }
}


/**
 * Before re-freezing an item that has no current draft, its latest milestone content becomes the draft again.
 * A PRD gets its working draft back; a page gets an atomic v2 head (origin 'restore'), never a legacy draft:
 * HTML that fails the gate is refused (422) and nothing is written.
 */
function restoreMissingDraft(
  db: DatabaseSync,
  projectId: string,
  entityType: 'page_html' | 'requirement_prd',
  entityId: string,
  content: string,
  note: string,
  actor: string
): void {
  if (entityType === 'requirement_prd') {
    saveWorkingDraft(db, { projectId, entityType, entityId, content, note, updatedBy: actor });
    return;
  }
  commitNewPageContent(db, {
    projectId, pageId: entityId, html: content, actor, origin: 'restore',
    rejectedPrefix: '页面没有当前草稿，最新定稿转换为原子原型 v2 时未通过门禁，未重新定稿：'
  });
}

export function registerReviewSnapshotRoutes(app: FastifyInstance, assetsRootDir: string): void {
  initializeMilestonePackages(app.db, assetsRootDir);

  app.get<{ Params:{id:string;requestId:string} }>('/api/projects/:id/snapshots/publish-requests/:requestId', async (request,reply) => {
    const project = resolveActiveProject(app.db,request.params.id);
    const receipt = project && publicationReceipt(app.db,project.id,request.workbenchUser?.id ?? 'local',request.params.requestId);
    if (!receipt) return reply.code(404).send({error:'暂未找到此次确认的发布请求'});
    return {job:receipt.job};
  });

  // Path 1: Preflight (offloaded to Worker thread — zero event-loop blocking)
  app.get<{ Params: { id: string } }>('/api/projects/:id/snapshots/preflight', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    try {
      const { unconfirmed } = selectConfirmedRelease(app.db, project.id, assetsRootDir);
      return { unconfirmed };
    } catch (error) {
      return sendWorkerError(reply, error);
    }
  });

  // Path 1b: One-click sync disk & refreeze draft_changed milestones
  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/review-snapshots/refreeze-changed',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      if (projectArchived(app.db, project.id)) {
        return reply.code(423).send({ error: ARCHIVED_MESSAGE });
      }

      const actorInfo = resolveReviewActor(app.db, request, project.id);
      const actor = workbenchActor(request, actorInfo.actor || 'pm');

      const { refrozenCount, remainingUnconfirmed } = runTransaction(app.db, () => {
        if (projectArchived(app.db, project.id)) {
          throw new CommandError(ARCHIVED_MESSAGE, 423);
        }
        const initial = selectConfirmedRelease(app.db, project.id, assetsRootDir);
        const changed = initial.unconfirmed.filter(item => item.reason === 'draft_changed');
        let count = 0;
        for (const item of changed) {
          const entityType = item.type === 'page' ? 'page_html' : 'requirement_prd';
          if (!readCurrentDraft(app.db, entityType, item.id, assetsRootDir)) {
            const latestMs = app.db
              .prepare(
                `SELECT content FROM milestones
                 WHERE project_id = ? AND entity_type = ? AND entity_id = ?
                 ORDER BY version DESC LIMIT 1`
              )
              .get(project.id, entityType, item.id) as { content: string } | undefined;
            if (latestMs) {
              restoreMissingDraft(app.db, project.id, entityType, item.id, String(latestMs.content), '同步最新页面资源并重新定稿冻结', actor);
            }
          }
          confirmMilestoneInTx(
            app.db,
            {
              projectId: project.id,
              entityType,
              entityId: item.id,
              note: '同步最新页面资源并重新定稿冻结',
              confirmedBy: actor,
              assetsRootDir,
            },
            { skipAutoReleaseLog: true }
          );
          count += 1;
        }
        if (count > 0) {
          logAudit(app.db, {
            projectId: project.id,
            actor,
            action: 'review_snapshot.refreeze_changed',
            entityType: 'project',
            entityId: project.id,
            payload: { refrozenCount: count, itemIds: changed.map(i => i.id) },
          });
        }
        const after = selectConfirmedRelease(app.db, project.id, assetsRootDir);
        return { refrozenCount: count, remainingUnconfirmed: after.unconfirmed };
      });

      return { ok: true, refrozenCount, remainingUnconfirmed } satisfies RefreezeChangedSnapshotsResponse;
    }
  );

  // Path 1c: Batch confirm pending items (by requirement, changed-only, or all project pending items)
  app.post<{
    Params: { id: string };
    Body: { scope?: 'all' | 'requirement' | 'changed'; requirementId?: string; note?: string };
  }>(
    '/api/projects/:id/review-snapshots/confirm-pending',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      if (projectArchived(app.db, project.id)) {
        return reply.code(423).send({ error: ARCHIVED_MESSAGE });
      }

      const body = request.body ?? {};
      const scope = body.scope === 'requirement' || body.scope === 'changed' ? body.scope : 'all';
      const requirementId = typeof body.requirementId === 'string' ? body.requirementId.trim() : '';
      if (scope === 'requirement' && !requirementId) {
        return reply.code(400).send({ error: '按需求定稿时必须提供 requirementId' });
      }

      const actorInfo = resolveReviewActor(app.db, request, project.id);
      const actor = workbenchActor(request, actorInfo.actor || 'pm');
      const confirmNote =
        (typeof body.note === 'string' && body.note.trim()) ||
        (scope === 'requirement' ? '按需求一键整包定稿' : scope === 'changed' ? '同步最新页面资源并重新定稿冻结' : '项目发布前一键全部定稿');

      const { confirmedCount, skippedCount, remainingUnconfirmed } = runTransaction(app.db, () => {
        if (projectArchived(app.db, project.id)) {
          throw new CommandError(ARCHIVED_MESSAGE, 423);
        }
        const initial = selectConfirmedRelease(app.db, project.id, assetsRootDir);
        const targets = initial.unconfirmed.filter(item => {
          if (item.reason === 'draft_unverifiable') return false;
          if (scope === 'changed') return item.reason === 'draft_changed';
          if (scope === 'requirement') {
            return item.requirementId === requirementId || (item.type === 'requirement' && item.id === requirementId);
          }
          return true;
        });

        const sharedFiles: SharedPackageFiles = new Map();
        let confirmed = 0;
        let skipped = 0;
        const confirmedIds: string[] = [];

        for (const item of targets) {
          const entityType = item.type === 'page' ? 'page_html' : 'requirement_prd';
          try {
            if (!readCurrentDraft(app.db, entityType, item.id, assetsRootDir)) {
              let fallbackContent: string | null = null;
              if (entityType === 'requirement_prd') {
                const reqRow = app.db
                  .prepare('SELECT prd_md FROM requirements WHERE id = ? AND project_id = ?')
                  .get(item.id, project.id) as { prd_md: string | null } | undefined;
                if (reqRow && typeof reqRow.prd_md === 'string') {
                  fallbackContent = reqRow.prd_md;
                }
              }
              if (fallbackContent === null) {
                const latestMs = app.db
                  .prepare(
                    `SELECT content FROM milestones
                     WHERE project_id = ? AND entity_type = ? AND entity_id = ?
                     ORDER BY version DESC LIMIT 1`
                  )
                  .get(project.id, entityType, item.id) as { content: string } | undefined;
                if (latestMs) fallbackContent = String(latestMs.content);
              }
              if (fallbackContent !== null) {
                restoreMissingDraft(app.db, project.id, entityType, item.id, fallbackContent, confirmNote, actor);
              }
            }
            confirmMilestoneInTx(
              app.db,
              {
                projectId: project.id,
                entityType,
                entityId: item.id,
                note: confirmNote,
                confirmedBy: actor,
                assetsRootDir,
              },
              { skipAutoReleaseLog: true, sharedFiles }
            );
            confirmed += 1;
            confirmedIds.push(item.id);
          } catch (err) {
            if (err instanceof CommandError) {
              skipped += 1;
              continue;
            }
            throw err;
          }
        }

        if (confirmed > 0) {
          logAudit(app.db, {
            projectId: project.id,
            actor,
            action: 'review_snapshot.confirm_pending',
            entityType: scope === 'requirement' ? 'requirement' : 'project',
            entityId: scope === 'requirement' ? requirementId : project.id,
            payload: { scope, requirementId: requirementId || undefined, confirmedCount: confirmed, skippedCount: skipped, itemIds: confirmedIds },
          });
        }
        const after = selectConfirmedRelease(app.db, project.id, assetsRootDir);
        return { confirmedCount: confirmed, skippedCount: skipped, remainingUnconfirmed: after.unconfirmed };
      });

      return { ok: true, confirmedCount, skippedCount, remainingUnconfirmed } satisfies ConfirmPendingReleaseResponse;
    }
  );

  // 1. List immutable review snapshots (omit heavy manifest_json)
  app.get<{ Params: { id: string } }>('/api/projects/:id/snapshots', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const rows = app.db
      .prepare(
        `SELECT ${snapshotListColumns} FROM review_snapshots
           WHERE project_id = ?
           ORDER BY created_at DESC, id DESC`
      )
      .all(project.id) as unknown as SnapshotListRow[];

    return {
      snapshots: rows.map(row => mapSnapshotListItem(row))
    } satisfies ReviewSnapshotsListResponse;
  });

  // Path 2: Auto-changelog suggestions (offloaded to Worker thread — zero event-loop blocking)
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/snapshots/changelog-suggestions',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      try {
        return await runSnapshotWorker<ChangelogSuggestionsResponse>(app.db, {
          op: 'changelog',
          projectId: project.id,
          assetsRootDir,
        });
      } catch (error) {
        return sendWorkerError(reply, error);
      }
    }
  );

  // Path 3: Create (freeze) a new immutable review snapshot
  // Supports both async mode (?async=1 or body.async=true -> 202 + job) and legacy sync response (201 + snapshot),
  // both executing heavy scan/hash/validation off the main event loop via worker_threads.
  app.post<{
    Params: { id: string };
    Querystring: { async?: string };
    Body: {
      versionLabel?: string;
      note?: string;
      activate?: boolean;
      acknowledgeUnconfirmed?: boolean;
      publishChangelog?: { title?: string; notes: string; notifyMembers?: boolean };
      createdBy?: string;
      async?: boolean;
      requestId?: string;
    };
  }>('/api/projects/:id/snapshots', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const body = request.body ?? {};
    const changelog = body.publishChangelog;
    if (changelog !== undefined && (!changelog || typeof changelog.notes !== 'string' || !changelog.notes.trim()
      || (changelog.title !== undefined && typeof changelog.title !== 'string')
      || (changelog.notifyMembers !== undefined && typeof changelog.notifyMembers !== 'boolean'))) {
      return reply.code(400).send({ error: '发布日志需要非空 notes 和有效的 title、notifyMembers' });
    }

    const actorInfo = resolveReviewActor(app.db, request, project.id);
    const createdBy = workbenchActor(request, String(body.createdBy ?? '').trim() || actorInfo.actor);
    const activate = body.activate === true;
    const acknowledgeUnconfirmed = body.acknowledgeUnconfirmed === true;
    const asyncMode = request.query?.async === '1' || request.query?.async === 'true' || body.async === true;

    if (body.requestId !== undefined && (!asyncMode || typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestId))) {
      return reply.code(400).send({ error: '后台发布需要有效的请求标识' });
    }
    if (asyncMode) {
      const payloadHash = sha256(JSON.stringify({
            versionLabel: String(body.versionLabel ?? '').trim(),
            note: String(body.note ?? '').trim(),
            activate,
            acknowledgeUnconfirmed,
            changelog: changelog ? { title: changelog.title?.trim() ?? null, notes: changelog.notes.trim(), notifyMembers: changelog.notifyMembers === true } : null,
          }));
      let claim: ReturnType<typeof claimPublication>;
      try {
        claim = claimPublication(app.db, project.id, request.workbenchUser?.id ?? 'local', body.requestId,
          payloadHash, createdBy, { versionLabel: body.versionLabel ?? '', activate });
      } catch (err) {
        const conflict = err as {statusCode?:number; code?:string; message:string; activeJobId?:string};
        if (conflict.statusCode !== 409) throw err;
        return reply.code(409).send({error:conflict.message,code:conflict.code,activeJobId:conflict.activeJobId});
      }
      const {job} = claim;
      if (claim.reused) return reply.code(202).send(claim);

      // Detach background worker execution; main thread returns 202 immediately.
      void (async () => {
        try {
          markJobRunning(app.db, job.id, 10, '启动后台打包线程');
          const prepared = await runSnapshotWorker<PreparedPublishResult>(
            app.db,
            {
              op: 'prepare_publish',
              projectId: project.id,
              assetsRootDir,
              activate,
              acknowledgeUnconfirmed,
            },
            (pct, stage) => {
              try {
                markJobRunning(app.db, job.id, pct, stage);
              } catch {
                // ignore if db closed
              }
            }
          );
          commitPreparedSnapshot(app.db, assetsRootDir, {
            projectId: project.id,
            prepared,
            versionLabel: body.versionLabel,
            note: body.note,
            activate,
            createdBy,
            changelog,
            jobId: job.id,
          });
        } catch (err) {
          try {
            if (err instanceof SnapshotWorkerError) {
              markJobFailed(app.db, job.id, {
                code: err.code ?? (err.statusCode === 409 ? 'release_conflict' : 'publish_failed'),
                message: err.message,
                details: err.unconfirmed ? { unconfirmed: err.unconfirmed } : err.pageCodes ? { pageCodes: err.pageCodes } : undefined,
              });
            } else if (err instanceof Error) {
              markJobFailed(app.db, job.id, {
                code: (err as { statusCode?: number }).statusCode === 409 ? 'release_conflict' : 'publish_failed',
                message: err.message,
              });
            } else {
              markJobFailed(app.db, job.id, { code: 'publish_failed', message: String(err) });
            }
          } catch {
            // ignore if db closed
          }
        }
      })();

      return reply.code(202).send({ job });
    }

    try {
      const prepared = await runSnapshotWorker<PreparedPublishResult>(app.db, {
        op: 'prepare_publish',
        projectId: project.id,
        assetsRootDir,
        activate,
        acknowledgeUnconfirmed,
      });
      const response = commitPreparedSnapshot(app.db, assetsRootDir, {
        projectId: project.id,
        prepared,
        versionLabel: body.versionLabel,
        note: body.note,
        activate,
        createdBy,
        changelog,
      });
      return reply.code(201).send(response);
    } catch (error) {
      return sendWorkerError(reply, error);
    }
  });

  // Path 4: Activate / 1-click rollback to a snapshot (heavy candidate scan offloaded to Worker)
  app.post<{ Params: { id: string; snapId: string }; Body: { acknowledgeUnconfirmed?: boolean } }>(
    '/api/projects/:id/snapshots/:snapId/activate',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      const acknowledgeUnconfirmed = request.body?.acknowledgeUnconfirmed === true;
      let checked: ActivateCheckResult;
      try {
        checked = await runSnapshotWorker<ActivateCheckResult>(app.db, {
          op: 'activate_check',
          projectId: project.id,
          snapId: request.params.snapId,
          assetsRootDir,
          acknowledgeUnconfirmed,
        });
      } catch (error) {
        return sendWorkerError(reply, error);
      }

      if (checked.emptyPageCodes.length) {
        return reply.code(409).send(new EmptyReleasePages(checked.emptyPageCodes).response());
      }
      if (checked.invalidAssetPath) {
        return reply.code(409).send({ error: '旧快照含不在发布范围的页面资源，请迁移依赖并重新冻结：' + checked.invalidAssetPath });
      }

      return runTransaction(app.db, () => {
        if (projectArchived(app.db,project.id)) return reply.code(423).send({error:ARCHIVED_MESSAGE});
        const liveProject = app.db
          .prepare('SELECT id, review_rev FROM projects WHERE id = ? AND deleted_at IS NULL')
          .get(project.id) as { id: string; review_rev: unknown } | undefined;
        if (!liveProject) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
        if (liveProject.review_rev !== checked.projectReviewRev) {
          return reply.code(409).send({ error: '激活期间项目已变更，请重新预检后再激活' });
        }

        const existing = app.db
          .prepare('SELECT * FROM review_snapshots WHERE id = ? AND project_id = ?')
          .get(request.params.snapId, project.id) as unknown as SnapshotRow | undefined;
        if (!existing) return reply.code(404).send({ error: '快照不存在' });
        if (existing.status !== checked.snapshotStatus) {
          return reply.code(409).send({ error: '快照状态在激活前已发生变化，请刷新后重试' });
        }

        const ts = nowIso();
        const manifest = parseJsonOr<Partial<SnapshotManifest> & { catalog?: unknown; confirmedOnly?: boolean }>(existing.manifest_json, {});
        if (existing.status === 'candidate' && checked.unconfirmed.length) {
          // The frozen diff stays as frozen; what this activation excluded is recorded beside it.
          app.db.prepare('UPDATE review_snapshots SET activation_excluded_json = ? WHERE id = ?')
            .run(JSON.stringify(checked.unconfirmed), existing.id);
        }

        app.db
          .prepare(
            `UPDATE review_snapshots
             SET status = 'archived'
             WHERE project_id = ? AND status = 'active' AND id != ?`
          )
          .run(project.id, existing.id);

        app.db
          .prepare(
            `UPDATE review_snapshots
             SET status = 'active', activated_at = ?
             WHERE id = ? AND project_id = ?`
          )
          .run(ts, existing.id, project.id);
        publishReleaseDraft(app.db, project.id, existing.id, ts);

        const actorInfo = resolveReviewActor(app.db, request, project.id);
        logAudit(app.db, {
          projectId: project.id,
          actor: actorInfo.actor || 'pm',
          action: 'review_snapshot.activated',
          entityType: 'review_snapshot',
          entityId: existing.id,
          payload: { versionLabel: existing.version_label, previousStatus: existing.status }
        });
        if (existing.status !== 'active') {
          queueTransactionalWebhook(app.db, 'release.published', {
            projectId: project.id,
            snapshotId: existing.id,
            versionLabel: existing.version_label,
            requirementCount: manifest.requirements?.length ?? 0,
            pageCount: manifest.pages?.length ?? 0,
            actor: actorInfo.actor || 'pm',
          });
        }

        const updated = app.db
          .prepare(`SELECT ${snapshotListColumns} FROM review_snapshots WHERE id=?`)
          .get(existing.id) as unknown as SnapshotListRow;
        return {
          snapshot: mapSnapshotListItem({
            ...updated,
            requirement_count: updated.requirement_count ?? manifest.requirements?.length ?? 0,
            page_count: updated.page_count ?? manifest.pages?.length ?? 0
          }, parseJsonOr(existing.diff_summary_json, {}))
        } satisfies ReviewSnapshotResponse;
      });
    }
  );

  // 5. Delete a non-active snapshot
  app.delete<{ Params: { id: string; snapId: string } }>(
    '/api/projects/:id/snapshots/:snapId',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      const existing = app.db
        .prepare('SELECT * FROM review_snapshots WHERE id = ? AND project_id = ?')
        .get(request.params.snapId, project.id) as unknown as SnapshotRow | undefined;
      if (!existing) return reply.code(404).send({ error: '快照不存在' });

      if (existing.status === 'active') {
        return reply.code(400).send({ error: '不能删除当前生效的快照' });
      }

      try {
        runTransaction(app.db, () => {
          // Acceptance verdicts and annotations cite the frozen content of this snapshot; deleting it
          // would leave them pointing at nothing and let blob GC drop the evidence.
          const evidence = app.db
            .prepare(
              `SELECT EXISTS (SELECT 1 FROM review_verdicts WHERE snapshot_id = ?)
                   OR EXISTS (SELECT 1 FROM annotations WHERE snapshot_id = ?) AS used`
            )
            .get(existing.id, existing.id) as { used: number };
          if (Number(evidence.used)) {
            throw new CommandError(
              '该快照已有验收结论或批注引用，删除会丢失验收证据，只能隐藏，不能删除',
              409,
              'SNAPSHOT_HAS_EVIDENCE'
            );
          }
          // Re-checked under the writer lock: an activation committed since the read above must not be deleted.
          const removed = app.db
            .prepare("DELETE FROM review_snapshots WHERE id = ? AND project_id = ? AND status <> 'active'")
            .run(existing.id, project.id);
          if (!removed.changes) throw new CommandError('不能删除当前生效的快照', 409, 'SNAPSHOT_ACTIVE');
          app.db.exec(
            'DELETE FROM review_content_blobs WHERE NOT EXISTS (SELECT 1 FROM review_snapshot_files f WHERE f.hash=review_content_blobs.hash)'
          );
        });
      } catch (error) {
        if (error instanceof CommandError) {
          return reply.code(error.statusCode).send({ error: error.message, code: error.code });
        }
        throw error;
      }

      const actorInfo = resolveReviewActor(app.db, request, project.id);
      logAudit(app.db, {
        projectId: project.id,
        actor: actorInfo.actor || 'pm',
        action: 'review_snapshot.deleted',
        entityType: 'review_snapshot',
        entityId: existing.id,
        payload: { versionLabel: existing.version_label }
      });

      return { ok: true, id: existing.id } satisfies OkIdResponse;
    }
  );

  registerVerdictAndConsistencyRoutes(app, assetsRootDir);
}
