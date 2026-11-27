import type { FastifyInstance } from 'fastify';
import type { ProjectVersionDeleteResponse, ProjectVersionResponse, ProjectVersionsListResponse } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import {
  getDefaultProjectStatus,
  isValidProjectStatus
} from '../project-config/status-config.js';

export const VALID_VERSION_STATUSES = [
  'planning',
  'in_progress',
  'ready',
  'published',
  'done',
  'deprecated'
] as const;

export type ProjectVersionStatus = (typeof VALID_VERSION_STATUSES)[number];

interface ProjectVersionRow {
  id: string;
  project_id: string;
  code: string;
  title: string;
  status: string;
  notes: string;
  planned_date: string | null;
  launched_date: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

function resolveProject(app: FastifyInstance, idOrSlug: string): { id: string; slug: string } | undefined {
  return app.db
    .prepare('SELECT id, slug FROM projects WHERE id = ? OR slug = ?')
    .get(idOrSlug, idOrSlug) as { id: string; slug: string } | undefined;
}

export function listProjectVersionsWithBindings(app: FastifyInstance, projectId: string) {
  const rows = app.db
    .prepare(
      `SELECT * FROM project_versions
       WHERE project_id = ?
       ORDER BY sort_order DESC, created_at DESC`
    )
    .all(projectId) as unknown as ProjectVersionRow[];

  const bindings = app.db
    .prepare(
      `SELECT pvr.version_id, pvr.requirement_id
       FROM project_version_requirements pvr
       JOIN project_versions pv ON pv.id = pvr.version_id
       JOIN requirements r ON r.id = pvr.requirement_id AND r.project_id = pv.project_id
       WHERE pv.project_id = ?`
    )
    .all(projectId) as Array<{ version_id: string; requirement_id: string }>;

  const reqsByVersion = new Map<string, string[]>();
  for (const b of bindings) {
    const arr = reqsByVersion.get(b.version_id) ?? [];
    arr.push(b.requirement_id);
    reqsByVersion.set(b.version_id, arr);
  }

  return rows.map(r => ({
    id: r.id,
    projectId: r.project_id,
    code: r.code,
    title: r.title,
    status: r.status,
    notes: r.notes,
    plannedDate: r.planned_date,
    launchedDate: r.launched_date,
    sortOrder: Number(r.sort_order ?? 0),
    requirementIds: reqsByVersion.get(r.id) ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}

function requestedBindings(app: FastifyInstance, projectId: string, input: unknown): string[] {
  if (!Array.isArray(input)) throw Object.assign(new Error('需求绑定必须是数组'), { statusCode: 400 });
  const ids = [...new Set(input.map(id => String(id).trim()))];
  const lookup = app.db.prepare('SELECT 1 FROM requirements WHERE id=? AND project_id=? AND deleted_at IS NULL');
  if (ids.some(id => !lookup.get(id, projectId))) {
    throw Object.assign(new Error('绑定的需求已回收或不属于当前项目，请重新核对'), { statusCode: 409 });
  }
  return ids;
}

export async function registerVersionRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/projects/:id/versions
  app.get<{ Params: { id: string } }>('/api/projects/:id/versions', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return { versions: listProjectVersionsWithBindings(app, project.id) } satisfies ProjectVersionsListResponse;
  });

  // POST /api/projects/:id/versions
  app.post<{
    Params: { id: string };
    Body: {
      code?: string;
      title?: string;
      status?: string;
      notes?: string;
      plannedDate?: string | null;
      launchedDate?: string | null;
      sortOrder?: number;
      requirementIds?: string[];
    };
  }>('/api/projects/:id/versions', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = request.body ?? {};
    const code = String(body.code ?? '').trim();
    const title = String(body.title ?? '').trim();
    if (!code) return reply.code(400).send({ error: '版本号不能为空（如 V1.0.3）' });
    if (!title) return reply.code(400).send({ error: '版本名称不能为空' });

    const status = String(
      body.status ?? getDefaultProjectStatus(app.db, project.id, 'version')
    ).trim();
    if (!isValidProjectStatus(app.db, project.id, 'version', status)) {
      return reply.code(400).send({ error: `无效的版本状态：${status}` });
    }

    const dup = app.db
      .prepare('SELECT id FROM project_versions WHERE project_id = ? AND LOWER(code) = LOWER(?)')
      .get(project.id, code);
    if (dup) {
      return reply.code(409).send({ error: `版本号 ${code} 已存在` });
    }

    const now = nowIso();
    const id = createId('ver');
    const maxSort = app.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM project_versions WHERE project_id = ?')
      .get(project.id) as { m: number };
    const sortOrder = typeof body.sortOrder === 'number' ? body.sortOrder : Number(maxSort.m ?? 0) + 1;
    const reqIds = requestedBindings(app, project.id, body.requirementIds ?? []);

    app.db.exec('BEGIN');
    try {
      app.db
        .prepare(
          `INSERT INTO project_versions
            (id, project_id, code, title, status, notes, planned_date, launched_date, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          project.id,
          code,
          title,
          status,
          String(body.notes ?? ''),
          body.plannedDate ? String(body.plannedDate).trim() : null,
          body.launchedDate ? String(body.launchedDate).trim() : null,
          sortOrder,
          now,
          now
        );

      const bindStmt = app.db.prepare(
        `INSERT OR IGNORE INTO project_version_requirements (version_id, requirement_id)
         SELECT ?, id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
      );
      for (const reqId of reqIds) {
        bindStmt.run(id, reqId, project.id);
      }

      app.db.exec('COMMIT');
    } catch (err) {
      app.db.exec('ROLLBACK');
      throw err;
    }

    const created = listProjectVersionsWithBindings(app, project.id).find(v => v.id === id);
    if (!created) return reply.code(500).send({ error: 'Version not found after save' });
    return reply.code(201).send({ version: created } satisfies ProjectVersionResponse);
  });

  // PATCH /api/projects/:id/versions/:versionId
  app.patch<{
    Params: { id: string; versionId: string };
    Body: {
      code?: string;
      title?: string;
      status?: string;
      notes?: string;
      plannedDate?: string | null;
      launchedDate?: string | null;
      sortOrder?: number;
      requirementIds?: string[];
    };
  }>('/api/projects/:id/versions/:versionId', async (request, reply) => {
    const project = resolveProject(app, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const existing = app.db
      .prepare('SELECT * FROM project_versions WHERE id = ? AND project_id = ?')
      .get(request.params.versionId, project.id) as ProjectVersionRow | undefined;
    if (!existing) return reply.code(404).send({ error: 'Version not found' });

    const body = request.body ?? {};
    const nextCode = body.code !== undefined ? String(body.code).trim() : existing.code;
    const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
    const nextStatus = body.status !== undefined ? String(body.status).trim() : existing.status;
    if (!nextCode) return reply.code(400).send({ error: '版本号不能为空' });
    if (!nextTitle) return reply.code(400).send({ error: '版本名称不能为空' });
    if (!isValidProjectStatus(app.db, project.id, 'version', nextStatus)) {
      return reply.code(400).send({ error: `无效的版本状态：${nextStatus}` });
    }

    const dup = app.db
      .prepare('SELECT id FROM project_versions WHERE project_id = ? AND LOWER(code) = LOWER(?) AND id != ?')
      .get(project.id, nextCode, existing.id);
    if (dup) {
      return reply.code(409).send({ error: `版本号 ${nextCode} 已被占用` });
    }

    const now = nowIso();
    app.db.exec('BEGIN');
    try {
      app.db
        .prepare(
          `UPDATE project_versions
           SET code = ?, title = ?, status = ?, notes = ?, planned_date = ?, launched_date = ?, sort_order = ?, updated_at = ?
           WHERE id = ? AND project_id = ?`
        )
        .run(
          nextCode,
          nextTitle,
          nextStatus,
          body.notes !== undefined ? String(body.notes) : existing.notes,
          body.plannedDate !== undefined ? (body.plannedDate ? String(body.plannedDate).trim() : null) : existing.planned_date,
          body.launchedDate !== undefined ? (body.launchedDate ? String(body.launchedDate).trim() : null) : existing.launched_date,
          typeof body.sortOrder === 'number' ? body.sortOrder : existing.sort_order,
          now,
          existing.id,
          project.id
        );

      if (body.requirementIds !== undefined) {
        const reqIds = requestedBindings(app, project.id, body.requirementIds);
        app.db.prepare('DELETE FROM project_version_requirements WHERE version_id = ?').run(existing.id);
        const bindStmt = app.db.prepare(
          `INSERT OR IGNORE INTO project_version_requirements (version_id, requirement_id)
           SELECT ?, id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL`
        );
        for (const reqId of reqIds) {
          bindStmt.run(existing.id, reqId, project.id);
        }
      }
      app.db.exec('COMMIT');
    } catch (err) {
      app.db.exec('ROLLBACK');
      throw err;
    }

    const updated = listProjectVersionsWithBindings(app, project.id).find(v => v.id === existing.id);
    if (!updated) return reply.code(500).send({ error: 'Version not found after save' });
    return { version: updated } satisfies ProjectVersionResponse;
  });

  // DELETE /api/projects/:id/versions/:versionId
  app.delete<{ Params: { id: string; versionId: string } }>(
    '/api/projects/:id/versions/:versionId',
    async (request, reply) => {
      const project = resolveProject(app, request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const res = app.db
        .prepare('DELETE FROM project_versions WHERE id = ? AND project_id = ?')
        .run(request.params.versionId, project.id);
      if (res.changes === 0) return reply.code(404).send({ error: 'Version not found' });
      return { deleted: true, id: request.params.versionId } satisfies ProjectVersionDeleteResponse;
    }
  );
}
