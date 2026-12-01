import type { FastifyInstance } from 'fastify';
import { reviewReadContext } from './visible-pages.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/delivery.js';
import { getProjectStatusLabel, isStatusAllowedForRole, isValidProjectStatus } from '../project-config/status-config.js';
import { applyReviewStatusChange, memberStatusDenial } from '../project-config/status-service.js';
import {
  canViewUnconfirmedDrafts,
  resolveReviewActor,
  VALID_REVIEW_STATUSES
} from './auth.js';
import { registerReviewDevCollabRoutes } from './dev-collab-routes.js';
import { registerGuestRoutes } from './guest-routes.js';
import { assembleReviewDataPayload } from './review-data-helpers.js';
import { buildReviewActorScopeKey, computeReviewDataEtag, matchesIfNoneMatch } from './review-etag.js';
import { registerReviewSnapshotRoutes } from './snapshots-routes.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { registerPageSpecRoutes } from './page-spec-routes.js';
import { registerReviewContentRoutes } from './content-routes.js';
import { registerReviewExportRoutes } from './export-routes.js';

const MAX_REVIEW_DATA_CACHE = 32;
const reviewDataCache = new Map<string, string>();

export async function registerReviewRoutes(
  app: FastifyInstance,
  options: { dbPath?: string; requireAuth?: boolean } = {}
): Promise<void> {
  const requireAuth = options.requireAuth ?? process.env.SURIA_V2_AUTH === '1';
  const assetsRootDir =
    resolveAssetsRootDir(options.dbPath);

  // 1-5. Guest links & guest entry routes
  registerGuestRoutes(app);

  // 6. Review Station aggregated data (supports ?lite=1 and internal ?source=live)
  app.get<{ Params: { id: string }; Querystring: { lite?: string; source?: string } }>(
    '/api/projects/:id/review-data',
    async (request, reply) => {
      const lite = request.query?.lite === '1' || request.query?.lite === 'true';
      const project = app.db
        .prepare('SELECT * FROM projects WHERE id = ? OR slug = ?')
        .get(request.params.id, request.params.id) as Record<string, unknown> | undefined;
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      const projectId = String(project.id);

      const { snapshot, actorInfo, guestSession } = reviewReadContext(app.db, request, projectId, requireAuth);

      const {
        memberSession,
        memberPermissions,
        canChangeStatus,
        rolePermissions,
        allowedRequirementIds
      } = actorInfo;
      const hidePrd = Boolean(
        (guestSession && !memberSession && !actorInfo.workbenchSession) ||
          (memberPermissions && !memberPermissions.canViewPrd)
      );
      const canViewStatusLogs = Boolean(
        (memberSession || actorInfo.workbenchSession) && rolePermissions.canViewStatusLogs
      );
      const canViewContracts = Boolean(
        (memberSession || actorInfo.workbenchSession) && rolePermissions.canViewContracts
      );
      // DB-backed role permissions (incl. v2.7.3 dictionary overrides), never the cookie's role.
      const canEditSpec = Boolean(
        actorInfo.workbenchSession || (memberSession && rolePermissions.canEditSpec)
      );

      const allowDrafts = canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) });

      const scopeKey = buildReviewActorScopeKey({
        actor: actorInfo.actor,
        isWorkbench: Boolean(actorInfo.workbenchSession),
        memberId: memberSession?.memberId ?? null,
        memberPermissions,
        guestSession,
        canChangeStatus,
        canViewStatusLogs,
        canViewContracts,
        allowedRequirementIds
      });

      const fastEtag = computeReviewDataEtag(app.db, projectId, {
        lite,
        hidePrd,
        snapshotId: snapshot?.id ?? null,
        catalog: snapshot?.manifest.catalog,
        scopeKey,
        canEditSpec,
        hideDrafts: !allowDrafts
      });

      reply.header('Cache-Control', 'private, no-cache');
      reply.header('ETag', fastEtag);
      if (matchesIfNoneMatch(request.headers['if-none-match'], fastEtag)) {
        return reply.code(304).send();
      }

      const responseCacheKey = `${projectId}:${fastEtag}:${Number(rolePermissions.canViewStatus)}:${Number(Boolean(memberSession || guestSession))}`;
      const cachedJson = reviewDataCache.get(responseCacheKey);
      if (cachedJson !== undefined) {
        reviewDataCache.delete(responseCacheKey);
        reviewDataCache.set(responseCacheKey, cachedJson);
        return reply.type('application/json; charset=utf-8').send(cachedJson);
      }

      const payload = assembleReviewDataPayload({
        app,
        assetsRootDir,
        project,
        projectId,
        lite,
        snapshot,
        actorInfo,
        guestSession,
        hidePrd,
        canViewStatusLogs,
        canViewContracts,
        allowDrafts
      });

      if (memberSession || guestSession) {
        payload.specialSpecs = payload.specialSpecs.filter(spec => spec.category !== 'workflow_ai');
        if (!rolePermissions.canViewStatus) {
          // Snapshot version objects can be shared with later readers.
          const withoutStatus = <T extends object>(entity: T): T => {
            const copy = { ...entity };
            Reflect.deleteProperty(copy, 'status');
            Reflect.deleteProperty(copy, 'reviewStatus');
            return copy;
          };
          payload.requirements = payload.requirements.map(withoutStatus);
          payload.pages = payload.pages.map(withoutStatus);
          payload.versions = payload.versions.map(withoutStatus);
        }
        const pages = new Set(payload.pages.map(page => String(page.id)));
        for (const page of payload.pages) {
          if (page.sourcePageId && !pages.has(page.sourcePageId)) page.sourcePageId = null;
        }
        if (payload.activeSnapshot && allowedRequirementIds) {
          payload.activeSnapshot.requirementCount = payload.requirements.length;
          payload.activeSnapshot.pageCount = payload.pages.length;
        }
      }
      const serialized = JSON.stringify(payload);
      if (serialized.length <= 4 * 1024 * 1024) {
        if (reviewDataCache.size >= MAX_REVIEW_DATA_CACHE) {
          const oldest = reviewDataCache.keys().next().value;
          if (oldest) reviewDataCache.delete(oldest);
        }
        reviewDataCache.set(responseCacheKey, serialized);
      }
      return reply.type('application/json; charset=utf-8').send(serialized);
    }
  );

  registerPageSpecRoutes(app);

  // 6a. Page / PRD content, rendered pages and page-local assets
  registerReviewContentRoutes(app, { assetsRootDir, requireAuth });

  // 6b. Right-click review status update on Formal Review Site
  type ReviewStatusBody = {
    kind?: string;
    targetType?: string;
    id?: string;
    targetId?: string;
    status?: string;
    note?: string;
    syncMatchingPages?: boolean;
  };

  const handleReviewStatusUpdate = async (
    request: import('fastify').FastifyRequest<{ Params: { id: string }; Body: ReviewStatusBody }>,
    reply: import('fastify').FastifyReply
  ) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const projectId = project.id;

    const actorInfo = resolveReviewActor(app.db, request, projectId);
    if (!actorInfo.canChangeStatus) {
      return reply
        .code(403)
        .send({ error: '当前账号无权更新评审状态' });
    }

    const body = request.body ?? {};
    const kind = body.kind ?? body.targetType;
    const rawTargetId = body.id ?? body.targetId;
    const targetId = typeof rawTargetId === 'string' ? rawTargetId.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim() : '';
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    const syncMatchingPagesRequested = typeof body.syncMatchingPages === 'boolean';
    const syncMatchingPages = body.syncMatchingPages === true;

    if (kind !== 'requirement' && kind !== 'page' && kind !== 'version' && kind !== 'flow') {
      return reply.code(400).send({ error: 'Invalid kind: must be "version", "requirement", "page" or "flow"' });
    }
    if (!targetId) {
      return reply.code(400).send({ error: 'Target id is required' });
    }

    if (kind === 'flow') {
      if (!status || !isValidProjectStatus(app.db, projectId, 'page', status)) {
        return reply.code(400).send({ error: `Invalid flow review status: ${String(status ?? '')}` });
      }
      const denial = memberStatusDenial(
        app.db,
        projectId,
        'page',
        status,
        actorInfo.workbenchSession ? undefined : actorInfo.rolePermissions
      );
      if (denial) return reply.code(403).send({ error: denial });

      const existingFlow = app.db
        .prepare(
          `SELECT f.id, f.requirement_id, COALESCE(NULLIF(pf.title, ''), f.title) AS title,
                  COALESCE(pf.code, '') AS code, COALESCE(f.review_status, 'ready') AS review_status
           FROM requirement_flows f
           LEFT JOIN project_flows pf ON pf.id = f.project_flow_id
           WHERE f.id = ? AND f.project_id = ?`
        )
        .get(targetId, projectId) as
        | { id: string; requirement_id: string; title: string; code: string; review_status: string }
        | undefined;
      if (!existingFlow) {
        return reply.code(404).send({ error: 'Flow not found' });
      }
      if (
        actorInfo.allowedRequirementIds &&
        !actorInfo.allowedRequirementIds.has(existingFlow.requirement_id)
      ) {
        return reply.code(403).send({ error: '当前账号无权操作该需求范围' });
      }
      const ts = nowIso();
      if ((existingFlow.review_status || '').trim().toLowerCase() !== status.trim().toLowerCase()) {
        app.db
          .prepare('UPDATE requirement_flows SET review_status = ?, updated_at = ? WHERE id = ? AND project_id = ?')
          .run(status, ts, targetId, projectId);
        app.db
          .prepare('UPDATE projects SET review_rev = review_rev + 1, updated_at = ? WHERE id = ?')
          .run(ts, projectId);
        logAudit(app.db, {
          projectId,
          actor: actorInfo.actor,
          action: 'review.status_changed',
          entityType: 'flow',
          entityId: targetId,
          payload: {
            kind: 'flow',
            code: existingFlow.code,
            title: existingFlow.title,
            requirementId: existingFlow.requirement_id,
            from: existingFlow.review_status,
            to: status,
            ...(note ? { note } : {})
          }
        });
      }
      return { ok: true, kind: 'flow', id: targetId, reviewStatus: status };
    }

    if (kind === 'version') {
      if (!status || !isValidProjectStatus(app.db, projectId, 'version', status)) {
        return reply.code(400).send({ error: `Invalid version status: ${String(status ?? '')}` });
      }
      if (
        !actorInfo.workbenchSession &&
        !actorInfo.rolePermissions.allowedVersionStatuses.includes(status)
      ) {
        return reply.code(403).send({ error: '当前角色无权修改版本至此状态' });
      }
      if (
        !actorInfo.workbenchSession &&
        !isStatusAllowedForRole(app.db, projectId, 'version', status, actorInfo.rolePermissions.normalizedRole)
      ) {
        return reply.code(403).send({ error: '该状态仅限指定角色设置' });
      }
      const existingVer = app.db
        .prepare('SELECT id, code, title, status FROM project_versions WHERE id = ? AND project_id = ?')
        .get(targetId, projectId) as { id: string; code: string; title: string; status: string } | undefined;
      const perms = actorInfo.memberPermissions;
      if (perms && perms.scopeType !== 'project' &&
        (perms.scopeType !== 'version' || !existingVer || !perms.scopeIds.some(ref => ref === existingVer.id || ref === existingVer.code))) {
        return reply.code(403).send({ error: '当前账号无权修改该版本' });
      }
      if (!existingVer) {
        return reply.code(404).send({ error: 'Version not found' });
      }
      const ts = nowIso();
      if ((existingVer.status || '').trim().toLowerCase() !== status.trim().toLowerCase()) {
        app.db
          .prepare('UPDATE project_versions SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?')
          .run(status, ts, targetId, projectId);
        logAudit(app.db, {
          projectId,
          actor: actorInfo.actor,
          action: 'review.status_changed',
          entityType: 'version',
          entityId: targetId,
          payload: {
            kind: 'version',
            code: existingVer.code,
            title: existingVer.title,
            from: existingVer.status,
            to: status,
            ...(note ? { note } : {})
          }
        });
        try {
          const prevLabel = getProjectStatusLabel(app.db, projectId, 'version', existingVer.status);
          const nextLabel = getProjectStatusLabel(app.db, projectId, 'version', status);
          const bodyParts = [`${actorInfo.actor} 将版本状态从「${prevLabel}」更新为「${nextLabel}」`];
          if (note) {
            bodyParts.push(`备注：${note}`);
          }
          dispatchRoutedNotification(app.db, {
            projectId,
            eventKey: 'version_status_changed',
            title: `版本状态变更：${existingVer.code} ${existingVer.title}（${prevLabel} → ${nextLabel}）`,
            body: bodyParts.join('\n'),
            targetTab: 'review',
            targetId,
            entityType: 'version',
            entityId: targetId,
            excludeMemberId: actorInfo.memberSession?.memberId ?? null,
            excludeActorUsername: actorInfo.memberSession?.username ?? null
          });
        } catch {
          // best effort
        }
      }
      return { ok: true, kind, id: targetId, reviewStatus: status };
    }

    if (!status || !isValidProjectStatus(app.db, projectId, kind, status)) {
      return reply.code(400).send({ error: `Invalid review status: ${String(status ?? '')}` });
    }
    const denial = memberStatusDenial(app.db, projectId, kind, status,
      actorInfo.workbenchSession ? undefined : actorInfo.rolePermissions);
    if (denial) return reply.code(403).send({ error: denial });

    const existing = app.db
      .prepare(
        kind === 'requirement'
          ? 'SELECT id, code, title, review_status FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
          : 'SELECT id, code, title, review_status, requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
      )
      .get(targetId, projectId) as
      | { id: string; code: string; title: string; review_status: string; requirement_id?: string }
      | undefined;
    if (!existing) {
      return reply
        .code(404)
        .send({ error: kind === 'requirement' ? 'Requirement not found' : 'Page not found' });
    }
    const entityReqId = kind === 'requirement' ? existing.id : existing.requirement_id;
    if (actorInfo.allowedRequirementIds && entityReqId && !actorInfo.allowedRequirementIds.has(entityReqId)) {
      return reply.code(403).send({ error: '当前账号无权操作该需求范围' });
    }

    const canSyncPages =
      syncMatchingPages &&
      (kind !== 'requirement' ||
        !memberStatusDenial(
          app.db,
          projectId,
          'page',
          status,
          actorInfo.workbenchSession ? undefined : actorInfo.rolePermissions
        ));

    const { syncedPageIds } = applyReviewStatusChange(app.db, {
      projectId,
      kind,
      target: existing,
      status,
      actor: actorInfo.actor,
      origin: 'review',
      note: note || undefined,
      syncMatchingPages: canSyncPages,
      excludeMemberId: actorInfo.memberSession?.memberId ?? null,
      excludeActorUsername: actorInfo.memberSession?.username ?? null
    });

    return {
      ok: true,
      kind,
      id: targetId,
      reviewStatus: status,
      ...(kind === 'requirement' && syncMatchingPagesRequested
        ? { syncedPageIds, syncedPageCount: syncedPageIds.length }
        : {})
    };
  };

  app.post<{ Params: { id: string }; Body: ReviewStatusBody }>(
    '/api/projects/:id/review-status',
    handleReviewStatusUpdate
  );
  app.patch<{ Params: { id: string }; Body: ReviewStatusBody }>(
    '/api/projects/:id/review-status',
    handleReviewStatusUpdate
  );

  // 6c & 6d. Formal Review Site dev issues, contract acks, dev prompt & token revoke
  registerReviewDevCollabRoutes(app);

  // 6e. Immutable review snapshots, changelog suggestions, formal verdicts & PRD-prototype consistency check
  registerReviewSnapshotRoutes(app, assetsRootDir);

  // 7-8. Spec pack export, proto-sync CLI, flow map & dead-link scanner
  registerReviewExportRoutes(app, requireAuth);
}
