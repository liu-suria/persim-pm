/** Formal Review Site page / PRD content: lazy HTML, rendered page, PRD markdown. */
import { requestHost } from '../../utils/request-origin.js';
import type { FastifyInstance } from 'fastify';
import { activeReviewSnapshot, snapshotDocument, snapshotRows } from '../review-access/snapshot-store.js';
import { resolveReviewSiteProject } from '../isolation/host-guard.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { canViewUnconfirmedDrafts, resolveReviewActor } from '../review-access/review-actor.js';
import { previewBootstrap, sendPrototypeHtml } from './prototype-runtime.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { renderAtomicDocument } from '../prototype-v2/render.js';
import { resolvePagePackage } from '../prototype-v2/page-source.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export function registerReviewContentRoutes(
  app: FastifyInstance,
  options: { requireAuth: boolean }
): void {
  const { requireAuth } = options;

  // 6a. On-demand single page HTML content (fast lazy load for Formal Review Site)
  app.get<{ Params: { id: string; pageId: string }; Querystring: { source?: string } }>(
    '/api/projects/:id/review-pages/:pageId/content',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      let snapshot = activeReviewSnapshot(app.db, project.id);
      let actorInfo = resolveReviewActor(app.db, request, project.id, snapshot?.manifest.catalog);
      const isFormalReviewHost = Boolean(
        request.reviewSiteProjectId ||
          resolveReviewSiteProject(app.db, requestHost(request))
      );
      const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], project.id);
      const canUseLiveSource =
        !isFormalReviewHost &&
        (Boolean(actorInfo.workbenchSession) ||
          (!requireAuth && !actorInfo.memberSession && !guestSession));
      const wantLive =
        (request.query?.source === 'live' || request.query?.source === 'draft') && canUseLiveSource;
      if (wantLive && snapshot) {
        snapshot = undefined;
        actorInfo = resolveReviewActor(app.db, request, project.id);
      }
      const page = snapshot
        ? snapshotRows(snapshot, 'pages').find((p) => p.id === request.params.pageId)
        : (app.db
            .prepare('SELECT id, requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
            .get(request.params.pageId, project.id) as { id: string; requirement_id: string } | undefined);
      if (!page) return reply.code(404).send({ error: '页面不存在' });

      if (
        actorInfo.allowedRequirementIds &&
        !actorInfo.allowedRequirementIds.has(String(page.requirement_id))
      ) {
        return reply.code(403).send({ error: '该页面超出当前账号的授权范围' });
      }

      if (snapshot)
        return {
          pageId: page.id,
          previewHtml: snapshotDocument(app.db, project.id, snapshot, 'pages', String(page.id)),
          previewSource: 'snapshot'
        };
      // The latest finalized package; the head only for a live preview, or before any finalize for readers who may see drafts.
      const confirmed = resolvePagePackage(app.db, { projectId: project.id, pageId: String(page.id), draftsAllowed: false });
      const live =
        wantLive || (!confirmed.ok && canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) }))
          ? resolvePagePackage(app.db, { projectId: project.id, pageId: String(page.id), draftsAllowed: true })
          : confirmed;
      if (!live.ok) return { pageId: page.id, previewHtml: '', previewSource: 'empty' };
      const index = readPackageFile(app.db, live.packageId, 'index.html');
      return {
        pageId: page.id,
        previewHtml: index ? new TextDecoder().decode(index.bytes) : '',
        previewSource: live.mode === 'draft' ? 'draft' : 'milestone'
      };
    }
  );

  // 6a-render. Serve single page (or sub-view ?entry=...) HTML directly over HTTP
  app.get<{
    Params: { id: string; pageId: string };
    Querystring: { entry?: string; source?: string; viewport?: string; bootstrap?: string };
  }>('/api/projects/:id/review-pages/:pageId/render', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).type('text/plain').send(PROJECT_NOT_FOUND);

    let snapshot = activeReviewSnapshot(app.db, project.id);
    let actorInfo = resolveReviewActor(app.db, request, project.id, snapshot?.manifest.catalog);
    const isFormalReviewHost = Boolean(
      request.reviewSiteProjectId ||
        resolveReviewSiteProject(app.db, requestHost(request))
    );
    const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], project.id);
    const canPreviewDraft =
      !isFormalReviewHost &&
      (Boolean(actorInfo.workbenchSession) ||
        (!requireAuth && !actorInfo.memberSession && !guestSession));
    const wantDraft =
      (request.query?.source === 'draft' || request.query?.source === 'live') && canPreviewDraft;
    if (wantDraft && snapshot) {
      snapshot = undefined;
      actorInfo = resolveReviewActor(app.db, request, project.id);
    }
    const page = snapshot
      ? snapshotRows(snapshot, 'pages').find((p) => p.id === request.params.pageId)
      : (app.db
          .prepare(
            'SELECT id, code, title, requirement_id, endpoint_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
          )
          .get(request.params.pageId, project.id) as
          | {
              id: string;
              code: string;
              title: string;
              requirement_id: string;
              endpoint_id?: string | null;
            }
          | undefined);
    if (!page) return reply.code(404).type('text/plain').send('页面不存在');

    if (
      actorInfo.allowedRequirementIds &&
      !actorInfo.allowedRequirementIds.has(String(page.requirement_id))
    ) {
      return reply.code(403).type('text/plain').send('无权查看该页面');
    }

    // Customers and guests see finalized content only: the snapshot's package, else the latest finalized package.
    const draftsAllowed = canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) });
    const bootstrap = previewBootstrap(app, request, project, String(page.id), String(page.requirement_id), wantDraft, snapshot?.id, !draftsAllowed);
    if (request.query.bootstrap === '1') return reply.header('Cache-Control','no-store').send(bootstrap);
    const requestedEntry = (request.query?.entry ?? '').trim();
    const source = resolvePagePackage(app.db, { projectId: project.id, pageId: String(page.id), snapshot, draftsAllowed });
    if (!source.ok) return reply.code(source.status).header('Cache-Control', 'no-store').send({ error: source.error });
    const pageEndpointId = page.endpoint_id ? String(page.endpoint_id) : null;
    const snapshotCatalog = source.mode === 'snapshot' ? snapshot?.manifest.catalog : undefined;
    const frozenThemeCss =
      pageEndpointId && snapshotCatalog?.themes && Object.hasOwn(snapshotCatalog.themes, pageEndpointId)
        ? snapshotCatalog.themes[pageEndpointId]
        : undefined;
    const frozenRuntimeJs =
      snapshotCatalog?.runtimes !== undefined
        ? (pageEndpointId ? (snapshotCatalog.runtimes[pageEndpointId] ?? '') : '')
        : undefined;
    const rendered = renderAtomicDocument(app.db, {
      projectId: project.id,
      pageId: String(page.id),
      packageId: source.packageId,
      viewKey: requestedEntry || undefined,
      mode: source.mode,
      pins: source.pins,
      inlineSharedAssets: true,
      frozenThemeCss,
      frozenRuntimeJs,
    });
    if (requestedEntry && !rendered.viewMatched) {
      return reply.code(404).header('Cache-Control', 'no-store').send({ error: '该页面没有这个分屏：' + requestedEntry });
    }
    return sendPrototypeHtml(reply, rendered.html, bootstrap);
  });

  // 6a-2. On-demand single requirement PRD markdown content
  app.get<{ Params: { id: string; reqId: string }; Querystring: { source?: string } }>(
    '/api/projects/:id/review-requirements/:reqId/content',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      let snapshot = activeReviewSnapshot(app.db, project.id);
      let actorInfo = resolveReviewActor(app.db, request, project.id, snapshot?.manifest.catalog);
      const guestSession = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], project.id);
      const isFormalReviewHost = Boolean(
        request.reviewSiteProjectId ||
          resolveReviewSiteProject(app.db, requestHost(request))
      );
      const canUseLiveSource =
        !isFormalReviewHost &&
        (Boolean(actorInfo.workbenchSession) ||
          (!requireAuth && !actorInfo.memberSession && !guestSession));
      const wantLive =
        (request.query?.source === 'live' || request.query?.source === 'draft') && canUseLiveSource;
      if (wantLive && snapshot) {
        snapshot = undefined;
        actorInfo = resolveReviewActor(app.db, request, project.id);
      }

      if (
        (guestSession &&
          !actorInfo.memberSession &&
          !actorInfo.workbenchSession) ||
        (actorInfo.memberPermissions && !actorInfo.memberPermissions.canViewPrd)
      ) {
        return { requirementId: request.params.reqId, previewMarkdown: null, previewSource: 'restricted' };
      }

      const reqRow = snapshot
        ? snapshotRows(snapshot, 'requirements').find((r) => r.id === request.params.reqId)
        : (app.db
            .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
            .get(request.params.reqId, project.id) as { id: string } | undefined);
      if (!reqRow) return reply.code(404).send({ error: '需求不存在' });
      if (actorInfo.allowedRequirementIds && !actorInfo.allowedRequirementIds.has(String(reqRow.id))) {
        return reply.code(403).send({ error: '该需求超出当前账号的授权范围' });
      }

      if (snapshot)
        return {
          requirementId: reqRow.id,
          previewMarkdown: snapshotDocument(app.db, project.id, snapshot, 'requirements', String(reqRow.id)),
          previewSource: 'snapshot'
        };
      if (wantLive) {
        const liveDraft = app.db
          .prepare(
            `SELECT content FROM working_drafts
             WHERE project_id = ? AND entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'`
          )
          .get(project.id, String(reqRow.id)) as { content: string } | undefined;
        if (liveDraft && String(liveDraft.content ?? '').trim()) {
          return {
            requirementId: reqRow.id,
            previewMarkdown: String(liveDraft.content ?? ''),
            previewSource: 'draft'
          };
        }
      }
      const ms = app.db
        .prepare(
          `SELECT content FROM milestones
           WHERE project_id = ? AND entity_type = 'requirement_prd' AND entity_id = ?
           ORDER BY version DESC LIMIT 1`
        )
        .get(project.id, String(reqRow.id)) as { content: string } | undefined;
      if (ms) {
        return {
          requirementId: reqRow.id,
          previewMarkdown: String(ms.content ?? ''),
          previewSource: 'milestone'
        };
      }
      if (!canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) })) {
        return { requirementId: reqRow.id, previewMarkdown: '', previewSource: 'empty' };
      }
      const draft = app.db
        .prepare(
          `SELECT content FROM working_drafts
           WHERE project_id = ? AND entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'`
        )
        .get(project.id, String(reqRow.id)) as { content: string } | undefined;
      return {
        requirementId: reqRow.id,
        previewMarkdown: draft ? String(draft.content ?? '') : '',
        previewSource: draft ? 'draft' : 'empty'
      };
    }
  );
}
