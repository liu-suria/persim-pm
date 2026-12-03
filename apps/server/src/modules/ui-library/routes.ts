import type {
  UiLibraryDetailResponse,
  UiLibraryEndpointSummary,
  UiLibraryImportMode,
  UiLibraryItemKind,
  UiLibraryListResponse
} from '@persim/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { workbenchActor } from '../../utils/actor.js';
import { compileDesignSystemCss } from '../templates/design-system.js';
import { loadSingleEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { UI_LIBRARY_LIMITS } from './document.js';
import { convertLibraryPackage } from './package.js';
import {
  backupEndpointLibrary,
  buildDraftDocument,
  compileLibraryCss,
  countOpenGaps,
  createLibraryFromStarter,
  deleteItem,
  exportLibraryDocument,
  getLibrary,
  importLibraryDocument,
  listGaps,
  listItems,
  publicationDraftToken,
  listVersions,
  loadEndpoint,
  publishLibrary,
  restoreVersionToDraft,
  saveItem,
  syncStarterKitToLibrary,
  pageUiLibraryStatus,
  setGapStatus,
  updateLibraryMeta,
  type EndpointRow
} from './service.js';
import { UiLibraryError } from '../templates/template-validation.js';

type EpParams = { id: string; epId: string };

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof UiLibraryError) {
    return reply.code(err.statusCode).send({ error: err.message, issues: err.issues });
  }
  throw err;
}

export async function registerUiLibraryRoutes(app: FastifyInstance): Promise<void> {
  const resolveProject = (idOrSlug: string) =>
    resolveActiveProject(app.db, idOrSlug);

  const resolveEndpoint = (params: EpParams, reply: FastifyReply): EndpointRow | null => {
    const project = resolveProject(params.id);
    if (!project) {
      void reply.code(404).send({ error: PROJECT_NOT_FOUND });
      return null;
    }
    const ep = loadEndpoint(app.db, project.id, params.epId);
    if (!ep) {
      void reply.code(404).send({ error: '产品端不存在' });
      return null;
    }
    return ep;
  };

  const detail = (ep: EndpointRow): UiLibraryDetailResponse => {
    const library = getLibrary(app.db, ep.id);
    const kit = loadSingleEndpointStyleKit(app.db, ep.project_id, ep.id);
    const themeCss = kit ? compileDesignSystemCss(kit.styleKit.tokens, kit.styleKit.customCss) : '';
    const draftDoc = library ? buildDraftDocument(app.db, ep, library) : null;
    // One read of the items feeds both what is shown and the fingerprint sent back on publish.
    const items = library ? listItems(app.db, library.id) : [];
    const meta = app.db
      .prepare('SELECT e.logo_url AS logo, p.name AS project FROM endpoints e JOIN projects p ON p.id = e.project_id WHERE e.id = ?')
      .get(ep.id) as { logo: string | null; project: string };
    return {
      endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind, brandColor: ep.brand_color, logoUrl: meta.logo },
      projectName: meta.project,
      library,
      items,
      versions: library ? listVersions(app.db, library.id) : [],
      gaps: listGaps(app.db, ep.id),
      previewCss: draftDoc ? `${themeCss}\n${compileLibraryCss(draftDoc)}` : themeCss,
      previewJs: draftDoc?.baseJs ?? '',
      draftToken: library ? publicationDraftToken(app.db, ep, library, items) : null
    };
  };

  app.get<{ Params: { id: string } }>('/api/projects/:id/ui-libraries', async (request, reply) => {
    const project = resolveProject(request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const endpoints = app.db
      .prepare(
        `SELECT id, project_id, code, name, kind, brand_color FROM endpoints
         WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`
      )
      .all(project.id) as unknown as EndpointRow[];
    const out: UiLibraryEndpointSummary[] = endpoints.map(ep => {
      const library = getLibrary(app.db, ep.id);
      const counts = library
        ? (app.db
            .prepare(
              `SELECT SUM(kind = 'component') AS c, SUM(kind = 'scene') AS s FROM ui_library_items WHERE library_id = ?`
            )
            .get(library.id) as { c: number | null; s: number | null })
        : { c: 0, s: 0 };
      return {
        endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind, brandColor: ep.brand_color },
        library,
        componentCount: counts.c ?? 0,
        sceneCount: counts.s ?? 0,
        openGapCount: countOpenGaps(app.db, ep.id)
      };
    });
    return { endpoints: out } satisfies UiLibraryListResponse;
  });

  app.get<{ Params: EpParams }>('/api/projects/:id/endpoints/:epId/ui-library', async (request, reply) => {
    const ep = resolveEndpoint(request.params, reply);
    if (!ep) return reply;
    return detail(ep);
  });

  app.post<{ Params: EpParams; Body: { templateId?: string | null; name?: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      try {
        const { warnings } = createLibraryFromStarter(app.db, ep, {
          templateId: request.body?.templateId ?? null,
          name: request.body?.name,
          actor: workbenchActor(request)
        });
        return reply.code(201).send({ ...detail(ep), warnings });
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.patch<{ Params: EpParams; Body: { name?: string; baseCss?: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const library = getLibrary(app.db, ep.id);
      if (!library) return reply.code(404).send({ error: '该端还没有界面库' });
      try {
        updateLibraryMeta(app.db, library, request.body ?? {});
      } catch (err) {
        return sendError(reply, err);
      }
      return detail(ep);
    }
  );

  app.post<{ Params: EpParams; Body: { kind?: UiLibraryItemKind; item?: unknown; previousCode?: string; fromGapId?: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library/items',
    { bodyLimit: UI_LIBRARY_LIMITS.htmlBytes * 8 },
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const library = getLibrary(app.db, ep.id);
      if (!library) return reply.code(404).send({ error: '该端还没有界面库' });
      const kind = request.body?.kind === 'scene' ? 'scene' : request.body?.kind === 'component' ? 'component' : null;
      if (!kind) return reply.code(400).send({ error: 'kind 须为 component 或 scene' });
      try {
        const { item, warnings } = saveItem(
          app.db,
          library,
          kind,
          request.body?.item,
          typeof request.body?.previousCode === 'string' ? request.body.previousCode : undefined,
          typeof request.body?.fromGapId === 'string' ? request.body.fromGapId : undefined
        );
        return { item, warnings, library: getLibrary(app.db, ep.id) };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.delete<{ Params: EpParams & { code: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library/items/:code',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const library = getLibrary(app.db, ep.id);
      if (!library) return reply.code(404).send({ error: '该端还没有界面库' });
      if (!deleteItem(app.db, library, request.params.code)) return reply.code(404).send({ error: '条目不存在' });
      return { ok: true, library: getLibrary(app.db, ep.id) };
    }
  );

  app.post<{ Params: EpParams }>(
    '/api/projects/:id/endpoints/:epId/ui-library/sync-starter',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      try {
        const result = syncStarterKitToLibrary(app.db, ep, workbenchActor(request));
        return { ...result, detail: detail(ep) };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<{ Params: EpParams; Body: { note?: string; expectedDraftToken?: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library/publish',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const library = getLibrary(app.db, ep.id);
      if (!library) return reply.code(404).send({ error: '该端还没有界面库' });
      // Same rule as MCP: publish only the draft the person reviewed. (The check and the publish run
      // on one synchronous request with node:sqlite, so nothing can interleave between them.)
      const expected = request.body?.expectedDraftToken;
      if (typeof expected !== 'string' || !expected) {
        return reply.code(400).send({ error: '缺少草稿指纹，请刷新页面后再发布' });
      }
      try {
        const result = publishLibrary(app.db, ep, library, {
          note: request.body?.note,
          actor: workbenchActor(request),
          expectedDraftToken: expected
        });
        return { ...result, detail: detail(ep) };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.post<{ Params: EpParams & { version: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library/versions/:version/restore',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const library = getLibrary(app.db, ep.id);
      if (!library) return reply.code(404).send({ error: '该端还没有界面库' });
      const version = Number(request.params.version);
      if (!Number.isInteger(version) || version < 1) return reply.code(400).send({ error: '版本号不对' });
      try {
        restoreVersionToDraft(app.db, ep, library, version, workbenchActor(request));
      } catch (err) {
        return sendError(reply, err);
      }
      return detail(ep);
    }
  );

  app.post<{
    Params: EpParams;
    Body: { document?: unknown; mode?: UiLibraryImportMode; dryRun?: boolean; applyTokens?: boolean; draftToken?: string };
  }>(
    '/api/projects/:id/endpoints/:epId/ui-library/import',
    { bodyLimit: UI_LIBRARY_LIMITS.docBytes + 64 * 1024 },
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const body = request.body ?? {};
      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') return reply.code(400).send({ error: 'dryRun 须为 true 或 false' });
      if (body.applyTokens !== undefined && typeof body.applyTokens !== 'boolean') return reply.code(400).send({ error: 'applyTokens 须为 true 或 false' });
      if (body.mode !== undefined && body.mode !== 'merge' && body.mode !== 'replace') return reply.code(400).send({ error: 'mode 须为 merge 或 replace' });
      const report = importLibraryDocument(app.db, ep, body.document, {
        mode: body.mode,
        dryRun: body.dryRun === true,
        applyTokens: body.applyTokens,
        expectedDraftToken: typeof body.draftToken === 'string' ? body.draftToken : undefined,
        actor: workbenchActor(request)
      });
      if (!report.ok) return reply.code(400).send({ error: `导入文件有 ${report.errors.length} 处问题`, report });
      return { report, detail: body.dryRun === true ? null : detail(ep) };
    }
  );

  app.post<{
    Params: EpParams;
    Body: { manifest?: unknown; files?: Record<string, string>; packageEndpoint?: string; mode?: UiLibraryImportMode; dryRun?: boolean; applyTokens?: boolean; draftToken?: string };
  }>(
    '/api/projects/:id/endpoints/:epId/ui-library/import-package',
    { bodyLimit: 8 * 1024 * 1024 },
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const body = request.body ?? {};
      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') return reply.code(400).send({ error: 'dryRun 须为 true 或 false' });
      if (body.applyTokens !== undefined && typeof body.applyTokens !== 'boolean') return reply.code(400).send({ error: 'applyTokens 须为 true 或 false' });
      if (body.mode !== undefined && body.mode !== 'merge' && body.mode !== 'replace') return reply.code(400).send({ error: 'mode 须为 merge 或 replace' });
      if (!body.files || typeof body.files !== 'object' || Array.isArray(body.files)) return reply.code(400).send({ error: '缺少库包文件' });
      const converted = convertLibraryPackage({
        manifest: body.manifest,
        files: body.files,
        packageEndpoint: String(body.packageEndpoint ?? '')
      });
      if (!converted.doc) return reply.code(400).send({ error: converted.errors[0]?.message ?? '库包格式不对', report: { errors: converted.errors } });
      const report = importLibraryDocument(app.db, ep, converted.doc, {
        mode: body.mode,
        dryRun: body.dryRun === true,
        applyTokens: body.applyTokens,
        expectedDraftToken: typeof body.draftToken === 'string' ? body.draftToken : undefined,
        actor: workbenchActor(request),
        extraErrors: converted.errors,
        extraWarnings: converted.warnings,
        missingControls: converted.missingControls
      });
      if (!report.ok) return reply.code(400).send({ error: `库包有 ${report.errors.length} 处问题`, report });
      return { report, detail: body.dryRun === true ? null : detail(ep), missingControls: converted.missingControls.length };
    }
  );

  app.get<{ Params: EpParams; Querystring: { version?: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library/export',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const raw = String(request.query?.version ?? 'latest');
      if (raw === 'all') {
        reply.header('Content-Disposition', `attachment; filename="ui-library-${ep.code}-backup.json"`);
        return backupEndpointLibrary(app.db, ep);
      }
      const version = raw === 'draft' || raw === 'latest' ? raw : Number(raw);
      if (typeof version === 'number' && (!Number.isInteger(version) || version < 1)) {
        return reply.code(400).send({ error: '版本号不对' });
      }
      try {
        const doc = exportLibraryDocument(app.db, ep, version);
        const label = doc.version ? `v${doc.version}` : 'draft';
        reply.header('Content-Disposition', `attachment; filename="ui-library-${ep.code}-${label}.json"`);
        return doc;
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.patch<{ Params: EpParams & { gapId: string }; Body: { status?: string } }>(
    '/api/projects/:id/endpoints/:epId/ui-library/gaps/:gapId',
    async (request, reply) => {
      const ep = resolveEndpoint(request.params, reply);
      if (!ep) return reply;
      const status = request.body?.status;
      if (status !== 'open' && status !== 'dismissed') return reply.code(400).send({ error: 'status 须为 open 或 dismissed' });
      try {
        return { gap: setGapStatus(app.db, ep.id, request.params.gapId, status) };
      } catch (err) {
        return sendError(reply, err);
      }
    }
  );

  app.get<{ Params: { id: string; pageId: string } }>('/api/projects/:id/pages/:pageId/ui-library-status', async (request, reply) => {
    const project = resolveProject(request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const status = pageUiLibraryStatus(app.db, project.id, request.params.pageId);
    if (!status) return reply.code(404).send({ error: '页面不存在' });
    return status;
  });
}
