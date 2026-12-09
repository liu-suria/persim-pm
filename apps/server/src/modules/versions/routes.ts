import { resolveActiveProject, PROJECT_NOT_FOUND, requirementInProject } from '../../utils/primitives.js';
import { registerRolloutRoutes } from './rollouts.js';
import { listProjectVersionsWithBindings, selectVersionSql, type ProjectVersionRow } from './version-query.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { ProjectVersionDeleteResponse, ProjectVersionResponse, ProjectVersionsListResponse } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import {
  getDefaultProjectStatus,
  isValidProjectStatus
} from '../project-config/status-config.js';
import { CommandError } from '../../utils/command.js';


function requestedBindings(app: FastifyInstance, projectId: string, input: unknown): string[] {
  if (!Array.isArray(input)) throw new CommandError('需求绑定必须是数组', 400);
  const ids = [...new Set(input.map(id => String(id).trim()))];
  if (ids.some(id => !requirementInProject(app.db, projectId, id))) {
    throw new CommandError('绑定的需求已回收或不属于当前项目，请重新核对', 409);
  }
  return ids;
}

// A manually reported date has neither a confirmed release instant nor evidence.
function setReportedDate(db: DatabaseSync, project: string, version: string, date: string | null, now: string) {
  if (date !== null && typeof date !== 'string') throw new CommandError('上线日期须为字符串', 400);
  db.prepare("DELETE FROM version_rollouts WHERE version_id=? AND kind='reported'").run(version);
  if (!date?.trim()) return;
  const id = createId('rollout');
  db.prepare(`INSERT INTO version_rollouts (id,project_id,version_id,kind,fingerprint,released_at,
    local_date,coverage,evidence,requirements_json,recorded_by,recorded_at)
    VALUES (?,?,?,'reported',?,'',?,'','','[]','',?)`).run(id, project, version, id, date.trim(), now);
}

export async function registerVersionRoutes(app: FastifyInstance): Promise<void> {
  registerRolloutRoutes(app);
  // GET /api/projects/:id/versions
  app.get<{ Params: { id: string } }>('/api/projects/:id/versions', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    return { versions: listProjectVersionsWithBindings(app.db, project.id) } satisfies ProjectVersionsListResponse;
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
      syncDraftRequirements?: boolean;
    };
  }>('/api/projects/:id/versions', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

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
            (id, project_id, code, title, status, notes, planned_date, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          project.id,
          code,
          title,
          status,
          String(body.notes ?? ''),
          body.plannedDate ? String(body.plannedDate).trim() : null,
          sortOrder,
          now,
          now
        );

      if (body.launchedDate != null) setReportedDate(app.db, project.id, id, body.launchedDate, now);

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

    const created = listProjectVersionsWithBindings(app.db, project.id).find(v => v.id === id);
    if (!created) return reply.code(500).send({ error: '保存后未找到该版本' });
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
      syncDraftRequirements?: boolean;
    };
  }>('/api/projects/:id/versions/:versionId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const existing = app.db
      .prepare(`${selectVersionSql} WHERE id = ? AND project_id = ?`)
      .get(request.params.versionId, project.id) as ProjectVersionRow | undefined;
    if (!existing) return reply.code(404).send({ error: '版本不存在' });

    const body = request.body ?? {};
    const changeDate = body.launchedDate !== undefined && body.launchedDate !== existing.launchedDate;
    if (changeDate &&
        app.db.prepare("SELECT 1 FROM version_rollouts WHERE version_id=? AND kind='confirmed'").get(existing.id)) {
      return reply.code(409).send({ error: '上线日期按已确认的最早发布批次计算' });
    }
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
    let draftRequirementCodes: string[] = [];
    app.db.exec('BEGIN');
    try {
      app.db
        .prepare(
          `UPDATE project_versions
           SET code = ?, title = ?, status = ?, notes = ?, planned_date = ?, sort_order = ?, updated_at = ?
           WHERE id = ? AND project_id = ?`
        )
        .run(
          nextCode,
          nextTitle,
          nextStatus,
          body.notes !== undefined ? String(body.notes) : existing.notes,
          body.plannedDate !== undefined ? (body.plannedDate ? String(body.plannedDate).trim() : null) : existing.planned_date,
          typeof body.sortOrder === 'number' ? body.sortOrder : existing.sort_order,
          now,
          existing.id,
          project.id
        );

      if (changeDate) setReportedDate(app.db, project.id, existing.id, body.launchedDate ?? null, now);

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

      if (nextStatus === 'published') {
        const draftRows = app.db
          .prepare(
            `SELECT r.id, r.code
             FROM requirements r
             INNER JOIN project_version_requirements pvr ON pvr.requirement_id = r.id
             WHERE pvr.version_id = ? AND r.project_id = ? AND r.deleted_at IS NULL AND r.status = 'draft'
             ORDER BY r.code ASC`
          )
          .all(existing.id, project.id) as Array<{ id: string; code: string }>;

        if (draftRows.length > 0 && body.syncDraftRequirements === true) {
          const promoteStmt = app.db.prepare(
            `UPDATE requirements
             SET status = 'shipped',
                 review_status = CASE WHEN review_status IN ('draft', 'organizing', 'designing') THEN 'done' ELSE review_status END,
                 updated_at = ?
             WHERE id = ? AND project_id = ? AND status = 'draft'`
          );
          for (const row of draftRows) {
            promoteStmt.run(now, row.id, project.id);
          }
          draftRequirementCodes = [];
        } else {
          draftRequirementCodes = draftRows.map(r => r.code);
        }
      }

      app.db.exec('COMMIT');
    } catch (err) {
      app.db.exec('ROLLBACK');
      throw err;
    }

    const updated = listProjectVersionsWithBindings(app.db, project.id).find(v => v.id === existing.id);
    if (!updated) return reply.code(500).send({ error: '保存后未找到该版本' });
    return {
      version: updated,
      ...(draftRequirementCodes.length > 0 ? { draftRequirementCodes } : {}),
    } satisfies ProjectVersionResponse;
  });

  // DELETE /api/projects/:id/versions/:versionId
  app.delete<{ Params: { id: string; versionId: string } }>(
    '/api/projects/:id/versions/:versionId',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      if (app.db.prepare("SELECT 1 FROM version_rollouts WHERE project_id=? AND version_id=? AND kind='confirmed'").get(project.id, request.params.versionId)) {
        return reply.code(409).send({ error: '该版本已有实际发布凭据，请保留版本和发布历史' });
      }
      const res = app.db
        .prepare('DELETE FROM project_versions WHERE id = ? AND project_id = ?')
        .run(request.params.versionId, project.id);
      if (res.changes === 0) return reply.code(404).send({ error: '版本不存在' });
      return { deleted: true, id: request.params.versionId } satisfies ProjectVersionDeleteResponse;
    }
  );
}
