import { randomUUID } from 'node:crypto';
import { collectUnreferencedData } from './purge-assets.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type {
  OkIdResponse,
  ProjectTrashResponse,
  TrashDeleteImpact,
  TrashDeleteImpactResponse,
  TrashRestoreResponse
} from '@persim/shared';
import { syncRestoredPageLinks } from '../page-graph/flow-links.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { workbenchActor } from '../../utils/actor.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

/**
 * v2.7.14 (P1-7): requirement / page trash.
 *
 * `DELETE /api/requirements/:id` and `DELETE /api/pages/:id` only set `deleted_at`; pages trashed
 * together with their requirement share the requirement's deletion batch so a restore brings back
 * exactly that set. Drafts, milestones, references and work-order links are kept until purge.
 * Every list / read / review / graph / MCP query filters `deleted_at IS NULL`.
 */

const OPEN_WORK_ORDER = "status NOT IN ('accepted', 'resolved', 'closed')";


function requirementDeleteImpact(db: DatabaseSync, requirementId: string): TrashDeleteImpact {
  const pageIds = (
    db
      .prepare('SELECT id FROM pages WHERE requirement_id = ? AND deleted_at IS NULL')
      .all(requirementId) as Array<{ id: string }>
  ).map(r => r.id);
  const marks = pageIds.map(() => '?').join(',');
  const milestones =
    Number(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM milestones WHERE entity_type = 'requirement_prd' AND entity_id = ?")
          .get(requirementId) as { n: number }
      ).n
    ) +
    (pageIds.length
      ? Number(
          (
            db
              .prepare(`SELECT COUNT(*) AS n FROM milestones WHERE entity_type = 'page_html' AND entity_id IN (${marks})`)
              .get(...pageIds) as { n: number }
          ).n
        )
      : 0);
  const openWorkOrders = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM work_orders
           WHERE ${OPEN_WORK_ORDER}
             AND (requirement_id = ?${pageIds.length ? ` OR page_id IN (${marks})` : ''})`
        )
        .get(requirementId, ...pageIds) as { n: number }
    ).n
  );
  return { pages: pageIds.length, milestones, openWorkOrders };
}

function pageDeleteImpact(db: DatabaseSync, pageId: string): TrashDeleteImpact {
  const milestones = Number(
    (
      db
        .prepare("SELECT COUNT(*) AS n FROM milestones WHERE entity_type = 'page_html' AND entity_id = ?")
        .get(pageId) as { n: number }
    ).n
  );
  const openWorkOrders = Number(
    (
      db
        .prepare(`SELECT COUNT(*) AS n FROM work_orders WHERE ${OPEN_WORK_ORDER} AND page_id = ?`)
        .get(pageId) as { n: number }
    ).n
  );
  return { pages: 1, milestones, openWorkOrders };
}

/**
 * Review releases show finalized requirements and page packages; purging deletes their milestones and packages.
 * Returns the labels of the releases that still contain any of these requirements or pages.
 */
function releasesShowing(db: DatabaseSync, projectId: string, entity: 'requirements' | 'pages', ids: string[]): string[] {
  if (!ids.length) return [];
  const rows = db.prepare(
    `SELECT DISTINCT s.version_label AS label, s.created_at FROM review_snapshots s, json_each(s.manifest_json, '$.${entity}') e
     WHERE s.project_id = ? AND json_valid(s.manifest_json)
       AND json_extract(e.value, '$.id') IN (SELECT value FROM json_each(?))
     ORDER BY s.created_at`
  ).all(projectId, JSON.stringify(ids)) as Array<{ label: string }>;
  return rows.map(row => row.label);
}

function releaseBlock(labels: string[]) {
  return {
    code: 'in_release',
    error: `评审版本「${labels.join('」「')}」仍包含这些内容，删除这些版本后才能彻底删除`,
    releases: labels,
  };
}

function purgePageRows(db: DatabaseSync, pageId: string): void {
  db.prepare(`DELETE FROM working_drafts WHERE entity_type = 'page_html' AND entity_id = ?`).run(pageId);
  db.prepare(`DELETE FROM milestones WHERE entity_type = 'page_html' AND entity_id = ?`).run(pageId);
  // The page FK is SET NULL on purge. Preserve discussion history without reviving its open todos.
  db.prepare("UPDATE annotations SET status='dismissed', updated_at=? WHERE page_id=? AND status='open'").run(nowIso(), pageId);
  db.prepare('DELETE FROM pages WHERE id = ?').run(pageId);
}

function purgeRequirementRows(db: DatabaseSync, requirementId: string): void {
  db.prepare('DELETE FROM requirement_flows WHERE requirement_id=?').run(requirementId);
  const pages = db.prepare('SELECT id FROM pages WHERE requirement_id = ?').all(requirementId) as Array<{ id: string }>;
  for (const pg of pages) purgePageRows(db, pg.id);
  db.prepare(`DELETE FROM working_drafts WHERE entity_type = 'requirement_prd' AND entity_id = ?`).run(requirementId);
  db.prepare(`DELETE FROM milestones WHERE entity_type = 'requirement_prd' AND entity_id = ?`).run(requirementId);
  db.prepare("UPDATE annotations SET status='dismissed', updated_at=? WHERE requirement_id=? AND status='open'").run(nowIso(), requirementId);
  db.prepare('DELETE FROM requirements WHERE id = ?').run(requirementId);
}

interface ReqRow {
  id: string;
  project_id: string;
  code: string;
  title: string;
  deleted_at: string | null;
  deletion_batch: string | null;
}
interface PageTrashRow {
  id: string;
  project_id: string;
  requirement_id: string;
  code: string;
  title: string;
  deleted_at: string | null;
  deletion_batch: string | null;
}

export function registerRequirementTrashRoutes(app: FastifyInstance): void {
  const getReq = (id: string) =>
    app.db.prepare('SELECT id, project_id, code, title, deleted_at, deletion_batch FROM requirements WHERE id = ?').get(id) as
      | ReqRow
      | undefined;
  const getPage = (id: string) =>
    app.db
      .prepare('SELECT id, project_id, requirement_id, code, title, deleted_at, deletion_batch FROM pages WHERE id = ?')
      .get(id) as PageTrashRow | undefined;
  const touchProject = (projectId: string, ts: string) =>
    app.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, projectId);

  function assertBoardReferences(request: Parameters<typeof resolveReviewActor>[1], projectId:string,
    requirementId:string,pageId:string|null,permanent:boolean) {
    // A single page's own board can be recovered after trashing; permanent deletion needs every node unbound.
    const references=app.db.prepare(`SELECT DISTINCT f.id AS flowId,f.title AS flowTitle,r.id AS requirementId,r.code AS requirementCode
      FROM requirement_flow_nodes n JOIN requirement_flows f ON f.id=n.flow_id
      JOIN requirements r ON r.id=f.requirement_id JOIN pages p ON p.id=n.page_id
      WHERE p.project_id=$project AND p.requirement_id=$req AND ($page IS NULL OR p.id=$page)
        AND ($permanent=1 OR (p.deleted_at IS NULL AND r.deleted_at IS NULL))
        AND (f.requirement_id!=$req OR ($permanent=1 AND $page IS NOT NULL))`)
      .all({$project:projectId,$req:requirementId,$page:pageId,$permanent:Number(permanent)});
    if (!references.length) return;
    const allowed=resolveReviewActor(app.db,request,projectId).allowedRequirementIds;
    const readable=references.filter(r=>!allowed || allowed.has(String(r.requirementId)));
    const codes=[...new Set(readable.map(r=>r.requirementCode))].join('、');
    return {error:'页面仍被流程画板引用'+(codes ? '（'+codes+'）' : '')+'，请先在对应流程中解绑；回收站中的画板可先恢复后处理',references:readable};
  }

  // ── Delete impact (for the web confirmation dialog) ─────────────────────────
  app.get<{ Params: { id: string } }>('/api/requirements/:id/delete-impact', async (request, reply) => {
    const req = getReq(request.params.id);
    if (!req || req.deleted_at) return reply.code(404).send({ error: '需求不存在' });
    return { impact: requirementDeleteImpact(app.db, req.id) } satisfies TrashDeleteImpactResponse;
  });

  app.get<{ Params: { id: string } }>('/api/pages/:id/delete-impact', async (request, reply) => {
    const page = getPage(request.params.id);
    if (!page || page.deleted_at) return reply.code(404).send({ error: '页面不存在' });
    return { impact: pageDeleteImpact(app.db, page.id) } satisfies TrashDeleteImpactResponse;
  });

  // ── Soft delete ─────────────────────────────────────────────────────────────
  app.delete<{ Params: { id: string } }>('/api/requirements/:id', async (request, reply) => {
    const req = getReq(request.params.id);
    if (!req || req.deleted_at) return reply.code(404).send({ error: '需求不存在' });
    const ts = nowIso();
    const batch = randomUUID();
    const impact = requirementDeleteImpact(app.db, req.id);
    return runTransaction(app.db, () => {
      const blocked=assertBoardReferences(request,req.project_id,req.id,null,false);
      if(blocked) return reply.code(409).send(blocked);
      app.db.prepare('UPDATE requirements SET deleted_at = ?, deletion_batch = ? WHERE id = ?').run(ts, batch, req.id);
      app.db.prepare('UPDATE pages SET deleted_at = ?, deletion_batch = ? WHERE requirement_id = ? AND deleted_at IS NULL').run(ts, batch, req.id);
      touchProject(req.project_id, ts);
      logAudit(app.db, {
        projectId: req.project_id,
        actor: workbenchActor(request, (request.body as { actor?: unknown } | undefined)?.actor),
        action: 'requirement.trashed',
        entityType: 'requirement',
        entityId: req.id,
        payload: { code: req.code, title: req.title, deletedAt: ts, ...impact }
      });
      return { ok: true, id: req.id } satisfies OkIdResponse;
    });
  });

  app.delete<{ Params: { id: string } }>('/api/pages/:id', async (request, reply) => {
    const page = getPage(request.params.id);
    if (!page || page.deleted_at) return reply.code(404).send({ error: '页面不存在' });
    const ts = nowIso();
    const impact = pageDeleteImpact(app.db, page.id);
    return runTransaction(app.db, () => {
      const blocked=assertBoardReferences(request,page.project_id,page.requirement_id,page.id,false);
      if(blocked) return reply.code(409).send(blocked);
      app.db.prepare('UPDATE pages SET deleted_at = ?, deletion_batch = ? WHERE id = ?').run(ts, randomUUID(), page.id);
      touchProject(page.project_id, ts);
      logAudit(app.db, {
        projectId: page.project_id,
        actor: workbenchActor(request, (request.body as { actor?: unknown } | undefined)?.actor),
        action: 'page.trashed',
        entityType: 'page',
        entityId: page.id,
        payload: { code: page.code, title: page.title, requirementId: page.requirement_id, deletedAt: ts, ...impact }
      });
      return { ok: true, id: page.id } satisfies OkIdResponse;
    });
  });

  // ── Trash list ──────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string } }>('/api/projects/:id/trash', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const requirements = app.db
      .prepare(
        `SELECT r.id, r.code, r.title, r.deleted_at,
                (SELECT COUNT(*) FROM pages pg WHERE pg.requirement_id = r.id AND pg.deletion_batch = r.deletion_batch) AS page_count
         FROM requirements r
         WHERE r.project_id = ? AND r.deleted_at IS NOT NULL
         ORDER BY r.deleted_at DESC`
      )
      .all(project.id) as Array<{ id: string; code: string; title: string; deleted_at: string; page_count: number }>;
    // Pages trashed on their own (not swept along with a trashed requirement).
    const pages = app.db
      .prepare(
        `SELECT pg.id, pg.code, pg.title, pg.deleted_at, pg.requirement_id,
                r.code AS requirement_code, r.title AS requirement_title, r.deleted_at AS requirement_deleted_at
         FROM pages pg
         JOIN requirements r ON r.id = pg.requirement_id
         WHERE pg.project_id = ? AND pg.deleted_at IS NOT NULL
           AND (r.deleted_at IS NULL OR r.deletion_batch IS NOT pg.deletion_batch)
         ORDER BY pg.deleted_at DESC`
      )
      .all(project.id) as Array<{
      id: string;
      code: string;
      title: string;
      deleted_at: string;
      requirement_id: string;
      requirement_code: string;
      requirement_title: string;
      requirement_deleted_at: string | null;
    }>;
    return {
      requirements: requirements.map(r => ({
        id: r.id,
        code: r.code,
        title: r.title,
        deletedAt: r.deleted_at,
        pageCount: Number(r.page_count ?? 0)
      })),
      pages: pages.map(p => ({
        id: p.id,
        code: p.code,
        title: p.title,
        deletedAt: p.deleted_at,
        requirementId: p.requirement_id,
        requirementCode: p.requirement_code,
        requirementTitle: p.requirement_title,
        requirementDeleted: Boolean(p.requirement_deleted_at)
      }))
    } satisfies ProjectTrashResponse;
  });

  // ── Restore ─────────────────────────────────────────────────────────────────
  app.post<{ Params: { id: string } }>('/api/requirements/:id/restore', async (request, reply) => {
    return runTransaction(app.db, () => {
      const req = getReq(request.params.id);
      if (!req) return reply.code(404).send({ error: '需求不存在' });
      if (!req.deleted_at) return reply.code(409).send({ error: '该需求不在回收站中' });
      const ts = nowIso();
      const unavailable=app.db.prepare(`SELECT 1 FROM requirement_flows f JOIN requirement_flow_nodes n ON n.flow_id=f.id
        JOIN pages p ON p.id=n.page_id JOIN requirements owner ON owner.id=p.requirement_id
        WHERE f.requirement_id=? AND owner.id!=? AND (p.deleted_at IS NOT NULL OR owner.deleted_at IS NOT NULL) LIMIT 1`).get(req.id,req.id);
      if(unavailable) return reply.code(409).send({error:'流程画板引用的外部页面仍在回收站，请先恢复来源需求和页面'});
      const pages = app.db.prepare(`UPDATE pages SET deleted_at = NULL, deletion_batch = NULL, updated_at = ?
        WHERE requirement_id = ? AND deletion_batch = ? RETURNING id, code, endpoint_id`)
        .all(ts, req.id, req.deletion_batch) as Array<{ id: string; code: string; endpoint_id: string | null }>;
      const restoredPages = pages.length;
      app.db.prepare('UPDATE requirements SET deleted_at = NULL, deletion_batch = NULL, updated_at = ? WHERE id = ?').run(ts, req.id);
      syncRestoredPageLinks(app.db, req.project_id, pages);
      touchProject(req.project_id, ts);
      logAudit(app.db, {
        projectId: req.project_id,
        actor: workbenchActor(request, (request.body as { actor?: unknown } | undefined)?.actor),
        action: 'requirement.restored',
        entityType: 'requirement',
        entityId: req.id,
        payload: { code: req.code, title: req.title, restoredPages }
      });
      return { ok: true, id: req.id, restoredPages } satisfies TrashRestoreResponse;
    });
  });

  app.post<{ Params: { id: string } }>('/api/pages/:id/restore', async (request, reply) => {
    return runTransaction(app.db, () => {
      const page = getPage(request.params.id);
      if (!page) return reply.code(404).send({ error: '页面不存在' });
      if (!page.deleted_at) return reply.code(409).send({ error: '该页面不在回收站中' });
      const parent = getReq(page.requirement_id);
      if (!parent || parent.deleted_at) {
        return reply.code(409).send({ error: '所属需求仍在回收站中，请先恢复需求' });
      }
      const ts = nowIso();
      const restored = app.db.prepare(`UPDATE pages SET deleted_at = NULL, deletion_batch = NULL, updated_at = ?
        WHERE id = ? RETURNING id, code, endpoint_id`).all(ts, page.id) as Array<{ id: string; code: string; endpoint_id: string | null }>;
      syncRestoredPageLinks(app.db, page.project_id, restored);
      touchProject(page.project_id, ts);
      logAudit(app.db, {
        projectId: page.project_id,
        actor: workbenchActor(request, (request.body as { actor?: unknown } | undefined)?.actor),
        action: 'page.restored',
        entityType: 'page',
        entityId: page.id,
        payload: { code: page.code, title: page.title, requirementId: page.requirement_id }
      });
      return { ok: true, id: page.id, restoredPages: 1 } satisfies TrashRestoreResponse;
    });
  });

  // ── Permanent purge (only from the trash) ───────────────────────────────────
  app.delete<{ Params: { id: string } }>('/api/requirements/:id/purge', async (request, reply) => {
    const req = getReq(request.params.id);
    if (!req) return reply.code(404).send({ error: '需求不存在' });
    if (!req.deleted_at) return reply.code(409).send({ error: '请先将需求移入回收站' });
    const ts = nowIso();
    return runTransaction(app.db, () => {
      const blocked=assertBoardReferences(request,req.project_id,req.id,null,true);
      if(blocked) return reply.code(409).send(blocked);
      const pageIds = (app.db.prepare('SELECT id FROM pages WHERE requirement_id = ?').all(req.id) as Array<{ id: string }>).map(p => p.id);
      const releases = [...new Set([...releasesShowing(app.db, req.project_id, 'requirements', [req.id]),
        ...releasesShowing(app.db, req.project_id, 'pages', pageIds)])];
      if (releases.length) return reply.code(409).send(releaseBlock(releases));
      purgeRequirementRows(app.db, req.id);
      collectUnreferencedData(app.db);
      touchProject(req.project_id, ts);
      logAudit(app.db, {
        projectId: req.project_id,
        actor: workbenchActor(request, (request.body as { actor?: unknown } | undefined)?.actor),
        action: 'requirement.purged',
        entityType: 'requirement',
        entityId: req.id,
        payload: { code: req.code, title: req.title }
      });
      return { ok: true, id: req.id } satisfies OkIdResponse;
    });
  });

  app.delete<{ Params: { id: string } }>('/api/pages/:id/purge', async (request, reply) => {
    const page = getPage(request.params.id);
    if (!page) return reply.code(404).send({ error: '页面不存在' });
    if (!page.deleted_at) return reply.code(409).send({ error: '请先将页面移入回收站' });
    const ts = nowIso();
    return runTransaction(app.db, () => {
      const blocked=assertBoardReferences(request,page.project_id,page.requirement_id,page.id,true);
      if(blocked) return reply.code(409).send(blocked);
      const releases = releasesShowing(app.db, page.project_id, 'pages', [page.id]);
      if (releases.length) return reply.code(409).send(releaseBlock(releases));
      purgePageRows(app.db, page.id);
      collectUnreferencedData(app.db);
      touchProject(page.project_id, ts);
      logAudit(app.db, {
        projectId: page.project_id,
        actor: workbenchActor(request, (request.body as { actor?: unknown } | undefined)?.actor),
        action: 'page.purged',
        entityType: 'page',
        entityId: page.id,
        payload: { code: page.code, title: page.title, requirementId: page.requirement_id }
      });
      return { ok: true, id: page.id } satisfies OkIdResponse;
    });
  });
}
