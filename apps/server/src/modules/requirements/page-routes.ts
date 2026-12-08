import { loadPageEntries } from '../../utils/page-entries.js';
import { runTransaction } from '../../db/connection.js';
import { listPageSpecRevisions, restorePageSpecRevision, searchProjectPages } from '../../db/page-storage-index.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { createPage, updatePage, type PagePatchTarget } from './page-commands.js';
import { commandReply } from './command-reply.js';
import { commandTransaction } from '../../utils/command.js';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import type { PageItem, ProjectPagesResponse, PageCloneResponse, PageResponse, PagesListResponse } from '@persim/shared';
import { dirname, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { isValidPageChangeRole } from '../project-config/dictionaries.js';
import type { PageChangeRole } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nextSequentialCode, nowIso } from '../../utils/ids.js';
import { saveWorkingDraft } from '../drafts/service.js';
import { cloneAtomicPage } from '../prototype-v2/clone-page.js';
import { normalizeCanonicalKey, syncAutoPageLinksForPage } from '../page-graph/link-scan.js';
import { getDefaultProjectStatus } from '../project-config/status-config.js';
import {
  allocateNextVersionNum,
  formatVersionedCode,
  parseBaseCodeAndVersion
} from '../../utils/page-code.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { PAGE_SELECT, mapPageRow, type PageRow } from './requirement-model.js';
import { workbenchActor } from '../../utils/actor.js';

/** Page (prototype) CRUD under a requirement: list, create, clone, patch, delete. */
export function registerPageRoutes(
  app: FastifyInstance,
  ctx: {
    assetsRootDir: string;
    loadPageEntriesForProject: (projectId: string) => (pageId: string) => Array<{ code: string; title: string; file: string }>;
  }
): void {
  const { assetsRootDir, loadPageEntriesForProject } = ctx;

  app.get<{ Params: { id: string } }>('/api/projects/:id/pages', async (request, reply) => {
    const id = request.params.id;
    if (request.workbenchProjectScope && !request.workbenchProjectScope.has(id)) {
      return reply.code(403).send({ error: '当前账号无权访问该项目' });
    }
    const project = app.db.prepare('SELECT slug FROM projects WHERE id=? AND deleted_at IS NULL').get(id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const { allowedRequirementIds } = resolveReviewActor(app.db, request, id);
    const scope = allowedRequirementIds ? 'AND r.id IN (SELECT value FROM json_each(?))' : '';
    const params = allowedRequirementIds ? [id, JSON.stringify([...allowedRequirementIds])] : [id];
    const rows = app.db.prepare(`SELECT pg.id, pg.project_id, pg.requirement_id, pg.endpoint_id, pg.code, pg.title,
      pg.entry_file, pg.confirmed_version, pg.confirmed_at, pg.updated_at,
      EXISTS(SELECT 1 FROM working_drafts d WHERE d.entity_type='page_html' AND d.entity_id=pg.id AND d.slot='current') AS has_current_draft,
      EXISTS(SELECT 1 FROM working_drafts d WHERE d.entity_type='page_html' AND d.entity_id=pg.id AND d.slot='previous') AS has_previous_draft
      FROM pages pg JOIN requirements r ON r.id=pg.requirement_id AND r.project_id=pg.project_id
      WHERE pg.project_id=? AND pg.deleted_at IS NULL AND r.deleted_at IS NULL ${scope}
      ORDER BY r.code, pg.sort_order, pg.created_at, pg.id`).all(...params);
    const pages: PageItem[] = rows.map(pg => ({
      id: String(pg.id), projectId: id, requirementId: String(pg.requirement_id),
      endpointId: pg.endpoint_id === null ? null : String(pg.endpoint_id), code: String(pg.code), title: String(pg.title),
      entryFile: String(pg.entry_file), entries: loadPageEntries(assetsRootDir, String(project.slug), String(pg.id))
        .filter(e => e && typeof e.file === 'string')
        .map(e => ({ file: e.file, code: typeof e.code === 'string' ? e.code : '', title: typeof e.title === 'string' ? e.title : '' })),
      confirmedVersion: Number(pg.confirmed_version), confirmedAt: pg.confirmed_at === null ? null : String(pg.confirmed_at),
      hasCurrentDraft: Boolean(pg.has_current_draft), hasPreviousDraft: Boolean(pg.has_previous_draft), updatedAt: String(pg.updated_at)
    }));
    return { pages } satisfies ProjectPagesResponse;
  });

  app.get<{
    Params: { id: string; reqId: string };
  }>('/api/projects/:id/requirements/:reqId/pages', async (request, reply) => {
    const req = app.db
      .prepare('SELECT id, project_id FROM requirements WHERE project_id = ? AND id = ? AND deleted_at IS NULL')
      .get(request.params.id, request.params.reqId) as { id: string; project_id: string } | undefined;
    if (!req) {
      return reply.code(404).send({ error: '需求不存在' });
    }
    const rows = app.db
      .prepare(`${PAGE_SELECT} WHERE pg.requirement_id = ? ORDER BY pg.sort_order ASC, pg.created_at ASC`)
      .all(req.id) as unknown as PageRow[];
    const entries = loadPageEntriesForProject(req.project_id);
    return {
      pages: rows.map(pg => mapPageRow(pg, entries(pg.id)))
    } satisfies PagesListResponse;
  });

  app.post<{
    Params: { id: string; reqId: string };
    Body: {
      title?: string;
      code?: string;
      endpointId?: string | null;
      entryFile?: string;
      menuPath?: string;
      canonicalKey?: string;
      sourcePageId?: string | null;
      initialHtml?: string;
      updatedBy?: string;
    };
  }>('/api/projects/:id/requirements/:reqId/pages', async (request, reply) => {
    const req = app.db
      .prepare('SELECT id, project_id, endpoint_id FROM requirements WHERE project_id = ? AND id = ? AND deleted_at IS NULL')
      .get(request.params.id, request.params.reqId) as
      | { id: string; project_id: string; endpoint_id: string | null }
      | undefined;
    if (!req) {
      return reply.code(404).send({ error: '需求不存在' });
    }

    const body = request.body ?? {};
    return commandReply(reply, () => {
      const id = createPage(app.db, req, body, { source: 'rest-project', actor: workbenchActor(request, body.updatedBy) });
      const row = app.db.prepare(`${PAGE_SELECT} WHERE pg.id = ?`).get(id) as unknown as PageRow;
      return reply.code(201).send(mapPageRow(row) satisfies PageResponse);
    });
  });

  app.get<{
    Params: { reqId: string };
  }>('/api/requirements/:reqId/pages', async (request, reply) => {
    const req = app.db
      .prepare('SELECT id, project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.reqId) as { id: string; project_id: string } | undefined;
    if (!req) {
      return reply.code(404).send({ error: '需求不存在' });
    }
    const rows = app.db
      .prepare(`${PAGE_SELECT} WHERE pg.requirement_id = ? ORDER BY pg.sort_order ASC, pg.created_at ASC`)
      .all(req.id) as unknown as PageRow[];
    const entries = loadPageEntriesForProject(req.project_id);
    return {
      pages: rows.map(pg => mapPageRow(pg, entries(pg.id)))
    } satisfies PagesListResponse;
  });

  app.post<{
    Params: { reqId: string };
    Body: {
      title?: string;
      code?: string;
      endpointId?: string | null;
      entryFile?: string;
      menuPath?: string;
      canonicalKey?: string;
      sourcePageId?: string | null;
      isReusable?: boolean;
      changeRole?: PageChangeRole;
      changeNote?: string;
      specMd?: string;
      legacyCode?: string;
      initialHtml?: string;
      updatedBy?: string;
    };
  }>('/api/requirements/:reqId/pages', async (request, reply) => {
    const req = app.db
      .prepare('SELECT id, project_id, endpoint_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.reqId) as
      | { id: string; project_id: string; endpoint_id: string | null }
      | undefined;
    if (!req) {
      return reply.code(404).send({ error: '需求不存在' });
    }
    const body = request.body ?? {};
    return commandReply(reply, () => {
      const id = createPage(app.db, req, body, { source: 'rest-flat', actor: workbenchActor(request, body.updatedBy) });
      const row = app.db.prepare(`${PAGE_SELECT} WHERE pg.id = ?`).get(id) as unknown as PageRow;
      return reply.code(201).send(mapPageRow(row) satisfies PageResponse);
    });
  });

  app.post<{
    Params: { reqId: string };
    Body: {
      sourcePageId?: string;
      title?: string;
      code?: string;
      menuPath?: string;
      endpointId?: string | null;
      changeRole?: PageChangeRole;
      changeNote?: string;
    };
  }>('/api/requirements/:reqId/pages/clone', async (request, reply) => {
    let copiedDir: string | undefined;
    try {
      return runTransaction(app.db, () => {
        const req = app.db
          .prepare('SELECT id, project_id, endpoint_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
          .get(request.params.reqId) as
          | { id: string; project_id: string; endpoint_id: string | null }
          | undefined;
        if (!req) {
          return reply.code(404).send({ error: '需求不存在' });
        }

        const body = request.body ?? {};
        const sourcePageId = String(body.sourcePageId ?? '').trim();
        if (!sourcePageId) {
          return reply.code(400).send({ error: '请提供 sourcePageId' });
        }

        const sourcePage = app.db
          .prepare(
            `SELECT id, project_id, requirement_id, endpoint_id, code, base_code, version_num, legacy_code,
                    spec_md, title, entry_file, sort_order, is_reusable, menu_path, canonical_key
             FROM pages
             WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
          )
          .get(sourcePageId, req.project_id) as
          | {
              id: string;
              project_id: string;
              requirement_id: string;
              endpoint_id: string | null;
              code: string;
              base_code?: string;
              version_num?: number;
              legacy_code?: string;
              spec_md?: string;
              title: string;
              entry_file: string;
              sort_order: number;
              is_reusable: number;
              menu_path: string;
              canonical_key: string;
            }
          | undefined;
        if (!sourcePage) {
          return reply.code(404).send({ error: '该项目中不存在源页面' });
        }

        let canonicalKey = String(sourcePage.canonical_key ?? '').trim();
        if (!canonicalKey) {
          canonicalKey = normalizeCanonicalKey(
            sourcePage.base_code || sourcePage.code,
            sourcePage.title,
            sourcePage.endpoint_id
          );
        }

        const title = (typeof body.title === 'string' && body.title.trim()) || sourcePage.title;
        const resolvedEndpointId =
          body.endpointId !== undefined ? body.endpointId : sourcePage.endpoint_id;
        const menuPath =
          typeof body.menuPath === 'string'
            ? body.menuPath.trim()
            : String(sourcePage.menu_path ?? '');

        const sourceParsed = parseBaseCodeAndVersion(sourcePage.code);
        let baseCode = (sourcePage.base_code ?? '').trim().toUpperCase() || (sourceParsed.versionNum !== null ? sourceParsed.baseCode : '');
        let versionNum = 1;
        let code = '';
        if (typeof body.code === 'string' && body.code.trim()) {
          const requestedCode = body.code.trim();
          const dup = app.db
            .prepare('SELECT id FROM pages WHERE project_id = ? AND requirement_id = ? AND code = ?')
            .get(req.project_id, req.id, requestedCode) as { id: string } | undefined;
          if (dup) {
            return reply
              .code(409)
              .send({ error: `该需求中已有页面编码 "${requestedCode}"` });
          }
          code = requestedCode;
          const reqParsed = parseBaseCodeAndVersion(code);
          if (reqParsed.versionNum !== null) {
            baseCode = reqParsed.baseCode;
            versionNum = reqParsed.versionNum;
          }
        } else if (baseCode) {
          versionNum = allocateNextVersionNum(app.db, req.project_id, resolvedEndpointId, baseCode);
          code = formatVersionedCode(baseCode, versionNum);
        } else {
          const sameCodeInTarget = app.db
            .prepare('SELECT id FROM pages WHERE project_id = ? AND requirement_id = ? AND code = ?')
            .get(req.project_id, req.id, sourcePage.code) as { id: string } | undefined;
          code = sameCodeInTarget
            ? nextSequentialCode(app.db, 'pages', req.project_id, 'PG')
            : sourcePage.code;
        }

        const changeRole: PageChangeRole =
          typeof body.changeRole === 'string' && body.changeRole.trim()
            ? (body.changeRole.trim().slice(0, 32) as PageChangeRole)
            : 'modified';
        if (!isValidPageChangeRole(app.db, req.project_id, changeRole)) {
          return reply.code(400).send({ error: `无效的页面变更角色：${changeRole}` });
        }
        const changeNote = typeof body.changeNote === 'string' ? body.changeNote.trim() : '';
        const legacyCode = String(sourcePage.legacy_code ?? '');

        if (!String(sourcePage.canonical_key ?? '').trim()) {
          app.db
            .prepare('UPDATE pages SET canonical_key = ? WHERE id = ?')
            .run(canonicalKey, sourcePage.id);
        }
        const newPageId = createId('pg');
        const ts = nowIso();
        const entryFile = sourcePage.entry_file || `${code.toLowerCase()}.html`;

        app.db
          .prepare(
            `INSERT INTO pages (
               id, project_id, requirement_id, endpoint_id, code, base_code, version_num, legacy_code,
               change_role, change_note, spec_md, title, entry_file,
               sort_order, is_reusable, menu_path, canonical_key, source_page_id, review_status,
               confirmed_version, confirmed_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
          )
          .run(
            newPageId,
            req.project_id,
            req.id,
            resolvedEndpointId,
            code,
            baseCode,
            versionNum,
            legacyCode,
            changeRole,
            changeNote,
            String(sourcePage.spec_md ?? ''),
            title,
            entryFile,
            Number(sourcePage.sort_order ?? 0),
            Number(sourcePage.is_reusable ?? 0),
            menuPath,
            canonicalKey,
            sourcePage.id,
            getDefaultProjectStatus(app.db, req.project_id, 'page'),
            ts,
            ts
          );

        // A v2 source is copied from its current package (index.html + assets) into the new page's own head;
        // its leftover legacy draft and folder are stale and are not carried over.
        const atomic = cloneAtomicPage(app.db, {
          projectId: req.project_id,
          sourcePageId: sourcePage.id,
          newPageId,
          actor: workbenchActor(request)
        });

        // Copy working_drafts (page_html current slot)
        const sourceDraft = atomic
          ? undefined
          : (app.db
              .prepare(
                `SELECT content, note FROM working_drafts
                 WHERE entity_type = 'page_html' AND entity_id = ? AND slot = 'current'`
              )
              .get(sourcePage.id) as { content: string; note: string } | undefined);

        if (sourceDraft?.content) {
          saveWorkingDraft(app.db, {
            projectId: req.project_id,
            entityType: 'page_html',
            entityId: newPageId,
            content: sourceDraft.content,
            note: `基于 ${sourcePage.code} 创建的改版页`,
            updatedBy: workbenchActor(request)
          });
        }

        // Copy disk asset directory assets/<slug>/pages/<sourcePageId>/ -> assets/<slug>/pages/<newPageId>/
        const proj = app.db
          .prepare('SELECT slug FROM projects WHERE id = ?')
          .get(req.project_id) as { slug?: string } | undefined;
        const slug = String(proj?.slug || req.project_id).replace(/[^a-zA-Z0-9_-]/g, '');
        const srcDir = resolve(
          assetsRootDir,
          slug,
          'pages',
          sourcePage.id.replace(/[^a-zA-Z0-9_-]/g, '')
        );
        const dstDir = resolve(
          assetsRootDir,
          slug,
          'pages',
          newPageId.replace(/[^a-zA-Z0-9_-]/g, '')
        );
        if (!atomic && existsSync(srcDir)) {
          mkdirSync(dirname(dstDir), { recursive: true });
          mkdirSync(dstDir);
          copiedDir = dstDir;
          cpSync(srcDir, dstDir, { recursive: true });
        }

        if (sourceDraft?.content) syncAutoPageLinksForPage(app.db, req.project_id, newPageId, sourceDraft.content);

        app.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, req.project_id);
        logAudit(app.db, {
          projectId: req.project_id,
          actor: workbenchActor(request),
          action: 'page.cloned',
          entityType: 'page',
          entityId: newPageId,
          payload: {
            sourcePageId: sourcePage.id,
            targetRequirementId: req.id,
            canonicalKey,
            code
          }
        });

        const row = app.db
          .prepare(`${PAGE_SELECT} WHERE pg.id = ?`)
          .get(newPageId) as unknown as PageRow;
        reply.code(201);
        return {
          page: mapPageRow(row, loadPageEntriesForProject(row.project_id)(row.id)),
          clonedFrom: sourcePage.id
        } satisfies PageCloneResponse;
      });
    } catch (error) {
      if (copiedDir) rmSync(copiedDir, { recursive: true, force: true });
      throw error;
    }
  });

  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      code?: string;
      entryFile?: string;
      endpointId?: string | null;
      sortOrder?: number;
      isReusable?: boolean;
      menuPath?: string;
      canonicalKey?: string;
      sourcePageId?: string | null;
      changeRole?: PageChangeRole;
      changeNote?: string;
      specMd?: string;
      legacyCode?: string;
      baseCode?: string;
      reviewStatus?: string;
    };
  }>('/api/pages/:id', async (request, reply) => commandTransaction(app.db, reply, () => {
    const existing = app.db
      .prepare('SELECT id, project_id, requirement_id, endpoint_id, code, title, entry_file, review_status FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as unknown as PagePatchTarget | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '页面不存在' });
    }
    updatePage(app.db, existing, request.body ?? {}, { source: 'rest-flat', actor: workbenchActor(request) });
    const row = app.db.prepare(`${PAGE_SELECT} WHERE pg.id = ?`).get(existing.id) as unknown as PageRow;
    return mapPageRow(row) satisfies PageResponse;
  }));

  // v2.7.14: DELETE /api/pages/:id lives in ./trash.ts (soft delete into the project trash).

  app.get<{
    Params: { id: string; pageId: string };
    Querystring: { limit?: string };
  }>('/api/projects/:id/pages/:pageId/spec-revisions', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    if (request.workbenchProjectScope && !request.workbenchProjectScope.has(project.id)) {
      return reply.code(403).send({ error: '当前账号无权访问该项目' });
    }
    const page = app.db
      .prepare('SELECT id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(request.params.pageId, project.id);
    if (!page) return reply.code(404).send({ error: '页面不存在' });
    const limit = request.query.limit ? Number(request.query.limit) : 20;
    const revisions = listPageSpecRevisions(app.db, project.id, request.params.pageId, Number.isFinite(limit) ? limit : 20);
    return { pageId: request.params.pageId, revisions };
  });

  app.post<{
    Params: { id: string; pageId: string; revisionId: string };
  }>('/api/projects/:id/pages/:pageId/spec-revisions/:revisionId/restore', async (request, reply) =>
    runTransaction(app.db, () => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      if (request.workbenchProjectScope && !request.workbenchProjectScope.has(project.id)) {
        return reply.code(403).send({ error: '当前账号无权访问该项目' });
      }
      const actor = workbenchActor(request);
      const restored = restorePageSpecRevision(
        app.db,
        project.id,
        request.params.pageId,
        request.params.revisionId,
        actor
      );
      if (!restored) return reply.code(404).send({ error: '规范修订记录不存在' });
      logAudit(app.db, {
        projectId: project.id,
        actor,
        action: 'page.spec_restored',
        entityType: 'page',
        entityId: request.params.pageId,
        payload: { revisionId: request.params.revisionId },
      });
      return { ok: true, pageId: request.params.pageId, ...restored };
    })
  );

  app.get<{
    Params: { id: string };
    Querystring: { q?: string; limit?: string };
  }>('/api/projects/:id/search', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    if (request.workbenchProjectScope && !request.workbenchProjectScope.has(project.id)) {
      return reply.code(403).send({ error: '当前账号无权访问该项目' });
    }
    const q = String(request.query.q ?? '');
    const limit = request.query.limit ? Number(request.query.limit) : 30;
    return searchProjectPages(app.db, project.id, q, Number.isFinite(limit) ? limit : 30);
  });

}
