import { projectScopeSql } from '../auth/project-scope.js';
import type { FastifyInstance } from 'fastify';
import { isTaskRuleScene, type TaskRuleScene } from '@persim/shared';
import type { KnowledgeRuleOkResponse, KnowledgeRuleResponse, KnowledgeRulesListResponse, OkResponse, PurgeDisabledResponse, RuleVersionsListResponse } from '@persim/shared';
import { requestHost, requestOrigin, requestProto } from '../../utils/request-origin.js';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor, type ActorSource } from '../../utils/actor.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import {
  isBuiltinKnowledgeRule,
  type AuditLogRow,
  BUILTIN_KNOWLEDGE_RULES,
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

import { previewTaskRules } from './task-rules.js';

export async function registerKnowledgeRuleRoutes(app: FastifyInstance): Promise<void> {
  // ── 1. Central Knowledge Rules ──────────────────────────────────────────────
  const seedTs = nowIso();
  const seedRuleStmt = app.db.prepare(
    `INSERT OR IGNORE INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at, rule_scene)
     VALUES (?, NULL, 'global', ?, ?, ?, 1, ?, ?)`
  );
  for (const seed of BUILTIN_KNOWLEDGE_RULES) {
    const res = seedRuleStmt.run(seed.id, seed.category, seed.title, seed.content, seedTs, seed.scene ?? null);
    if (Number(res.changes ?? 0) > 0) {
      snapshotRuleVersion(
        app.db,
        { id: seed.id, title: seed.title, content: seed.content, category: seed.category },
        '内置 v2.7.1 基线初始化',
        'system'
      );
    } else if (seed.id === 'knw_builtin_v271_endpoint_delivery') {
      const row = app.db.prepare('SELECT * FROM knowledge_rules WHERE id=?').get(seed.id) as unknown as KnowledgeRuleRow;
      if (sha256(row.content) === '8247db1d6819a479ab1f0d70443b8a4c2357be4e37ba76cfcd9ad95f6e6f89d6') {
        runTransaction(app.db, () => {
          ensureBaselineRuleVersion(app.db, row, 'system');
          app.db.prepare('UPDATE knowledge_rules SET content=?, updated_at=? WHERE id=?').run(seed.content, seedTs, row.id);
          snapshotRuleVersion(app.db, { ...row, content: seed.content }, '更新端视口和 MCP 引用说明', 'system');
        });
      }
    }
  }

  const projectExists = (id: string) => Boolean(app.db.prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL').get(id));
  app.get<{ Params: { id: string }; Querystring: { scene?: string } }>('/api/projects/:id/task-rules', async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: 'Project not found' });
    const scene = request.query.scene;
    if (scene !== undefined && !isTaskRuleScene(scene)) return reply.code(400).send({ error: '未知的规则场景' });
    return previewTaskRules(app.db, request.params.id, scene ?? null);
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/rule-overrides', async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: 'Project not found' });
    const rows = app.db.prepare('SELECT rule_id AS ruleId, enabled, content FROM project_rule_overrides WHERE project_id = ?')
      .all(request.params.id);
    return { overrides: rows.map(r => ({ ...r, enabled: Boolean(r.enabled) })) };
  });
  app.put<{ Params: { id: string; ruleId: string }; Body: { enabled?: boolean; content?: string | null } }>(
    '/api/projects/:id/rule-overrides/:ruleId', async (request, reply) => {
      const { id, ruleId } = request.params;
      if (!projectExists(id) || !isBuiltinKnowledgeRule(ruleId)) return reply.code(404).send({ error: '项目或内置规则不存在' });
      const { enabled, content } = request.body ?? {};
      if (typeof enabled !== 'boolean' || (content != null && (typeof content !== 'string' || !content.trim()))) {
        return reply.code(400).send({ error: '请提供启用状态及有效的覆盖正文' });
      }
      runTransaction(app.db, () => {
        if (enabled && content == null) {
          app.db.prepare('DELETE FROM project_rule_overrides WHERE project_id=? AND rule_id=?').run(id, ruleId);
        } else {
          app.db.prepare(`INSERT INTO project_rule_overrides(project_id, rule_id, enabled, content) VALUES (?,?,?,?)
            ON CONFLICT(project_id,rule_id) DO UPDATE SET enabled=excluded.enabled, content=excluded.content`)
            .run(id, ruleId, Number(enabled), content?.trim() ?? null);
        }
        logAudit(app.db, { projectId: id, actor: workbenchActor(request), action: 'knowledge_rule.project_override',
          entityType: 'knowledge_rule', entityId: ruleId, payload: { enabled, customized: content != null } });
      });
      return { ok: true };
    });

  app.get<{
    Querystring: {
      category?: string;
      q?: string;
      scope?: string;
      projectId?: string;
    };
  }>('/api/knowledge/rules', async request => {
    const access = projectScopeSql(request.workbenchProjectScope, 'r.project_id', true);
    const where = [access.sql];
    const params = [...access.params];

    const category = request.query?.category?.trim();
    if (category && (VALID_CATEGORIES as string[]).includes(category)) {
      where.push('r.category = ?');
      params.push(category);
    }

    const scope = request.query?.scope?.trim();
    if (scope && (VALID_SCOPES as string[]).includes(scope)) {
      where.push('r.scope = ?');
      params.push(scope);
    }

    const projectId = request.query?.projectId?.trim();
    if (projectId) {
      where.push('r.project_id = ?');
      params.push(projectId);
    }

    const q = request.query?.q?.trim();
    if (q) {
      const pattern = `%${q}%`;
      where.push('(r.title LIKE ? OR r.content LIKE ?)');
      params.push(pattern, pattern);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = app.db
      .prepare(
        `SELECT r.id, r.project_id, r.scope, r.category, r.title, r.content, r.enabled,
                r.rule_scene, r.enforced_by_guard_id, g.code AS enforced_guard_code, r.updated_at
         FROM knowledge_rules r
         LEFT JOIN custom_lint_guards g ON g.id = r.enforced_by_guard_id AND g.enabled = 1
         ${whereClause}
         ORDER BY r.updated_at DESC, r.id DESC`
      )
      .all(...params) as unknown as KnowledgeRuleRow[];

    return { rules: rows.map(mapRuleRow) } satisfies KnowledgeRulesListResponse;
  });

  app.post<{
    Body: {
      category?: KnowledgeCategory;
      title?: string;
      content?: string;
      scope?: KnowledgeScope;
      projectId?: string | null;
      scene?: TaskRuleScene | null;
      enabled?: boolean;
      changeNote?: string;
      reason?: string;
      changedBy?: string;
    };
  }>('/api/knowledge/rules', async (request, reply) => {
    const body = request.body ?? {};
    if (body.scene != null && !isTaskRuleScene(body.scene)) return reply.code(400).send({ error: '未知的规则场景' });
    const content = String(body.content ?? '').trim();
    const title = String(body.title ?? '').trim() || Array.from(content.split('\n')[0] ?? '').slice(0, 48).join('');
    if (!title) {
      return reply.code(400).send({ error: 'Rule title is required' });
    }
    if (!content) {
      return reply.code(400).send({ error: 'Rule content is required' });
    }

    const category: KnowledgeCategory =
      body.category && VALID_CATEGORIES.includes(body.category) ? body.category : 'rule';
    const projectId =
      typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : null;

    if (projectId) {
      const proj = app.db
        .prepare('SELECT id FROM projects WHERE id = ?')
        .get(projectId) as { id: string } | undefined;
      if (!proj) {
        return reply.code(404).send({ error: 'Project not found' });
      }
    }

    const scope: KnowledgeScope =
      body.scope && VALID_SCOPES.includes(body.scope)
        ? body.scope
        : projectId
          ? 'project'
          : 'global';
    if ((scope === 'project') !== Boolean(projectId)) return reply.code(400).send({ error: '规则范围与项目不匹配' });
    const enabled = body.enabled === undefined ? 1 : body.enabled ? 1 : 0;
    const changeNote = String(body.changeNote ?? body.reason ?? '初始创建').trim() || '初始创建';
    const changedBy = workbenchActor(request, body.changedBy);

    const id = createId('knw');
    const ts = nowIso();

    const snapshotVersion = runTransaction(app.db, () => {
      app.db
        .prepare(
          `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at, rule_scene)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, projectId, scope, category, title, content, enabled, ts, body.scene ?? null);

      return snapshotRuleVersion(
        app.db,
        { id, title, content, category },
        changeNote,
        changedBy
      );
    });

    logAudit(app.db, {
      projectId,
      actor: changedBy,
      action: 'knowledge_rule.create',
      entityType: 'knowledge_rule',
      entityId: id,
      payload: { category, scope, title, snapshotVersion }
    });

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(id) as unknown as KnowledgeRuleRow;
    return reply.code(201).send({ rule: mapRuleRow(row) } satisfies KnowledgeRuleResponse);
  });

  const handlePatchKnowledgeRule = async (
    request: ActorSource & {
      params: { id: string };
      body: {
        scene?: TaskRuleScene | null;
        category?: KnowledgeCategory;
        title?: string;
        content?: string;
        enabled?: boolean;
        reason?: string;
        changeNote?: string;
        changedBy?: string;
      };
    },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const existing = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as unknown as KnowledgeRuleRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | number | null> = [];

    if (body.scene !== undefined) {
      if (body.scene !== null && !isTaskRuleScene(body.scene)) return reply.code(400).send({ error: '未知的规则场景' });
      updates.push('rule_scene = ?');
      params.push(body.scene);
    }

    const nextCategory =
      body.category && VALID_CATEGORIES.includes(body.category)
        ? body.category
        : existing.category;
    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title;
    const nextContent =
      typeof body.content === 'string' && body.content.trim()
        ? body.content.trim()
        : existing.content;

    if (body.category && VALID_CATEGORIES.includes(body.category)) {
      updates.push('category = ?');
      params.push(body.category);
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim());
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.enabled === 'boolean') {
      updates.push('enabled = ?');
      params.push(body.enabled ? 1 : 0);
    }

    const contentChanged =
      nextCategory !== existing.category ||
      nextTitle !== existing.title ||
      nextContent !== existing.content;

    if (updates.length > 0) {
      const changeNote =
        String(body.changeNote ?? body.reason ?? '更新规则内容').trim() || '更新规则内容';
      const changedBy = workbenchActor(request, body.changedBy);

      const snapshotVersion = runTransaction(app.db, () => {
        let ver: number | undefined;
        if (contentChanged) {
          ensureBaselineRuleVersion(app.db, existing, changedBy);
        }

        updates.push('updated_at = ?');
        params.push(nowIso());
        params.push(existing.id);
        app.db
          .prepare(`UPDATE knowledge_rules SET ${updates.join(', ')} WHERE id = ?`)
          .run(...params);

        if (contentChanged) {
          ver = snapshotRuleVersion(
            app.db,
            { id: existing.id, title: nextTitle, content: nextContent, category: nextCategory },
            changeNote,
            changedBy
          );
        }
        return ver;
      });

      logAudit(app.db, {
        projectId: existing.project_id,
        actor: changedBy,
        action: 'knowledge_rule.update',
        entityType: 'knowledge_rule',
        entityId: existing.id,
        payload: snapshotVersion !== undefined ? { snapshotVersion } : {}
      });
    }

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(existing.id) as unknown as KnowledgeRuleRow;
    return { rule: mapRuleRow(row) } satisfies KnowledgeRuleResponse;
  };

  app.patch<{
    Params: { id: string };
    Body: {
      category?: KnowledgeCategory;
      title?: string;
      content?: string;
      enabled?: boolean;
      reason?: string;
      changeNote?: string;
      changedBy?: string;
    };
  }>('/api/knowledge/rules/:id', handlePatchKnowledgeRule);

  app.patch<{
    Params: { id: string };
    Body: {
      category?: KnowledgeCategory;
      title?: string;
      content?: string;
      enabled?: boolean;
      reason?: string;
      changeNote?: string;
      changedBy?: string;
    };
  }>('/api/knowledge-rules/:id', handlePatchKnowledgeRule);

  const handleListRuleVersions = async (
    request: { params: { id: string } },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const existing = app.db
      .prepare('SELECT id FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    const rows = app.db
      .prepare(
        `SELECT id, rule_id, version, title, content, category, reason, change_note, changed_by, created_at
         FROM rule_versions
         WHERE rule_id = ?
         ORDER BY version DESC`
      )
      .all(existing.id) as unknown as RuleVersionRow[];

    return { versions: rows.map(mapRuleVersionRow) } satisfies RuleVersionsListResponse;
  };

  app.get<{ Params: { id: string } }>('/api/knowledge/rules/:id/versions', handleListRuleVersions);
  app.get<{ Params: { id: string } }>('/api/knowledge-rules/:id/versions', handleListRuleVersions);

  const handleRollbackRule = async (
    request: ActorSource & {
      params: { id: string };
      body: { version?: number; reason?: string; changeNote?: string; changedBy?: string };
    },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const existing = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as unknown as KnowledgeRuleRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    const body = request.body ?? {};
    const targetVersion = Number(body.version);
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      return reply.code(400).send({ error: 'Valid target version is required' });
    }

    const target = app.db
      .prepare(
        `SELECT id, rule_id, version, title, content, category, reason, change_note, changed_by, created_at
         FROM rule_versions
         WHERE rule_id = ? AND version = ?`
      )
      .get(existing.id, targetVersion) as unknown as RuleVersionRow | undefined;
    if (!target) {
      return reply.code(404).send({ error: 'Rule version not found' });
    }

    const reason =
      typeof (body.changeNote ?? body.reason) === 'string' &&
      String(body.changeNote ?? body.reason).trim()
        ? String(body.changeNote ?? body.reason).trim()
        : `Rollback to v${targetVersion}`;
    const changedBy = workbenchActor(request, body.changedBy);

    const restoredCategory: KnowledgeCategory = (VALID_CATEGORIES as string[]).includes(
      target.category
    )
      ? (target.category as KnowledgeCategory)
      : existing.category;

    const snapshotVersion = runTransaction(app.db, () => {
      const latest = app.db
        .prepare('SELECT title, content, category FROM rule_versions WHERE rule_id = ? ORDER BY version DESC LIMIT 1')
        .get(existing.id) as { title: string; content: string; category: string } | undefined;
      if (
        !latest ||
        latest.title !== existing.title ||
        latest.content !== existing.content ||
        latest.category !== existing.category
      ) {
        snapshotRuleVersion(app.db, existing, '回滚前状态快照', changedBy);
      }

      app.db
        .prepare(
          `UPDATE knowledge_rules
           SET title = ?, content = ?, category = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(target.title, target.content, restoredCategory, nowIso(), existing.id);

      return snapshotRuleVersion(
        app.db,
        { id: existing.id, title: target.title, content: target.content, category: restoredCategory },
        reason,
        changedBy
      );
    });

    logAudit(app.db, {
      projectId: existing.project_id,
      actor: changedBy,
      action: 'knowledge_rule.rollback',
      entityType: 'knowledge_rule',
      entityId: existing.id,
      payload: { targetVersion, snapshotVersion, reason }
    });

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(existing.id) as unknown as KnowledgeRuleRow;
    return { ok: true, rule: mapRuleRow(row) } satisfies KnowledgeRuleOkResponse;
  };

  app.post<{
    Params: { id: string };
    Body: { version?: number; reason?: string; changeNote?: string; changedBy?: string };
  }>('/api/knowledge/rules/:id/rollback', handleRollbackRule);

  app.post<{
    Params: { id: string };
    Body: { version?: number; reason?: string; changeNote?: string; changedBy?: string };
  }>('/api/knowledge-rules/:id/rollback', handleRollbackRule);

  const handleResetBuiltinRule = async (
    request: ActorSource & { params: { id: string }; body?: { changedBy?: string } },
    reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
  ) => {
    const builtin = BUILTIN_KNOWLEDGE_RULES.find(r => r.id === request.params.id);
    if (!builtin) {
      return reply.code(404).send({ error: 'Built-in knowledge rule not found' });
    }
    const changedBy = workbenchActor(request, request.body?.changedBy);
    const ts = nowIso();

    const snapshotVersion = runTransaction(app.db, () => {
      const existing = app.db
        .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
        .get(builtin.id) as unknown as KnowledgeRuleRow | undefined;
      if (existing) {
        ensureBaselineRuleVersion(app.db, existing, changedBy);
        app.db
          .prepare(
            `UPDATE knowledge_rules
             SET category = ?, title = ?, content = ?, enabled = 1, updated_at = ?
             WHERE id = ?`
          )
          .run(builtin.category, builtin.title, builtin.content, ts, builtin.id);
      } else {
        app.db
          .prepare(
            `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at)
             VALUES (?, NULL, 'global', ?, ?, ?, 1, ?)`
          )
          .run(builtin.id, builtin.category, builtin.title, builtin.content, ts);
      }

      return snapshotRuleVersion(
        app.db,
        { id: builtin.id, title: builtin.title, content: builtin.content, category: builtin.category },
        '重置为内置 v2.7.1 标准基线',
        changedBy
      );
    });

    logAudit(app.db, {
      actor: changedBy,
      action: 'knowledge_rule.reset',
      entityType: 'knowledge_rule',
      entityId: builtin.id,
      payload: { snapshotVersion }
    });

    const row = app.db
      .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
      .get(builtin.id) as unknown as KnowledgeRuleRow;
    return { ok: true, rule: mapRuleRow(row) } satisfies KnowledgeRuleOkResponse;
  };

  app.post<{ Params: { id: string }; Body?: { changedBy?: string } }>(
    '/api/knowledge/rules/:id/reset',
    handleResetBuiltinRule
  );

  const handleResetAllBuiltinRules = async (request: ActorSource & { body?: { changedBy?: string } }) => {
    const changedBy = workbenchActor(request, request.body?.changedBy);
    const ts = nowIso();
    const resetIds: string[] = [];

    runTransaction(app.db, () => {
      for (const builtin of BUILTIN_KNOWLEDGE_RULES) {
        const existing = app.db
          .prepare('SELECT * FROM knowledge_rules WHERE id = ?')
          .get(builtin.id) as unknown as KnowledgeRuleRow | undefined;
        if (existing) {
          ensureBaselineRuleVersion(app.db, existing, changedBy);
          app.db
            .prepare(
              `UPDATE knowledge_rules
               SET category = ?, title = ?, content = ?, enabled = 1, updated_at = ?
               WHERE id = ?`
            )
            .run(builtin.category, builtin.title, builtin.content, ts, builtin.id);
        } else {
          app.db
            .prepare(
              `INSERT INTO knowledge_rules (id, project_id, scope, category, title, content, enabled, updated_at)
               VALUES (?, NULL, 'global', ?, ?, ?, 1, ?)`
            )
            .run(builtin.id, builtin.category, builtin.title, builtin.content, ts);
        }
        snapshotRuleVersion(
          app.db,
          { id: builtin.id, title: builtin.title, content: builtin.content, category: builtin.category },
          '重置为内置 v2.7.1 标准基线',
          changedBy
        );
        resetIds.push(builtin.id);
      }
    });

    logAudit(app.db, {
      actor: changedBy,
      action: 'knowledge_rule.reset_builtins',
      entityType: 'knowledge_rule',
      entityId: 'builtins',
      payload: { count: resetIds.length, resetIds }
    });

    return { ok: true, resetCount: resetIds.length, resetIds };
  };

  app.post<{ Body?: { changedBy?: string } }>('/api/knowledge/rules/reset-builtins', handleResetAllBuiltinRules);
  app.post<{ Body?: { changedBy?: string } }>('/api/knowledge/reset-builtins', handleResetAllBuiltinRules);

  const handlePurgeDisabledRules = async (request: { workbenchProjectScope?: Set<string>; body?: { projectId?: string | null } }) => {
    const projectId =
      typeof request.body?.projectId === 'string' && request.body.projectId.trim()
        ? request.body.projectId.trim()
        : null;

    const access = projectScopeSql(request.workbenchProjectScope, 'project_id');
    const builtinIds = JSON.stringify(BUILTIN_KNOWLEDGE_RULES.map(r => r.id));
    const deletedCount = runTransaction(app.db, () => {
      const res = projectId
        ? app.db.prepare('DELETE FROM knowledge_rules WHERE enabled = 0 AND project_id = ? AND id NOT IN (SELECT value FROM json_each(?))').run(projectId, builtinIds)
        : app.db.prepare(`DELETE FROM knowledge_rules WHERE enabled = 0 AND ${access.sql} AND id NOT IN (SELECT value FROM json_each(?))`).run(...access.params, builtinIds);
      return Number(res.changes ?? 0);
    });

    logAudit(app.db, {
      projectId,
      action: 'knowledge_rule.purge_disabled',
      entityType: 'knowledge_rule',
      entityId: projectId ?? 'global',
      payload: { deletedCount }
    });

    return { ok: true, deletedCount } satisfies PurgeDisabledResponse;
  };

  app.post<{ Body?: { projectId?: string | null } }>('/api/knowledge/purge-disabled', handlePurgeDisabledRules);
  app.post<{ Body?: { projectId?: string | null } }>('/api/knowledge/rules/purge-disabled', handlePurgeDisabledRules);

  app.delete<{ Params: { id: string } }>('/api/knowledge/rules/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title FROM knowledge_rules WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string | null; title: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Knowledge rule not found' });
    }

    if (BUILTIN_KNOWLEDGE_RULES.some(rule => rule.id === existing.id)) {
      return reply.code(409).send({ error: '内置规则可停用，停用状态跨重启保留' });
    }
    app.db.prepare('DELETE FROM knowledge_rules WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      projectId: existing.project_id,
      action: 'knowledge_rule.delete',
      entityType: 'knowledge_rule',
      entityId: existing.id,
      payload: { title: existing.title }
    });
    return { ok: true } satisfies OkResponse;
  });
}
