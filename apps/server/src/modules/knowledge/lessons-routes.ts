import { proposeRule } from './rule-review.js';
import { projectScopeSql } from '../auth/project-scope.js';
import type { FastifyInstance } from 'fastify';
import type { LessonAdoptResponse, LessonDismissResponse, LessonResponse, LessonsListResponse } from '@persim/shared';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import {
  type AuditLogRow,
  type IntegrationRow,
  type KnowledgeCategory,
  type KnowledgeRuleRow,
  type KnowledgeScope,
  type LessonStatus,
  type RuleVersionRow,
  SECRET_KEY_PATTERN,
  VALID_CATEGORIES,
  VALID_LESSON_STATUSES,
  VALID_SCOPES,
  type WorkOrderLessonRow,
  buildWorkbenchSkillMarkdown,
  ensureBaselineRuleVersion,
  mapAuditRow,
  mapIntegrationRow,
  mapLessonRow,
  mapRuleRow,
  mapRuleVersionRow,
  maskSecretString,
  maskSecretsDeep,
  pickConfigString,
  preserveMaskedSecrets,
  safeParseObject,
  snapshotRuleVersion,
} from './knowledge-service.js';
import { workbenchActor } from '../../utils/actor.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export async function registerLessonRoutes(app: FastifyInstance): Promise<void> {
  // ── 4. Experience Learning (work_order_lessons → Adopt to Global Rule) ──────

  app.get<{
    Querystring: { status?: string; projectId?: string };
  }>('/api/lessons', async request => {
    const access = projectScopeSql(request.workbenchProjectScope, 'project_id');
    const where = [access.sql];
    const params = [...access.params];

    const status = request.query?.status?.trim();
    if (status && (VALID_LESSON_STATUSES as string[]).includes(status)) {
      where.push('status = ?');
      params.push(status);
    }

    const projectId = request.query?.projectId?.trim();
    if (projectId) {
      where.push('project_id = ?');
      params.push(projectId);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = app.db
      .prepare(
        `SELECT id, project_id, work_order_id, title, summary, category, status, adopted_rule_id, created_by, created_at
         FROM work_order_lessons
         ${whereClause}
         ORDER BY created_at DESC, id DESC`
      )
      .all(...params) as unknown as WorkOrderLessonRow[];

    return { lessons: rows.map(mapLessonRow) } satisfies LessonsListResponse;
  });

  app.post<{
    Body: {
      projectId?: string;
      workOrderId?: string | null;
      title?: string;
      summary?: string;
      category?: string;
      createdBy?: string;
    };
  }>('/api/lessons', async (request, reply) => {
    const body = request.body ?? {};
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const title = String(body.title ?? '').trim();
    const summary = String(body.summary ?? '').trim();

    if (!projectId) {
      return reply.code(400).send({ error: 'projectId is required' });
    }
    if (!title) {
      return reply.code(400).send({ error: 'Lesson title is required' });
    }
    if (!summary) {
      return reply.code(400).send({ error: 'Lesson summary is required' });
    }

    const proj = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(projectId) as { id: string } | undefined;
    if (!proj) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const workOrderId =
      typeof body.workOrderId === 'string' && body.workOrderId.trim()
        ? body.workOrderId.trim()
        : null;
    if (workOrderId) {
      const wo = app.db
        .prepare('SELECT id FROM work_orders WHERE id = ? AND project_id = ?')
        .get(workOrderId, projectId) as { id: string } | undefined;
      if (!wo) {
        return reply.code(404).send({ error: 'Work order not found' });
      }
    }

    const category =
      typeof body.category === 'string' && body.category.trim()
        ? body.category.trim()
        : 'workflow';
    const createdBy = workbenchActor(request, body.createdBy);

    const id = createId('lsn');
    const ts = nowIso();

    app.db
      .prepare(
        `INSERT INTO work_order_lessons
          (id, project_id, work_order_id, title, summary, category, status, adopted_rule_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'candidate', NULL, ?, ?)`
      )
      .run(id, projectId, workOrderId, title, summary, category, createdBy, ts);

    logAudit(app.db, {
      projectId,
      actor: createdBy,
      action: 'lesson.create',
      entityType: 'work_order_lesson',
      entityId: id,
      payload: { workOrderId, title, category }
    });

    const row = app.db
      .prepare('SELECT * FROM work_order_lessons WHERE id = ?')
      .get(id) as unknown as WorkOrderLessonRow;
    return reply.code(201).send({ lesson: mapLessonRow(row) } satisfies LessonResponse);
  });

  app.post<{
    Params: { id: string };
    Body: { category?: KnowledgeCategory; title?: string; content?: string };
  }>('/api/lessons/:id/adopt', async (request, reply) => {
    const body = request.body ?? {};
    const outcome = runTransaction(app.db, () => {
      const lesson = app.db
        .prepare('SELECT * FROM work_order_lessons WHERE id = ?')
        .get(request.params.id) as unknown as WorkOrderLessonRow | undefined;
      if (!lesson) {
        return null;
      }

      if (lesson.status === 'adopted' && lesson.adopted_rule_id) {
        const existingRule = app.db
          .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
          .get(lesson.adopted_rule_id) as unknown as KnowledgeRuleRow | undefined;
        if (existingRule) {
          return {
            lesson,
            rule: existingRule
          };
        }
      }

      const requestedCategory = String(body.category ?? lesson.category ?? '').trim();
      const ruleCategory: KnowledgeCategory = (VALID_CATEGORIES as string[]).includes(
        requestedCategory
      )
        ? (requestedCategory as KnowledgeCategory)
        : 'rule';
      const ruleTitle =
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : lesson.title;
      const ruleContent =
        typeof body.content === 'string' && body.content.trim()
          ? body.content.trim()
          : lesson.summary;

      const ruleId = createId('knw');
      const ts = nowIso();

      app.db
        .prepare(
          `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at, first_public_version)
           VALUES (?, NULL, 'global', ?, ?, ?, ?, ?, ?)`
        )
        .run(ruleId, ruleCategory, ruleTitle, ruleContent, Number(ruleCategory !== 'rule'), ts, ruleCategory === 'rule' ? null : 1);
      if (ruleCategory === 'rule') {
        proposeRule(app.db, { id: ruleId, title: ruleTitle, content: ruleContent, scene: null, projectId: null, scope: 'global' }, workbenchActor(request));
      }

      snapshotRuleVersion(
        app.db,
        { id: ruleId, title: ruleTitle, content: ruleContent, category: ruleCategory },
        `由工单经验采纳创建 (${lesson.id})`,
        lesson.created_by || 'pm'
      );

      app.db
        .prepare(
          `UPDATE work_order_lessons
           SET status = 'adopted', adopted_rule_id = ?
           WHERE id = ?`
        )
        .run(ruleId, lesson.id);

      logAudit(app.db, {
        projectId: lesson.project_id,
        action: 'lesson.adopt',
        entityType: 'work_order_lesson',
        entityId: lesson.id,
        payload: { adoptedRuleId: ruleId, category: ruleCategory, title: ruleTitle }
      });

      const updatedLesson = app.db
        .prepare('SELECT * FROM work_order_lessons WHERE id = ?')
        .get(lesson.id) as unknown as WorkOrderLessonRow;
      const createdRule = app.db
        .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
        .get(ruleId) as unknown as KnowledgeRuleRow;

      return {
        lesson: updatedLesson,
        rule: createdRule
      };
    });

    if (!outcome) {
      return reply.code(404).send({ error: 'Lesson not found' });
    }

    return {
      ok: true,
      lesson: mapLessonRow(outcome.lesson),
      rule: mapRuleRow(outcome.rule)
    } satisfies LessonAdoptResponse;
  });

  app.post<{ Params: { id: string } }>('/api/lessons/:id/dismiss', async (request, reply) => {
    const lesson = app.db
      .prepare('SELECT * FROM work_order_lessons WHERE id = ?')
      .get(request.params.id) as unknown as WorkOrderLessonRow | undefined;
    if (!lesson) {
      return reply.code(404).send({ error: 'Lesson not found' });
    }

    app.db
      .prepare(`UPDATE work_order_lessons SET status = 'dismissed' WHERE id = ?`)
      .run(lesson.id);

    logAudit(app.db, {
      projectId: lesson.project_id,
      action: 'lesson.dismiss',
      entityType: 'work_order_lesson',
      entityId: lesson.id,
      payload: { title: lesson.title }
    });

    const updatedLesson = app.db
      .prepare('SELECT * FROM work_order_lessons WHERE id = ?')
      .get(lesson.id) as unknown as WorkOrderLessonRow;

    return { ok: true, lesson: mapLessonRow(updatedLesson) } satisfies LessonDismissResponse;
  });
}
