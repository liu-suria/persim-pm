import { sha256 } from '../../utils/ids.js';
/** Formal Review Site page / PRD content: lazy HTML, rendered page, page-local assets, PRD markdown. */
import { readReviewAsset } from '../../utils/assets-root.js';
import { requestHost } from '../../utils/request-origin.js';
import type { FastifyInstance } from 'fastify';
import { snapshotRows } from '../review-access/snapshot-store.js';
import { snapshotDocument, snapshotFile, pinAssetUrls } from '../review-access/snapshot-store.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';
import { resolveReviewSiteProject } from '../isolation/host-guard.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { canViewUnconfirmedDrafts, confirmedLivePageFile, isMainEntryFile, resolveReviewActor } from '../review-access/review-actor.js';
import { legacyContentPath, verifiedLegacyContent } from '../../utils/legacy-content.js';
import { previewBootstrap, sendPrototypeHtml } from './prototype-runtime.js';
import { endpointRenderCss, endpointRuntimeJs, fillPageIdentity, frozenPageIdentity, withLibraryRuntime } from '../ui-library/render.js';
import { buildRenderedPageHtml, PAGE_ASSET_MIME } from './helpers.js';
import { readHead } from '../prototype-v2/heads.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { renderAtomicDocument } from '../prototype-v2/render.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { ifNoneMatchHits } from '../../utils/etag.js';

export function registerReviewContentRoutes(
  app: FastifyInstance,
  options: { assetsRootDir: string; requireAuth: boolean }
): void {
  const { assetsRootDir, requireAuth } = options;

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
      if (wantLive) {
        const v2Head = readHead(app.db, String(page.id));
        if (v2Head) {
          const idx = readPackageFile(app.db, v2Head.draft_package_id, 'index.html');
          if (idx) {
            return { pageId: page.id, previewHtml: new TextDecoder().decode(idx.bytes), previewSource: 'draft' };
          }
        }
        const liveDraft = app.db
          .prepare(
            `SELECT content FROM working_drafts
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND slot = 'current'`
          )
          .get(project.id, String(page.id)) as { content: string } | undefined;
        if (liveDraft) {
          return { pageId: page.id, previewHtml: String(liveDraft.content ?? ''), previewSource: 'draft' };
        }
      }
      const ms = app.db
        .prepare(
          `SELECT content FROM milestones
           WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
           ORDER BY version DESC LIMIT 1`
        )
        .get(project.id, String(page.id)) as { content: string } | undefined;
      if (ms) {
        return { pageId: page.id, previewHtml: String(ms.content ?? ''), previewSource: 'milestone' };
      }
      if (!canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) })) {
        return { pageId: page.id, previewHtml: '', previewSource: 'empty' };
      }
      const v2Fallback = readHead(app.db, String(page.id));
      if (v2Fallback) {
        const idx = readPackageFile(app.db, v2Fallback.draft_package_id, 'index.html');
        if (idx) {
          return { pageId: page.id, previewHtml: new TextDecoder().decode(idx.bytes), previewSource: 'draft' };
        }
      }
      const draft = app.db
        .prepare(
          `SELECT content FROM working_drafts
           WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND slot = 'current'`
        )
        .get(project.id, String(page.id)) as { content: string } | undefined;
      return {
        pageId: page.id,
        previewHtml: draft ? String(draft.content ?? '') : '',
        previewSource: draft ? 'draft' : 'empty'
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
            'SELECT id, code, title, entry_file, requirement_id, endpoint_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
          )
          .get(request.params.pageId, project.id) as
          | {
              id: string;
              code: string;
              title: string;
              entry_file?: string;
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

    // v2.7.14: customers / guests only see confirmed content. Without a snapshot that is the
    // latest page milestone; page files on disk and working drafts are unconfirmed.
    const draftsAllowed = canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) });
    const bootstrap = previewBootstrap(app, request, project, String(page.id), String(page.requirement_id), wantDraft, snapshot?.id, !draftsAllowed);
    if (request.query.bootstrap === '1') return reply.header('Cache-Control','no-store').send(bootstrap);
    let rawHtml = '';
    const requestedEntry = (request.query?.entry ?? '').trim().replace(/^\/+/, '');
    const defaultEntry =
      String(page.entry_file ?? '')
        .trim()
        .replace(/^\/+/, '') || 'index.html';
    const effectiveEntry = requestedEntry || defaultEntry;

    const endpointKind = page.endpoint_id
      ? String(
          snapshot?.manifest.catalog?.endpoints?.find(e => String(e.id) === String(page.endpoint_id))
            ?.kind ??
            (
              app.db
                .prepare('SELECT kind FROM endpoints WHERE id = ?')
                .get(String(page.endpoint_id)) as { kind?: string } | undefined
            )?.kind ??
            ''
        ).trim()
      : '';
    const isMobileViewport =
      request.query.viewport === 'mobile' || /^(?:mobile|miniprogram|h5)$/i.test(endpointKind);
    const mobileMode: boolean | string = /^(?:mobile|miniprogram|h5)$/i.test(endpointKind)
      ? endpointKind
      : isMobileViewport;

    if (snapshot) {
      const pid = String(page.id);
      const snapPage = snapshot.manifest.pages.find(p => p.id === pid);
      let snapPkgId: string | null = snapPage?.packageId ?? null;
      if (!snapPkgId && snapPage?.confirmedVersion) {
        const msPkg = app.db
          .prepare(
            `SELECT package_id FROM milestones
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND version = ? AND package_id IS NOT NULL
             LIMIT 1`
          )
          .get(project.id, pid, snapPage.confirmedVersion) as { package_id?: string | null } | undefined;
        snapPkgId = msPkg?.package_id ?? null;
      }
      let html: string | undefined;
      if (effectiveEntry === defaultEntry)
        html = snapshotDocument(app.db, project.id, snapshot, 'pages', pid);
      else html = snapshotFile(app.db, snapshot.id, `assets/pages/${pid}/${effectiveEntry}`)?.toString();

      if (!snapPkgId && html !== undefined && readHead(app.db, pid)) {
        // Older releases of v2 pages recorded no package. A package stands in for the frozen files only when
        // it is exactly what was frozen: the same index.html and every other file of it frozen with the same
        // bytes. A later draft sharing the HTML but not its assets is not the release; the frozen files render.
        const matchPkg = app.db
          .prepare(
            `SELECT f.package_id FROM page_package_files f
             JOIN page_packages p ON p.id = f.package_id
             WHERE p.project_id = ? AND p.page_id = ? AND f.path = 'index.html' AND f.blob_hash = ?
               AND NOT EXISTS (
                 SELECT 1 FROM page_package_files o WHERE o.package_id = p.id AND o.path <> 'index.html'
                   AND NOT EXISTS (
                     SELECT 1 FROM review_snapshot_files s
                     WHERE s.snapshot_id = ? AND s.path = 'assets/pages/' || p.page_id || '/' || o.path AND s.hash = o.blob_hash))
             ORDER BY p.created_at DESC LIMIT 1`
          )
          .get(project.id, pid, sha256(html), snapshot.id) as { package_id?: string | null } | undefined;
        snapPkgId = matchPkg?.package_id ?? null;
      }
      if (snapPkgId) {
        const renderedV2 = renderAtomicDocument(app.db, {
          projectId: project.id,
          pageId: pid,
          packageId: snapPkgId,
          viewKey: requestedEntry || undefined,
          mode: 'snapshot',
          pins: snapshot.manifest.sharedAssetPins,
          inlineSharedAssets: true,
        });
        return sendPrototypeHtml(reply, renderedV2.html, bootstrap);
      }

      if (html === undefined) return reply.code(404).send({ error: '此分屏不在该快照中' });
      const rendered = buildRenderedPageHtml(
        withLibraryRuntime(
          frozenPageIdentity(snapshot.manifest.catalog, page.endpoint_id ? String(page.endpoint_id) : null, html),
          snapshot.manifest.catalog?.runtimes?.[String(page.endpoint_id)] ?? ''
        ),
        String(page.title),
        effectiveEntry,
        snapshot.manifest.catalog?.themes[String(page.endpoint_id)],
        mobileMode,
        // Published snapshots predate v2 releases; their v1 buttons are marked so the stage still follows them.
        { publishedSnapshot: true }
      );
      return sendPrototypeHtml(reply, rendered, bootstrap);
    }

    // Dual-track v2 dispatch: pages with a `page_heads` row render via Atomic Prototype v2 pipeline
    const v2Head = readHead(app.db, String(page.id));
    if (v2Head) {
      let pkgId = v2Head.draft_package_id;
      if (!draftsAllowed) {
        const msPkg = app.db
          .prepare(
            `SELECT package_id FROM milestones
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND package_id IS NOT NULL
             ORDER BY version DESC LIMIT 1`
          )
          .get(project.id, String(page.id)) as { package_id?: string | null } | undefined;
        if (!msPkg?.package_id) {
          return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
        }
        pkgId = msPkg.package_id;
      }
      const renderedV2 = renderAtomicDocument(app.db, {
        projectId: project.id,
        pageId: String(page.id),
        packageId: pkgId,
        viewKey: requestedEntry || undefined,
        mode: draftsAllowed ? 'draft' : 'milestone',
        inlineSharedAssets: true,
      });
      return sendPrototypeHtml(reply, renderedV2.html, bootstrap);
    }

    // Workbench-only draft preview: read working_drafts FIRST before falling back to disk/milestones
    if (wantDraft && (!requestedEntry || requestedEntry === defaultEntry)) {
      const draft = app.db
        .prepare(
          `SELECT content FROM working_drafts
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND slot = 'current'`
        )
        .get(project.id, String(page.id)) as { content: string } | undefined;
      rawHtml = draft ? String(draft.content ?? '') : '';
    }

    if (!draftsAllowed) {
      const confirmed = app.db
        .prepare(
          `SELECT content FROM milestones
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
             ORDER BY version DESC LIMIT 1`
        )
        .get(project.id, String(page.id)) as { content: string } | undefined;
      // Any spelling of the main document (./index.html, INDEX.HTML, its index.html mirror) is the
      // main document: it comes from the milestone, never from disk.
      const isMain = !requestedEntry || isMainEntryFile(app.db, assetsRootDir, project.id, String(page.id), effectiveEntry);
      if (!confirmed && !isMain) {
        return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
      }
      if (!confirmed || isMain) {
        rawHtml = confirmed ? String(confirmed.content ?? '') : '';
        const endpointCss = page.endpoint_id
          ? endpointRenderCss(app.db, project.id, String(page.endpoint_id))
          : undefined;
        return sendPrototypeHtml(
          reply,
          buildRenderedPageHtml(withLibraryRuntime(fillPageIdentity(app.db, project.id, page.endpoint_id ? String(page.endpoint_id) : null, rawHtml), endpointRuntimeJs(app.db, page.endpoint_id ? String(page.endpoint_id) : null)), String(page.title), effectiveEntry, endpointCss, mobileMode),
          bootstrap
        );
      }
    }

    if (!rawHtml && effectiveEntry && !effectiveEntry.includes('..')) {
      rawHtml = readReviewAsset(app.db, assetsRootDir, String(project.slug), 'pages/' + page.id + '/' + effectiveEntry, String(page.id))?.toString('utf8') ?? '';
    }

    if (!rawHtml.trim() && requestedEntry && effectiveEntry !== defaultEntry) {
      return reply.code(404).header('Cache-Control','no-store').send({error:'分屏文件缺失或内容为空：'+effectiveEntry});
    }

    if (!rawHtml) {
      const ms = app.db
        .prepare(
          `SELECT content FROM milestones
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
             ORDER BY version DESC LIMIT 1`
        )
        .get(project.id, String(page.id)) as { content: string } | undefined;
      rawHtml = ms ? String(ms.content ?? '') : '';
    }
    if (!rawHtml && draftsAllowed) {
      const draft = app.db
        .prepare(
          `SELECT content FROM working_drafts
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND slot = 'current'`
        )
        .get(project.id, String(page.id)) as { content: string } | undefined;
      rawHtml = draft ? String(draft.content ?? '') : '';
    }

    const endpointThemeCss = page.endpoint_id
      ? endpointRenderCss(app.db, project.id, String(page.endpoint_id))
      : undefined;
    const html = buildRenderedPageHtml(
      withLibraryRuntime(fillPageIdentity(app.db, project.id, page.endpoint_id ? String(page.endpoint_id) : null, rawHtml), endpointRuntimeJs(app.db, page.endpoint_id ? String(page.endpoint_id) : null)),
      String(page.title),
      effectiveEntry,
      endpointThemeCss,
      mobileMode
    );
    return sendPrototypeHtml(reply, html, bootstrap);
  });

  // 6a-assets. Serve page-local auxiliary files (e.g. dynamic app.js, refund-dialogs.js, page.json)
  app.get<{ Params: { id: string; pageId: string; '*': string } }>(
    '/api/projects/:id/review-pages/:pageId/*',
    async (request, reply) => {
      const rel = (request.params['*'] ?? '').replace(/^\/+/, '');
      if (!rel || rel === 'content' || rel === 'render' || rel.includes('..')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      const snap = activeReviewSnapshot(app.db, project.id);
      const actorInfo = resolveReviewActor(app.db, request, project.id, snap?.manifest.catalog);
      const pin = /^__review\/([^/]+)\/(.+)$/.exec(rel);
      if (pin || (snap && (request.reviewSiteProjectId || !actorInfo.workbenchSession))) {
        if (!snap || (pin && snap.id !== pin[1]))
          return reply.code(409).send({ error: '评审快照已切换，请刷新' });
        const row = snapshotRows(snap, 'pages').find((p) => p.id === request.params.pageId);
        if (!row) return reply.code(404).send({ error: '快照未包含此页面' });
        if (
          actorInfo.allowedRequirementIds &&
          !actorInfo.allowedRequirementIds.has(String(row.requirement_id))
        )
          return reply.code(403).send({ error: '无权查看该页面' });
        const file = pin ? pin[2] : rel;
        let bytes = snapshotFile(app.db, snap.id, `assets/pages/${row.id}/${file}`);
        if (!bytes) {
          const canonical = legacyContentPath(file);
          if (canonical) bytes = verifiedLegacyContent(canonical,snapshotFile(app.db,snap.id,'assets/'+canonical));
        }
        if (!bytes) return reply.code(404).send({ error: '快照未包含此资源' });
        const mime =
          PAGE_ASSET_MIME[file.slice(file.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream';
        return reply
          .type(mime)
          .header('Cache-Control', 'no-store')
          .send(
            /javascript|css|html/.test(mime) ? pinAssetUrls(bytes.toString(), project.slug, snap.id) : bytes
          );
      }
      const pageRow = app.db.prepare('SELECT requirement_id FROM pages WHERE id=? AND project_id=? AND deleted_at IS NULL')
        .get(request.params.pageId, project.id) as {requirement_id: string}|undefined;
      if (!pageRow) return reply.code(404).send({error: '页面不存在'});
      if (actorInfo.allowedRequirementIds && !actorInfo.allowedRequirementIds.has(pageRow.requirement_id)) {
        return reply.code(403).send({error: '该页面资源超出当前账号的授权范围'});
      }
      const assetGuest = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], project.id);
      if (
        !canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession: assetGuest, reviewHost: Boolean(request.reviewSiteProjectId) }) &&
        !confirmedLivePageFile(app.db, assetsRootDir, project.id, String(request.params.pageId), rel)
      ) {
        return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
      }
      const slug = String(project.slug);
      let bytes = readReviewAsset(app.db, assetsRootDir, slug, 'pages/' + request.params.pageId + '/' + rel, request.params.pageId);
      if (!bytes) {
        const canonical = legacyContentPath(rel);
        const shared = canonical && readReviewAsset(app.db, assetsRootDir, slug, canonical, request.params.pageId);
        if (canonical && shared) bytes = verifiedLegacyContent(canonical, shared);
      }
      if (!bytes) return reply.code(404).header('Cache-Control','no-store').send({error:'页面资源不存在'});
      const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase();
      const etag = `W/"${sha256(bytes).slice(0, 16)}"`;
      if (ifNoneMatchHits(request.headers['if-none-match'], etag)) {
        return reply
          .code(304)
          .header('ETag', etag)
          .header('Cache-Control', 'private, no-cache')
          .send();
      }
      return reply
        .header('Content-Type', PAGE_ASSET_MIME[ext] ?? 'application/octet-stream')
        .header('ETag', etag)
        .header('Cache-Control', 'private, no-cache')
        .send(bytes);
    }
  );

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
