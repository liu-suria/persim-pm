import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { runTransaction } from '../../db/connection.js';
import { crossEndpoint } from './page-endpoint.js';
import type { FastifyInstance } from 'fastify';
import { PAGE_LINK_KINDS, type MenuPathsListResponse, type OkIdResponse, type PageGraphResponse, type PageLinkCreateResponse, type PageLinkKind } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { reviewReadContext } from '../isolation/visible-pages.js';
import { canViewUnconfirmedDrafts } from '../review-access/review-actor.js';
import { buildMenuBlueprint } from './menu-tree.js';
import { buildProjectPageGraph, getPageLineageAndImpact } from './graph-queries.js';
import { normalizeCanonicalKey } from './link-scan.js';
import { workbenchActor } from '../../utils/actor.js';
import { registerFlowRuleRoutes } from './flow-rules-routes.js';
import { pageSourceReader } from './page-scripts.js';
import { activeReviewSnapshot } from '../review-access/snapshot-store.js';

export async function registerPageGraphRoutes(app: FastifyInstance, requireAuth: boolean, assetsRootDir: string): Promise<void> {
  // GET /api/projects/:id/page-graph
  app.get<{
    Params: { id: string };
    Querystring: { endpointId?: string; requirementId?: string };
  }>('/api/projects/:id/page-graph', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    if (request.reviewSiteProjectId && request.reviewSiteProjectId !== project.id) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const { actorInfo, snapshot, guestSession } = reviewReadContext(app.db, request, project.id, requireAuth, true);
    const allowedRequirementIds = actorInfo.allowedRequirementIds
      ? Array.from(actorInfo.allowedRequirementIds)
      : null;

    const endpointId = request.query.endpointId?.trim() || undefined;
    const requirementId = request.query.requirementId?.trim() || undefined;

    const graph = buildProjectPageGraph(app.db, project.id, {
      snapshot, allowedRequirementIds,
      endpointId,
      requirementId,
      readSources: pageSourceReader(app.db, assetsRootDir, project, snapshot, {
        confirmedOnly: !canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) })
      })
    });
    // v2.15: tells the workbench which version it is looking at and whether a published one exists to switch to.
    const published = snapshot ?? activeReviewSnapshot(app.db, project.id);
    return {
      ...graph,
      view: snapshot ? ('published' as const) : ('live' as const),
      publishedVersionId: published?.id ?? null,
      publishedVersionLabel: published?.versionLabel ?? null
    } satisfies PageGraphResponse;
  });

  // POST /api/projects/:id/page-links
  app.post<{
    Params: { id: string };
    Body: {
      sourcePageId?: string;
      targetPageId?: string | null;
      targetCode?: string;
      triggerLabel?: string;
      linkType?: PageLinkKind;
      paramsNote?: string;
    };
  }>('/api/projects/:id/page-links', async (request, reply) => runTransaction(app.db, () => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const sourcePageId = String(body.sourcePageId ?? '').trim();
    if (!sourcePageId) {
      return reply.code(400).send({ error: 'sourcePageId is required' });
    }

    const sourcePage = app.db
      .prepare(
        'SELECT id, code, title, endpoint_id, requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
      )
      .get(sourcePageId, project.id) as
      | { id: string; code: string; title: string; endpoint_id: string | null; requirement_id?: string | null }
      | undefined;
    if (!sourcePage) {
      return reply.code(404).send({ error: 'Source page not found in this project' });
    }

    let targetPage:
      | { id: string; code: string; title: string; endpoint_id: string | null; canonical_key: string }
      | undefined;

    if (body.targetPageId && String(body.targetPageId).trim()) {
      targetPage = app.db
        .prepare(
          'SELECT id, code, title, endpoint_id, canonical_key FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
        )
        .get(String(body.targetPageId).trim(), project.id) as typeof targetPage;
      if (!targetPage) {
        return reply.code(404).send({ error: 'Target page not found in this project' });
      }
    } else if (body.targetCode && String(body.targetCode).trim()) {
      const codeNeedle = String(body.targetCode).trim();
      targetPage = app.db
        .prepare(
          `SELECT id, code, title, endpoint_id, canonical_key
           FROM pages
           WHERE project_id = ? AND deleted_at IS NULL AND LOWER(code) = LOWER(?)
           ORDER BY updated_at DESC, id DESC
           LIMIT 1`
        )
        .get(project.id, codeNeedle) as typeof targetPage;
    }

    const resolvedTargetCode = targetPage?.code ?? String(body.targetCode ?? '').trim();
    if (!targetPage && !resolvedTargetCode) {
      return reply.code(400).send({ error: 'targetPageId or targetCode is required' });
    }

    const targetCanonicalKey = targetPage
      ? targetPage.canonical_key ||
        normalizeCanonicalKey(targetPage.code, targetPage.title, targetPage.endpoint_id)
      : normalizeCanonicalKey(resolvedTargetCode, '', sourcePage.endpoint_id);

    // v2.7.13: only the three known link types are accepted (an arbitrary string used to be
    // stored verbatim and then broke the typed graph on the client).
    const requestedLinkType = typeof body.linkType === 'string' ? body.linkType.trim() : '';
    if (requestedLinkType && !PAGE_LINK_KINDS.includes(requestedLinkType as PageLinkKind)) {
      return reply.code(400).send({ error: `linkType must be one of ${PAGE_LINK_KINDS.join(', ')}` });
    }
    const isCrossEnd =
      requestedLinkType === 'cross_end' ||
      crossEndpoint(sourcePage, targetPage ?? { code: resolvedTargetCode, endpoint_id: null });
    if (isCrossEnd) {
      return reply.code(400).send({ error: '页面跳转与关联关系仅支持同端页面，不允许跨端连线' });
    }
    const inferredLinkType: PageLinkKind =
      requestedLinkType ? (requestedLinkType as PageLinkKind) : 'same_end';

    const id = createId('plk');
    const ts = nowIso();
    const triggerLabel = String(body.triggerLabel ?? '').trim();
    const paramsNote = String(body.paramsNote ?? '').trim();

    app.db
      .prepare(
        `INSERT INTO page_links (
           id, project_id, requirement_id, source_page_id, target_page_id, target_canonical_key,
           target_code, trigger_label, link_type, origin, params_note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        sourcePage.requirement_id || null,
        sourcePage.id,
        targetPage?.id ?? null,
        targetCanonicalKey,
        resolvedTargetCode,
        triggerLabel,
        inferredLinkType,
        paramsNote,
        ts,
        ts
      );

    logAudit(app.db, {
      projectId: project.id,
      actor: workbenchActor(request),
      action: 'page_link.created',
      entityType: 'page_link',
      entityId: id,
      payload: {
        sourcePageId: sourcePage.id,
        targetPageId: targetPage?.id ?? null,
        targetCode: resolvedTargetCode,
        linkType: inferredLinkType
      }
    });

    reply.code(201);
    return {
      link: {
        id,
        projectId: project.id,
        sourcePageId: sourcePage.id,
        targetPageId: targetPage?.id ?? null,
        targetCanonicalKey,
        targetCode: resolvedTargetCode,
        triggerLabel,
        linkType: inferredLinkType,
        origin: 'manual',
        paramsNote,
        broken: !targetPage,
        createdAt: ts,
        updatedAt: ts
      }
    } satisfies PageLinkCreateResponse;
  }));

  // DELETE /api/page-links/:linkId
  app.delete<{ Params: { linkId: string } }>(
    '/api/page-links/:linkId',
    async (request, reply) => {
      const existing = app.db
        .prepare('SELECT id, project_id, rule_id FROM page_links WHERE id = ?')
        .get(request.params.linkId) as { id: string; project_id: string; rule_id: string | null } | undefined;
      if (!existing) {
        return reply.code(404).send({ error: 'Page link not found' });
      }

      if (existing.rule_id) {
        return reply.code(409).send({ error: '此连线由流程规则生成，请修改或删除对应规则', ruleId: existing.rule_id });
      }

      app.db.prepare('DELETE FROM page_links WHERE id = ?').run(existing.id);
      logAudit(app.db, {
        projectId: existing.project_id,
        actor: workbenchActor(request),
        action: 'page_link.deleted',
        entityType: 'page_link',
        entityId: existing.id
      });

      return { ok: true, id: existing.id } satisfies OkIdResponse;
    }
  );

  // GET /api/pages/:id/lineage
  app.get<{ Params: { id: string } }>('/api/pages/:id/lineage', async (request, reply) => {
    const pageId = request.params.id;
    const projectId = request.reviewSiteProjectId ??
      app.db.prepare('SELECT project_id FROM pages WHERE id=?').get(pageId)?.project_id;
    if (typeof projectId !== 'string') return reply.code(404).send({ error: 'Page not found' });
    const { actorInfo, snapshot, guestSession } = reviewReadContext(app.db, request, projectId, requireAuth, true);
    const project = app.db.prepare('SELECT id, slug FROM projects WHERE id = ?').get(projectId) as { id: string; slug: string } | undefined;
    const readSources = project
      ? pageSourceReader(app.db, assetsRootDir, project, snapshot, {
          confirmedOnly: !canViewUnconfirmedDrafts(actorInfo, { requireAuth, guestSession, reviewHost: Boolean(request.reviewSiteProjectId) })
        })
      : undefined;
    const lineage = getPageLineageAndImpact(app.db, projectId, pageId, actorInfo.allowedRequirementIds, snapshot, readSources);
    if (!lineage) {
      return reply.code(404).send({ error: 'Page not found' });
    }
    return lineage;
  });

  // GET /api/projects/:id/menu-blueprint
  app.get<{
    Params: { id: string };
    Querystring: { format?: string; source?: string; versionId?: string; version?: string };
  }>('/api/projects/:id/menu-blueprint', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    if (request.reviewSiteProjectId && request.reviewSiteProjectId !== project.id) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    // v2.15: same version rule as the page graph — reviewers (and ?source=published) get the active snapshot,
    // so an export never lists pages that are still drafts.
    const { actorInfo, snapshot } = reviewReadContext(app.db, request, project.id, requireAuth, true);
    // Asked for the published version but it was withdrawn: say so instead of quietly exporting drafts.
    const query = request.query;
    // Older clients sent a display label in version. Require an ID for any pinned export.
    const expectedId = query.versionId ?? query.version;
    if ((query.source === 'published' || expectedId !== undefined) && !snapshot) {
      return reply.code(409).send({ error: '已发布版本已撤回，请刷新页面关系网后再导出' });
    }
    // The page asked for the version it shows; a different one was published since.
    if (expectedId !== undefined && snapshot && snapshot.id !== expectedId) {
      return reply.code(409).send({ error: `已发布版本已更新为 ${snapshot.versionLabel}，请刷新页面关系网后再导出` });
    }
    const allowedRequirementIds = actorInfo.allowedRequirementIds
      ? Array.from(actorInfo.allowedRequirementIds)
      : null;

    const blueprint = buildMenuBlueprint(app.db, project.id, { allowedRequirementIds, snapshot });
    if (String(request.query.format ?? '').toLowerCase() === 'markdown') {
      return reply.type('text/markdown; charset=utf-8').send(blueprint.markdown);
    }
    return blueprint;
  });

  // GET /api/projects/:id/menu-paths
  app.get<{ Params: { id: string } }>('/api/projects/:id/menu-paths', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const rows = app.db
      .prepare(
        `SELECT DISTINCT COALESCE(endpoint_id, 'unassigned') AS endpoint_key, TRIM(menu_path) AS menu_path
         FROM pages
         WHERE project_id = ? AND deleted_at IS NULL AND TRIM(menu_path) != ''
         ORDER BY menu_path ASC`
      )
      .all(project.id) as Array<{ endpoint_key: string; menu_path: string }>;

    const epRows = app.db
      .prepare('SELECT id, menu_paths_json FROM endpoints WHERE project_id = ?')
      .all(project.id) as Array<{ id: string; menu_paths_json?: string }>;

    const menuPathsByEndpoint: Record<string, string[]> = {};
    const sets = new Map<string, Set<string>>();
    const addPath = (key: string, p: string) => {
      const cleaned = p.trim();
      if (!cleaned) return;
      let s = sets.get(key);
      if (!s) {
        s = new Set<string>();
        sets.set(key, s);
      }
      s.add(cleaned);
    };
    for (const ep of epRows) {
      if (typeof ep.menu_paths_json === 'string' && ep.menu_paths_json.trim()) {
        try {
          const parsed = JSON.parse(ep.menu_paths_json);
          if (Array.isArray(parsed)) {
            for (const item of parsed) addPath(ep.id, String(item ?? ''));
          }
        } catch {
          // ignore
        }
      }
    }
    for (const row of rows) {
      addPath(row.endpoint_key, row.menu_path);
    }
    for (const [k, s] of sets.entries()) {
      menuPathsByEndpoint[k] = Array.from(s).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    }

    return { menuPathsByEndpoint } satisfies MenuPathsListResponse;
  });

  registerFlowRuleRoutes(app, requireAuth);
}
