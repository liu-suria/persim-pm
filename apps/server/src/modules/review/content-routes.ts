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
import { canViewUnconfirmedDrafts, confirmedLivePageFile, isFrozenMainEntryFile, isMainEntryFile, resolveReviewActor } from '../review-access/review-actor.js';
import { legacyContentPath, verifiedLegacyContent } from '../../utils/legacy-content.js';
import { previewBootstrap, sendPrototypeHtml } from './prototype-runtime.js';
import { endpointRenderCss, endpointRuntimeJs, fillPageIdentity, frozenPageIdentity, withLibraryRuntime } from '../ui-library/render.js';
import { buildRenderedPageHtml, PAGE_ASSET_MIME } from './helpers.js';
import { readHead } from '../prototype-v2/heads.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { renderAtomicDocument } from '../prototype-v2/render.js';
import { resolveFrozenPackage } from '../prototype-v2/frozen-identity.js';
import { resolveSnapshotPackage } from './snapshot-package.js';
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
      // The package is resolved first (resolveSnapshotPackage: only the package the item's confirmed version
      // froze, never another package of the page); a requested view is then a view of that package, since a
      // view key is not a frozen file. Only without a package do the frozen files render.
      let mainHtml: string | undefined;
      try {
        mainHtml = snapshotDocument(app.db, project.id, snapshot, 'pages', pid);
      } catch (error) {
        if (effectiveEntry === defaultEntry) throw error;
      }
      const snapPkgId =
        snapPage && mainHtml !== undefined
          ? resolveSnapshotPackage(app.db, { projectId: project.id, snapshotId: snapshot.id, page: snapPage, mainHtml }).packageId
          : null;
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

      const html =
        effectiveEntry === defaultEntry
          ? mainHtml
          : snapshotFile(app.db, snapshot.id, `assets/pages/${pid}/${effectiveEntry}`)?.toString();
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
      let pkgId: string | null = v2Head.draft_package_id;
      if (!draftsAllowed) {
        // Finalized-only viewers see the latest version's frozen package (resolveFrozenPackage: its recorded
        // package, or the index-only package a version finalized before packages were recorded matches).
        const latest = app.db
          .prepare(
            `SELECT package_id, content_hash, content, confirmed_at FROM milestones
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
             ORDER BY version DESC LIMIT 1`
          )
          .get(project.id, String(page.id)) as
          | { package_id: string | null; content_hash: string | null; content: string | null; confirmed_at: string | null }
          | undefined;
        if (!latest) {
          return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
        }
        pkgId = resolveFrozenPackage(
          app.db,
          {
            package_id: latest.package_id,
            content_hash: latest.content_hash || sha256(String(latest.content ?? '')),
            confirmed_at: latest.confirmed_at,
          },
          String(page.id)
        );
      }
      // Without a frozen package the version froze legacy files only; they render below.
      if (pkgId) {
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
          `SELECT id, content FROM milestones
             WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
             ORDER BY version DESC LIMIT 1`
        )
        .get(project.id, String(page.id)) as { id: string; content: string } | undefined;
      // Any spelling of the main document (./index.html, INDEX.HTML, its index.html mirror) is the
      // main document: it comes from the milestone, never from disk. Which file that is was decided when the
      // version was finalized (its frozen entry and manifest), not by the page's current entry or disk.
      const isMain =
        !requestedEntry ||
        (confirmed
          ? isFrozenMainEntryFile(app.db, confirmed.id, String(page.id), effectiveEntry)
          : isMainEntryFile(app.db, assetsRootDir, project.id, String(page.id), effectiveEntry));
      if (!confirmed && !isMain) {
        return reply.code(404).header('Cache-Control', 'no-store').send({ error: '页面尚未定稿' });
      }
      if (confirmed && !isMain) {
        // Another screen is the bytes that version froze (milestone_asset_files), never the disk: the disk
        // may have changed or lost it since. A screen the version did not freeze is not part of it.
        rawHtml = frozenScreen(app.db, confirmed.id, String(page.id), effectiveEntry) ?? '';
        if (!rawHtml.trim()) {
          return reply.code(404).header('Cache-Control', 'no-store').send({ error: '该分屏不在已定稿版本中：' + effectiveEntry });
        }
      } else {
        rawHtml = confirmed ? String(confirmed.content ?? '') : '';
      }
      const endpointCss = page.endpoint_id
        ? endpointRenderCss(app.db, project.id, String(page.endpoint_id))
        : undefined;
      return sendPrototypeHtml(
        reply,
        buildRenderedPageHtml(withLibraryRuntime(fillPageIdentity(app.db, project.id, page.endpoint_id ? String(page.endpoint_id) : null, rawHtml), endpointRuntimeJs(app.db, page.endpoint_id ? String(page.endpoint_id) : null)), String(page.title), effectiveEntry, endpointCss, mobileMode),
        bootstrap
      );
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

/** A screen file of a page exactly as a finalized version froze it (milestone_asset_files), or undefined. */
function frozenScreen(db: FastifyInstance['db'], milestoneId: string, pageId: string, file: string): string | undefined {
  const path = 'pages/' + pageId + '/' + file.replace(/^(?:\.\/)+/, '');
  const row = db
    .prepare(
      `SELECT b.bytes FROM milestone_asset_files f JOIN milestone_asset_blobs b ON b.hash = f.hash
       WHERE f.milestone_id = ? AND f.path = ?`
    )
    .get(milestoneId, path) as { bytes: Uint8Array } | undefined;
  return row ? Buffer.from(row.bytes).toString('utf8') : undefined;
}
