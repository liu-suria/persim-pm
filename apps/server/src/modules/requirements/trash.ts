import { randomUUID } from 'node:crypto';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { recordPreviousPackages } from '../drafts/page-files.js';
import { collectUnreferencedData, recordPurgedDirectory } from './purge-assets.js';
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
import { findExternalFlowReferences } from '../flows/service.js';
import { workbenchActor } from '../../utils/actor.js';

/**
 * v2.7.14 (P1-7): requirement / page trash.
 *
 * `DELETE /api/requirements/:id` and `DELETE /api/pages/:id` only set `deleted_at`; pages trashed
 * together with their requirement share the requirement's deletion batch so a restore brings back
 * exactly that set. Drafts, milestones, references and work-order links are kept until purge.
 * Every list / read / review / graph / MCP query filters `deleted_at IS NULL`.
 */

const OPEN_WORK_ORDER = "status NOT IN ('accepted', 'resolved', 'closed')";


export function requirementDeleteImpact(db: DatabaseSync, requirementId: string): TrashDeleteImpact {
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

export function pageDeleteImpact(db: DatabaseSync, pageId: string): TrashDeleteImpact {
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

function purgePageRows(db: DatabaseSync, pageId: string): void {
  db.prepare(`DELETE FROM working_drafts WHERE entity_type = 'page_html' AND entity_id = ?`).run(pageId);
  db.prepare(`DELETE FROM milestones WHERE entity_type = 'page_html' AND entity_id = ?`).run(pageId);
  const project = db.prepare('SELECT j.id,j.slug FROM projects j JOIN pages p ON p.project_id=j.id WHERE p.id=?').get(pageId)!;
  recordPreviousPackages(db, resolveAssetsRootDir(db.location()), String(project.id), pageId);
  recordPurgedDirectory(db, String(project.id), String(project.slug), pageId);
  // The page FK is SET NULL on purge. Preserve discussion history without reviving its open todos.
  db.prepare("UPDATE annotations SET status='dismissed', updated_at=? WHERE page_id=? AND status='open'").run(nowIso(), pageId);
  db.prepare('DELETE FROM pages WHERE id = ?').run(pageId);
}

function purgeRequirementRows(db: DatabaseSync, requirementId: string): void {
  const pages = db.prepare('SELECT id FROM pages WHERE requirement_id = ?').all(requirementId) as Array<{ id: string }>;
  for (const pg of pages) purgePageRows(db, pg.id);
  db.prepare(`DELETE FROM working_drafts WHERE entity_type = 'requirement_prd' AND entity_id = ?`).run(requirementId);
  db.prepare(`DELETE FROM milestones WHERE entity_type = 'requirement_prd' AND entity_id = ?`).run(requirementId);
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

  // ── Delete impact (for the web confirmation dialog) ─────────────────────────
  app.get<{ Params: { id: string } }>('/api/requirements/:id/delete-impact', async (request, reply) => {
    const req = getReq(request.params.id);
    if (!req || req.deleted_at) return reply.code(404).send({ error: 'Requirement not found' });
    return { impact: requirementDeleteImpact(app.db, req.id) } satisfies TrashDeleteImpactResponse;
  });

  app.get<{ Params: { id: string } }>('/api/pages/:id/delete-impact', async (request, reply) => {
    const page = getPage(request.params.id);
    if (!page || page.deleted_at) return reply.code(404).send({ error: 'Page not found' });
    return { impact: pageDeleteImpact(app.db, page.id) } satisfies TrashDeleteImpactResponse;
  });

  // ── Soft delete ─────────────────────────────────────────────────────────────
  app.delete<{ Params: { id: string } }>('/api/requirements/:id', async (request, reply) => {
    const req = getReq(request.params.id);
    if (!req || req.deleted_at) return reply.code(404).send({ error: 'Requirement not found' });
    const ts = nowIso();
    const batch = randomUUID();
    const impact = requirementDeleteImpact(app.db, req.id);
    runTransaction(app.db, () => {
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
    });
    return { ok: true, id: req.id } satisfies OkIdResponse;
  });

  app.delete<{ Params: { id: string } }>('/api/pages/:id', async (request, reply) => {
    const page = getPage(request.params.id);
    if (!page || page.deleted_at) return reply.code(404).send({ error: 'Page not found' });
    const extRefs = findExternalFlowReferences(app.db, page.id, page.requirement_id);
    if (extRefs.length > 0) {
      const reqList = [...new Set(extRefs.map(r => r.requirementCode))].join('、');
      return reply.code(409).send({
        error: `该页面版本仍被其他需求的流程画板引用（${reqList}），请先在对应流程中解绑后再删除`,
        references: extRefs
      });
    }
    const ts = nowIso();
    const impact = pageDeleteImpact(app.db, page.id);
    runTransaction(app.db, () => {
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
    });
    return { ok: true, id: page.id } satisfies OkIdResponse;
  });

  // ── Trash list ──────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string } }>('/api/projects/:id/trash', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });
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
      if (!req) return reply.code(404).send({ error: 'Requirement not found' });
      if (!req.deleted_at) return reply.code(409).send({ error: '该需求不在回收站中' });
      const ts = nowIso();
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
      if (!page) return reply.code(404).send({ error: 'Page not found' });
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
    if (!req) return reply.code(404).send({ error: 'Requirement not found' });
    if (!req.deleted_at) return reply.code(409).send({ error: '请先将需求移入回收站' });
    const ts = nowIso();
    runTransaction(app.db, () => {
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
    });
    return { ok: true, id: req.id } satisfies OkIdResponse;
  });

  app.delete<{ Params: { id: string } }>('/api/pages/:id/purge', async (request, reply) => {
    const page = getPage(request.params.id);
    if (!page) return reply.code(404).send({ error: 'Page not found' });
    if (!page.deleted_at) return reply.code(409).send({ error: '请先将页面移入回收站' });
    const ts = nowIso();
    runTransaction(app.db, () => {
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
    });
    return { ok: true, id: page.id } satisfies OkIdResponse;
  });
}
