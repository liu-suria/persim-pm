/** Review exports: print-ready spec pack and the proto-sync CLI download. */
import { GUEST_COOKIE_NAME, verifyGuestCookie } from './guest-session.js';
import type { FastifyInstance } from 'fastify';
import { snapshotRows } from './snapshot-rows.js';
import { activeReviewSnapshot, type Snapshot } from './snapshot-content.js';
import { resolveReviewActor, resolveReviewPublicOrigin } from './auth.js';
import { buildProtoSyncScript } from './proto-sync-script.js';
import { buildSpecPackHtml } from './spec-pack.js';

export function registerReviewExportRoutes(app: FastifyInstance, requireAuth: boolean): void {
  // 7. Self-contained Print-Ready Spec Pack HTML Export (supports optional ?requirementId= scope)
  app.get<{
    Params: { id: string };
    Querystring: { download?: string; requirementId?: string; expectedSnapshot?: string; archivedSnapshot?: string };
  }>('/api/projects/:id/export/spec-pack', async (request, reply) => {
    const project = app.db
      .prepare('SELECT * FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as Record<string, unknown> | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const projectId = String(project.id);
    const requirementId = request.query.requirementId?.trim() || undefined;
    let snapshot = activeReviewSnapshot(app.db, projectId);
    const archivedId = request.query.archivedSnapshot;
    if (archivedId) {
      const actor = resolveReviewActor(app.db, request, projectId);
      if (request.reviewSiteProjectId || actor.memberSession || verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId)
          || (requireAuth && !actor.workbenchSession)) {
        return reply.code(403).send({ error: '历史交付包仅在项目工作台提供' });
      }
      const row = app.db.prepare(`SELECT id,manifest_json,version_label,activated_at FROM review_snapshots
        WHERE project_id=? AND id=? AND status IN ('archived','active')`).get(projectId, archivedId);
      if (!row) return reply.code(404).send({ error: '找不到该项目已发布的快照' });
      snapshot = { id: String(row.id), manifest: JSON.parse(String(row.manifest_json)) as Snapshot['manifest'],
        versionLabel: String(row.version_label), activatedAt: String(row.activated_at ?? ''), note: '' };
    }
    if (request.query.expectedSnapshot !== undefined && request.query.expectedSnapshot !== (snapshot?.id ?? 'live')) {
      return reply.code(409).send({ error: '正式快照已切换，请刷新交付页后重新下载' });
    }
    const catalog = snapshot?.manifest.catalog;
    const actorInfo = resolveReviewActor(app.db, request, projectId, catalog);
    const guest = verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
    if ((!actorInfo.isMemberOrWorkbench && guest) || (actorInfo.memberSession &&
        (!actorInfo.memberPermissions?.canViewPrd || !actorInfo.memberPermissions.canDownloadPrd))) {
      return reply.code(403).send({ error: '该账号没有导出 PRD 交付包的权限' });
    }
    const allowedReqIds = actorInfo.allowedRequirementIds;

    // A reviewer asking for a requirement outside their scope is refused rather than given an empty pack.
    let requirements: Array<Record<string, unknown>> | undefined;
    if (requirementId && allowedReqIds) {
      const rawReqs = snapshot
        ? snapshotRows(snapshot, 'requirements')
        : (app.db
            .prepare('SELECT * FROM requirements WHERE project_id = ? AND deleted_at IS NULL ORDER BY code ASC')
            .all(projectId) as Array<Record<string, unknown>>);
      const requestedMatch = rawReqs.find(
        (r) =>
          String(r.id).toLowerCase() === requirementId.toLowerCase() ||
          String(r.code).toLowerCase() === requirementId.toLowerCase()
      );
      if (requestedMatch && !allowedReqIds.has(String(requestedMatch.id))) {
        return reply.code(403).send({ error: '该需求超出当前账号的授权范围' });
      }
      requirements = rawReqs;
    }
    const html = buildSpecPackHtml(app.db, project, { requirementId, snapshot, allowedReqIds, requirements,
      includeContracts: !actorInfo.memberSession || actorInfo.rolePermissions.canViewContracts });
    reply.type('text/html; charset=utf-8');
    if (request.query.download === '1') {
      const safeSlug = String(project.slug || projectId).replace(/[^a-zA-Z0-9_-]/g, '-');
      const safeScope = requirementId ? `-${requirementId.replace(/[^a-zA-Z0-9_-]/g, '-')}` : '';
      reply.header(
        'Content-Disposition',
        `attachment; filename="${safeSlug}${safeScope}${archivedId ? '-' + archivedId.replace(/[^a-zA-Z0-9_-]/g, '-') : ''}-spec-pack.html"`
      );
    }
    return reply.send(html);
  });

  // 7b. Downloadable zero-dependency local Spec & Prototype Sync CLI (proto-sync.mjs)
  app.get<{ Params: { id: string } }>('/api/projects/:id/proto-sync.mjs', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug, name, public_domain FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as
      | { id: string; slug: string; name: string; public_domain: string | null }
      | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const origin = resolveReviewPublicOrigin(request, project.public_domain);
    const script = buildProtoSyncScript(origin, {
      name: project.name,
      slug: project.slug
    });

    return reply
      .header('Content-Type', 'application/javascript; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="proto-sync.mjs"')
      .send(script);
  });
}
