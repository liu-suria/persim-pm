import type { FastifyInstance } from 'fastify';
import type { OkIdResponse, RequirementPageRefCreateResponse, RequirementPageRefsResponse, RequirementResponse, RequirementsListResponse } from '@persim/shared';
import { createRequirement, updateRequirement, type RequirementPatchTarget } from './requirement-commands.js';
import { commandReply } from './command-reply.js';
import type { RequirementStatus } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { getDraftPair } from '../drafts/service.js';
import { listMilestones } from '../drafts/milestone-history.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import {
  PAGE_SELECT,
  createPageEntriesLoader,
  mapPageRow,
  mapRequirementRow,
  REQUIREMENT_SELECT,
  type PageRow,
  type RequirementRow
} from './requirement-model.js';
import { registerOutcomeRoutes } from './outcome-routes.js';
import { registerPageRoutes } from './page-routes.js';
import { workbenchActor } from '../../utils/actor.js';
import { registerRequirementTrashRoutes } from './trash.js';

export async function registerRequirementRoutes(
  app: FastifyInstance,
  options: { dbPath?: string } = {}
): Promise<void> {
  registerOutcomeRoutes(app);
  const assetsRootDir =
    resolveAssetsRootDir(options.dbPath);
  const loadPageEntriesForProject = createPageEntriesLoader(app, assetsRootDir);

  app.get<{
    Params: { id: string };
    Querystring: { endpointId?: string; status?: string };
  }>('/api/projects/:id/requirements', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['r.project_id = ?'];
    const params: string[] = [project.id];
    if (request.query.endpointId) {
      clauses.push('(r.endpoint_id = ? OR r.endpoint_ids_json LIKE ?)');
      params.push(request.query.endpointId, `%"${request.query.endpointId}"%`);
    }
    if (request.query.status) {
      clauses.push('(r.status = ? OR r.review_status = ?)');
      params.push(request.query.status, request.query.status);
    }

    const rows = app.db
      .prepare(`${REQUIREMENT_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY COALESCE(r.pinned, 0) DESC, r.code ASC, r.id ASC`)
      .all(...params) as unknown as RequirementRow[];

    const mapped = rows.map(mapRequirementRow).sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return (b.code || '').localeCompare(a.code || '', 'en', { numeric: true, sensitivity: 'base' });
    });

    return { requirements: mapped } satisfies RequirementsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      code?: string;
      endpointId?: string | null;
      endpointIds?: string[];
      status?: RequirementStatus;
      reviewStatus?: string;
      priority?: string;
      docMode?: 'prd' | 'quick_spec';
      summary?: string;
      jtbdJson?: string | null;
      initialPrdMarkdown?: string;
      updatedBy?: string;
    };
  }>('/api/projects/:id/requirements', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    return commandReply(reply, () => {
      const id = createRequirement(app.db, project.id, body, { source: 'rest', actor: workbenchActor(request, body.updatedBy) });
      const row = app.db.prepare(`${REQUIREMENT_SELECT} WHERE r.id = ?`).get(id) as unknown as RequirementRow;
      return reply.code(201).send(mapRequirementRow(row) satisfies RequirementResponse);
    });
  });

  app.get<{
    Params: { id: string; reqId: string };
  }>('/api/projects/:id/requirements/:reqId', async (request, reply) => {
    const row = app.db
      .prepare(`${REQUIREMENT_SELECT} WHERE r.project_id = ? AND r.id = ?`)
      .get(request.params.id, request.params.reqId) as unknown as RequirementRow | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Requirement not found' });
    }

    const draft = getDraftPair(app.db, 'requirement_prd', row.id);
    const milestones = listMilestones(app.db, {
      projectId: row.project_id,
      entityType: 'requirement_prd',
      entityId: row.id
    });
    const pages = app.db
      .prepare(`${PAGE_SELECT} WHERE pg.requirement_id = ? ORDER BY pg.sort_order ASC, pg.created_at ASC`)
      .all(row.id) as unknown as PageRow[];

    const entries = loadPageEntriesForProject(row.project_id);
    return {
      ...mapRequirementRow(row),
      draft,
      milestones,
      pages: pages.map(pg => mapPageRow(pg, entries(pg.id)))
    };
  });

  app.patch<{
    Params: { id: string; reqId: string };
    Body: {
      title?: string;
      endpointId?: string | null;
      endpointIds?: string[];
      status?: RequirementStatus;
      reviewStatus?: string;
      priority?: 'p0' | 'p1' | 'p2';
      docMode?: 'prd' | 'quick_spec';
      summary?: string;
      jtbdJson?: string | null;
    };
  }>('/api/projects/:id/requirements/:reqId', async (request, reply) => {
    const existing = app.db
      .prepare(
        'SELECT id, project_id, code, title, status, review_status FROM requirements WHERE project_id = ? AND id = ? AND deleted_at IS NULL'
      )
      .get(request.params.id, request.params.reqId) as RequirementPatchTarget | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Requirement not found' });
    }
    return commandReply(reply, () => {
      updateRequirement(app.db, existing, request.body ?? {}, { source: 'rest', actor: 'pm' });
      const row = app.db.prepare(`${REQUIREMENT_SELECT} WHERE r.id = ?`).get(existing.id) as unknown as RequirementRow;
      return mapRequirementRow(row) satisfies RequirementResponse;
    });
  });

  // Flat resource aliases for frontend convenience (resolves project_id from requirement)
  app.patch<{
    Params: { reqId: string };
    Body: {
      title?: string;
      endpointId?: string | null;
      endpointIds?: string[];
      status?: RequirementStatus;
      reviewStatus?: string;
      priority?: string;
      docMode?: 'prd' | 'quick_spec';
      summary?: string;
      jtbdJson?: string | null;
    };
  }>('/api/requirements/:reqId', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, code, title, status, review_status FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.reqId) as RequirementPatchTarget | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Requirement not found' });
    }
    return commandReply(reply, () => {
      updateRequirement(app.db, existing, request.body ?? {}, { source: 'rest', actor: 'pm' });
      const row = app.db.prepare(`${REQUIREMENT_SELECT} WHERE r.id = ?`).get(existing.id) as unknown as RequirementRow;
      return mapRequirementRow(row) satisfies RequirementResponse;
    });
  });

  registerPageRoutes(app, { assetsRootDir, loadPageEntriesForProject });

  // v2.7.14: DELETE /api/requirements/:id moves to the trash (see ./trash.ts).
  registerRequirementTrashRoutes(app);

  // ── Requirement Context Page References (v2.4.0: reference existing pages without duplicating) ──
  app.get<{ Params: { reqId: string } }>('/api/requirements/:reqId/page-refs', async (request, reply) => {
    const req = app.db
      .prepare('SELECT id, project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.reqId) as { id: string; project_id: string } | undefined;
    if (!req) {
      return reply.code(404).send({ error: 'Requirement not found' });
    }
    const rows = app.db
      .prepare(
        `SELECT r.id, r.project_id, r.requirement_id, r.page_id, r.role, r.note, r.sort_order, r.created_at,
                p.code AS page_code, p.base_code AS page_base_code, p.version_num AS page_version_num,
                p.legacy_code AS page_legacy_code, p.title AS page_title, p.endpoint_id AS page_endpoint_id,
                p.requirement_id AS page_requirement_id, p.menu_path AS page_menu_path,
                p.confirmed_version AS page_confirmed_version, p.review_status AS page_review_status,
                e.name AS endpoint_name, e.kind AS endpoint_kind
         FROM requirement_page_refs r
         JOIN pages p ON p.id = r.page_id AND p.deleted_at IS NULL
         LEFT JOIN endpoints e ON e.id = p.endpoint_id
         WHERE r.requirement_id = ?
         ORDER BY r.sort_order ASC, r.created_at ASC`
      )
      .all(req.id) as Array<Record<string, unknown>>;

    return {
      refs: rows.map(r => ({
        id: String(r.id),
        projectId: String(r.project_id),
        requirementId: String(r.requirement_id),
        pageId: String(r.page_id),
        role: r.role === 'reference' ? 'reference' : 'context',
        note: String(r.note ?? ''),
        sortOrder: Number(r.sort_order ?? 0),
        createdAt: String(r.created_at),
        page: {
          id: String(r.page_id),
          code: String(r.page_code ?? ''),
          baseCode: String(r.page_base_code ?? ''),
          versionNum: Number(r.page_version_num ?? 1),
          legacyCode: String(r.page_legacy_code ?? ''),
          title: String(r.page_title ?? ''),
          endpointId: (r.page_endpoint_id as string | null) ?? null,
          endpointName: (r.endpoint_name as string | null) ?? null,
          endpointKind: (r.endpoint_kind as string | null) ?? null,
          requirementId: String(r.page_requirement_id ?? ''),
          menuPath: String(r.page_menu_path ?? ''),
          confirmedVersion: Number(r.page_confirmed_version ?? 0),
          reviewStatus: String(r.page_review_status ?? 'draft')
        }
      }))
    } satisfies RequirementPageRefsResponse;
  });

  app.post<{
    Params: { reqId: string };
    Body: { pageId?: string; role?: 'context' | 'reference'; note?: string; sortOrder?: number };
  }>('/api/requirements/:reqId/page-refs', async (request, reply) => {
    const req = app.db
      .prepare('SELECT id, project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.reqId) as { id: string; project_id: string } | undefined;
    if (!req) {
      return reply.code(404).send({ error: 'Requirement not found' });
    }
    const body = request.body ?? {};
    const pageId = String(body.pageId ?? '').trim();
    if (!pageId) {
      return reply.code(400).send({ error: 'pageId is required' });
    }
    const page = app.db
      .prepare('SELECT id, project_id, requirement_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(pageId, req.project_id) as { id: string; project_id: string; requirement_id: string } | undefined;
    if (!page) {
      return reply.code(404).send({ error: 'Target page not found in this project' });
    }
    if (page.requirement_id === req.id) {
      return reply.code(400).send({ error: '该页面已属于当前需求，无需重复引用' });
    }
    const role = body.role === 'reference' ? 'reference' : 'context';
    const note = String(body.note ?? '').trim();
    const sortOrder = typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder) ? Math.round(body.sortOrder) : 0;
    const id = createId('rpref');
    const ts = nowIso();

    app.db
      .prepare(
        `INSERT INTO requirement_page_refs (id, project_id, requirement_id, page_id, role, note, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(requirement_id, page_id) DO UPDATE SET role = excluded.role, note = excluded.note, sort_order = excluded.sort_order`
      )
      .run(id, req.project_id, req.id, pageId, role, note, sortOrder, ts);

    const saved = app.db
      .prepare('SELECT id, project_id, requirement_id, page_id, role, note, sort_order, created_at FROM requirement_page_refs WHERE requirement_id = ? AND page_id = ?')
      .get(req.id, pageId) as Record<string, unknown>;

    return reply.code(201).send({
      ref: {
        id: String(saved.id),
        projectId: String(saved.project_id),
        requirementId: String(saved.requirement_id),
        pageId: String(saved.page_id),
        role: saved.role === 'reference' ? 'reference' : 'context',
        note: String(saved.note ?? ''),
        sortOrder: Number(saved.sort_order ?? 0),
        createdAt: String(saved.created_at)
      }
    } satisfies RequirementPageRefCreateResponse);
  });

  app.delete<{ Params: { reqId: string; refId: string } }>(
    '/api/requirements/:reqId/page-refs/:refId',
    async (request, reply) => {
      const result = app.db
        .prepare('DELETE FROM requirement_page_refs WHERE id = ? AND requirement_id = ?')
        .run(request.params.refId, request.params.reqId);
      if (result.changes === 0) {
        return reply.code(404).send({ error: 'Page reference not found' });
      }
      return { ok: true, id: request.params.refId } satisfies OkIdResponse;
    }
  );
}
