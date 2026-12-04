import { CommandError, commandTransaction } from '../../utils/command.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AskFirstPolicyConfig, AskFirstPolicyResponse, LintGuardDryRunResponse, LintGuardResponse, LintGuardsResponse, RiskFlagKey, RoutingPreviewResponse } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { dryRunLintGuard, mapCustomLintGuardRow, scanAndLockGuardBaseline, validateSafeLintRegex } from './lint-guards.js';
import {
  loadAskFirstPolicy,
  recommendModelPersona,
  saveAskFirstPolicy
} from './model-dialects.js';
import { listProjectRiskFlags, projectRiskFlagMeta, sanitizeProjectRiskFlags } from './risk-flags.js';
import { liveProjectSql, projectScopeSql } from '../auth/project-scope.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { isConfigAdmin } from '@persim/shared';

function resolveProjectId(app: FastifyInstance, idOrSlug: string): string | null {
  const row = resolveActiveProject(app.db, idOrSlug);
  return row?.id ?? null;
}

function guardReference(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') throw new CommandError('关联规则和经验必须使用有效的 ID', 400);
  return value.trim() || null;
}

function checkGuardReferences(
  db: FastifyInstance['db'], request: FastifyRequest, projectId: string | null,
  ruleIds: Array<string | null>, lessonId: string | null
) {
  for (const id of new Set(ruleIds)) {
    if (!id) continue;
    const rule = db.prepare('SELECT project_id, scope FROM knowledge_rules WHERE id = ?').get(id);
    if (!rule) throw new CommandError('关联的知识规则不存在', 400);
    if (rule.scope === 'global' && rule.project_id === null) {
      const role = request.workbenchRole;
      if (request.workbenchProjectScope || (role && !isConfigAdmin(role))) {
        throw new CommandError('关联全局知识规则需要全局管理员或产品经理权限', 403);
      }
    } else if (!projectId || rule.project_id !== projectId) {
      throw new CommandError('只能关联本项目的知识规则', 400);
    }
  }
  if (lessonId && !db.prepare('SELECT 1 FROM work_order_lessons WHERE id = ? AND project_id = ?').get(lessonId, projectId)) {
    throw new CommandError('关联的复盘经验不存在或不属于本项目', 400);
  }
}

export async function registerAiGovernanceRoutes(
  app: FastifyInstance,
  options: { dbPath?: string } = {}
): Promise<void> {
  // ── 1. Project work-order policy ──

  app.get<{ Params: { projectId: string } }>(
    '/api/ai-governance/projects/:projectId/policy',
    async (request, reply) => {
      const pid = resolveProjectId(app, request.params.projectId);
      if (!pid) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      return { policy: loadAskFirstPolicy(app.db, pid) } satisfies AskFirstPolicyResponse;
    }
  );

  app.put<{ Params: { projectId: string }; Body: Partial<AskFirstPolicyConfig> }>(
    '/api/ai-governance/projects/:projectId/policy',
    async (request, reply) => {
      const pid = resolveProjectId(app, request.params.projectId);
      if (!pid) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const saved = saveAskFirstPolicy(app.db, pid, request.body ?? {});
      logAudit(app.db, {
        projectId: pid,
        action: 'ai_governance.policy.save',
        entityType: 'project',
        entityId: pid,
        payload: saved as unknown as Record<string, unknown>
      });
      return { policy: saved } satisfies AskFirstPolicyResponse;
    }
  );

  // v2.7.11: model-tier recommendation while a work order / requirement is still being drafted.
  app.post<{
    Params: { projectId: string };
    Body: {
      title?: string;
      goal?: string;
      workflowType?: string;
      riskFlags?: RiskFlagKey[];
      styleProbeMode?: boolean;
      pageCount?: number;
    };
  }>('/api/ai-governance/projects/:projectId/routing-preview', async (request, reply) => {
    const pid = resolveProjectId(app, request.params.projectId);
    if (!pid) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const body = request.body ?? {};
    return {
      recommendation: recommendModelPersona({
        workflowType: body.workflowType ?? 'product',
        phase: 'discovery',
        title: body.title ?? '',
        goal: body.goal ?? '',
        riskFlags: sanitizeProjectRiskFlags(app.db, pid, body.riskFlags),
        pageCount: Number.isFinite(body.pageCount) ? Number(body.pageCount) : 0,
        styleProbeMode: Boolean(body.styleProbeMode),
        riskMeta: projectRiskFlagMeta(app.db, pid)
      }),
      riskFlagOptions: listProjectRiskFlags(app.db, pid)
    } satisfies RoutingPreviewResponse;
  });

  // ── 2. Custom Lint Guards + Debt Ratchet + Lesson/Rule Promotion ──────────────

  app.get<{ Querystring: { projectId?: string } }>(
    '/api/ai-governance/lint-guards',
    async request => {
      const pid = request.query?.projectId
        ? resolveProjectId(app, request.query.projectId) ?? request.query.projectId
        : null;
      // Global guards (project_id NULL) stay visible; project guards are limited to the account's
      // projects in SQL so GET and HEAD share one authorised result.
      const scope = projectScopeSql(request.workbenchProjectScope, 'project_id', true);
      const rows = (
        pid
          ? app.db
              .prepare(
                `SELECT * FROM custom_lint_guards
                 WHERE (scope = 'global' OR project_id = ?) AND ${scope.sql} AND ${liveProjectSql('project_id')}
                 ORDER BY enabled DESC, updated_at DESC`
              )
              .all(pid, ...scope.params)
          : app.db
              .prepare(`SELECT * FROM custom_lint_guards WHERE ${scope.sql} AND ${liveProjectSql('project_id')} ORDER BY enabled DESC, updated_at DESC`)
              .all(...scope.params)
      ) as unknown as Array<Parameters<typeof mapCustomLintGuardRow>[0]>;
      const guards = rows.map(mapCustomLintGuardRow);
      const projectScope = request.workbenchProjectScope;
      if (projectScope) {
        // A global guard's baseline lists entities of every project: keep only the account's own.
        const ownIds = new Set(
          (
            app.db
              .prepare(
                `SELECT id FROM pages WHERE id IN (SELECT value FROM json_each(?)) AND ${scope.sql}
                 UNION SELECT id FROM requirements WHERE id IN (SELECT value FROM json_each(?)) AND ${scope.sql}`
              )
              .all(
                JSON.stringify(guards.flatMap(g => g.baselineExemptEntityIds)), ...scope.params,
                JSON.stringify(guards.flatMap(g => g.baselineExemptEntityIds)), ...scope.params
              ) as Array<{ id: string }>
          ).map(r => r.id)
        );
        for (const g of guards) g.baselineExemptEntityIds = g.baselineExemptEntityIds.filter(id => ownIds.has(id));
      }
      return { guards } satisfies LintGuardsResponse;
    }
  );

  app.post<{
    Body: {
      projectId?: string | null;
      scope?: 'global' | 'project';
      code?: string;
      title?: string;
      targetType?: 'page_html' | 'requirement_prd';
      endpointKind?: string;
      matchMode?: 'forbidden_regex' | 'required_regex';
      pattern?: string;
      severity?: 'error' | 'warning';
      fixHint?: string;
      linkedRuleId?: string | null;
      lessonId?: string | null;
      scanBaselineNow?: boolean;
    };
  }>('/api/ai-governance/lint-guards', (request, reply) => commandTransaction(app.db, reply, () => {
    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    const pattern = String(body.pattern ?? '').trim();
    const fixHint = String(body.fixHint ?? '').trim();
    if (!title || !pattern || !fixHint) {
      return reply
        .code(400)
        .send({ error: '守卫标题（title）、匹配正则（pattern）与报错直白改法（fixHint）均为必填' });
    }

    const regexCheck = validateSafeLintRegex(pattern);
    if (!regexCheck.ok) {
      return reply.code(400).send({ error: regexCheck.error });
    }

    const scope = body.scope === 'project' ? 'project' : 'global';
    const projectId =
      scope === 'project' && body.projectId
        ? resolveProjectId(app, body.projectId)
        : null;
    if (scope === 'project' && !projectId) throw new CommandError('请选择有效的项目', 400);
    const code =
      String(body.code ?? '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_') || `CUSTOM_GUARD_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const targetType = body.targetType === 'requirement_prd' ? 'requirement_prd' : 'page_html';
    const endpointKind = String(body.endpointKind ?? 'all').trim() || 'all';
    const matchMode = body.matchMode === 'required_regex' ? 'required_regex' : 'forbidden_regex';
    const severity = body.severity === 'warning' ? 'warning' : 'error';
    const linkedRuleId = guardReference(body.linkedRuleId);
    const lessonId = guardReference(body.lessonId);
    checkGuardReferences(app.db, request, projectId, [linkedRuleId], lessonId);

    const id = createId('lgrd');
    const now = nowIso();
    app.db
      .prepare(
        `INSERT INTO custom_lint_guards (
           id, project_id, scope, code, title, target_type, endpoint_kind,
           match_mode, pattern, severity, fix_hint, baseline_exempt_json,
           linked_rule_id, enabled, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 1, ?, ?)`
      )
      .run(
        id,
        projectId,
        scope,
        code,
        title,
        targetType,
        endpointKind,
        matchMode,
        pattern,
        severity,
        fixHint,
        linkedRuleId,
        now,
        now
      );

    // If linked to an existing knowledge_rule, mark that text rule as enforced by this mechanical guard (auto-slimming!)
    if (linkedRuleId) {
      app.db
        .prepare('UPDATE knowledge_rules SET enforced_by_guard_id = ?, updated_at = ? WHERE id = ?')
        .run(id, now, linkedRuleId);
    }

    // If promoted from a candidate work_order_lesson, mark lesson adopted directly!
    if (lessonId) {
      app.db
        .prepare(`UPDATE work_order_lessons SET status = 'adopted' WHERE id = ?`)
        .run(lessonId);
    }

    let baselineInfo: { scannedCount: number; exemptCount: number } | undefined;
    if (body.scanBaselineNow !== false) {
      const res = scanAndLockGuardBaseline(app.db, id, projectId);
      if (res) {
        baselineInfo = { scannedCount: res.scannedCount, exemptCount: res.exemptCount };
      }
    }

    const row = app.db
      .prepare('SELECT * FROM custom_lint_guards WHERE id = ?')
      .get(id) as unknown as Parameters<typeof mapCustomLintGuardRow>[0];
    reply.code(201);
    return {
      guard: mapCustomLintGuardRow(row),
      ...(baselineInfo ? { baseline: baselineInfo } : {})
    } satisfies LintGuardResponse;
  }));

  // v2.7.11: test-run an unsaved rule against the project's current drafts.
  app.post<{
    Body: {
      projectId?: string;
      pattern?: string;
      matchMode?: 'forbidden_regex' | 'required_regex';
      targetType?: 'page_html' | 'requirement_prd';
      endpointKind?: string;
    };
  }>('/api/ai-governance/lint-guards/dry-run', async (request, reply) => {
    const body = request.body ?? {};
    const pid = body.projectId ? resolveProjectId(app, body.projectId) : null;
    if (!pid) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    const res = dryRunLintGuard(app.db, {
      projectId: pid,
      pattern: String(body.pattern ?? ''),
      matchMode: body.matchMode === 'required_regex' ? 'required_regex' : 'forbidden_regex',
      targetType: body.targetType === 'requirement_prd' ? 'requirement_prd' : 'page_html',
      endpointKind: body.endpointKind
    });
    if (!res.ok) return reply.code(400).send({ error: res.error });
    return {
      scannedCount: res.scannedCount,
      violationCount: res.violationCount,
      hits: res.hits
    } satisfies LintGuardDryRunResponse;
  });

  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      pattern?: string;
      fixHint?: string;
      severity?: 'error' | 'warning';
      endpointKind?: string;
      matchMode?: 'forbidden_regex' | 'required_regex';
      linkedRuleId?: string | null;
      lessonId?: string | null;
      enabled?: boolean;
    };
  }>('/api/ai-governance/lint-guards/:id', (request, reply) => commandTransaction(app.db, reply, () => {
    const existing = app.db
      .prepare('SELECT * FROM custom_lint_guards WHERE id = ?')
      .get(request.params.id) as unknown as Parameters<typeof mapCustomLintGuardRow>[0] | undefined;
    if (!existing) return reply.code(404).send({ error: '检查规则不存在' });

    const body = request.body ?? {};
    if (typeof body.pattern === 'string') {
      const regexCheck = validateSafeLintRegex(body.pattern);
      if (!regexCheck.ok) {
        return reply.code(400).send({ error: regexCheck.error });
      }
    }

    const now = nowIso();
    const nextTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title;
    const nextPattern =
      typeof body.pattern === 'string' && body.pattern.trim() ? body.pattern.trim() : existing.pattern;
    const nextFixHint =
      typeof body.fixHint === 'string' && body.fixHint.trim() ? body.fixHint.trim() : existing.fix_hint;
    const nextSeverity =
      body.severity === 'warning' || body.severity === 'error' ? body.severity : existing.severity;
    const nextEndpoint =
      typeof body.endpointKind === 'string' ? body.endpointKind.trim() || 'all' : existing.endpoint_kind;
    const nextMatchMode =
      body.matchMode === 'required_regex' || body.matchMode === 'forbidden_regex'
        ? body.matchMode
        : existing.match_mode;
    const nextEnabled =
      typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled;
    const nextLinkedRule =
      body.linkedRuleId !== undefined ? guardReference(body.linkedRuleId) : existing.linked_rule_id;
    const lessonId = guardReference(body.lessonId);
    checkGuardReferences(app.db, request, existing.project_id, [existing.linked_rule_id, nextLinkedRule], lessonId);

    app.db
      .prepare(
        `UPDATE custom_lint_guards
         SET title = ?, pattern = ?, fix_hint = ?, severity = ?, endpoint_kind = ?,
             match_mode = ?, linked_rule_id = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        nextPattern,
        nextFixHint,
        nextSeverity,
        nextEndpoint,
        nextMatchMode,
        nextLinkedRule,
        nextEnabled,
        now,
        existing.id
      );

    if (existing.linked_rule_id && existing.linked_rule_id !== nextLinkedRule) {
      app.db
        .prepare('UPDATE knowledge_rules SET enforced_by_guard_id = NULL WHERE id = ? AND enforced_by_guard_id = ?')
        .run(existing.linked_rule_id, existing.id);
    }
    if (nextLinkedRule) {
      app.db
        .prepare('UPDATE knowledge_rules SET enforced_by_guard_id = ?, updated_at = ? WHERE id = ?')
        .run(nextEnabled ? existing.id : null, now, nextLinkedRule);
    }

    if (lessonId) {
      app.db.prepare("UPDATE work_order_lessons SET status = 'adopted' WHERE id = ?").run(lessonId);
    }
    const row = app.db
      .prepare('SELECT * FROM custom_lint_guards WHERE id = ?')
      .get(existing.id) as unknown as Parameters<typeof mapCustomLintGuardRow>[0];
    return { guard: mapCustomLintGuardRow(row) } satisfies LintGuardResponse;
  }));

  app.post<{ Params: { id: string }; Body: { projectId?: string } | undefined }>(
    '/api/ai-governance/lint-guards/:id/scan-baseline',
    async (request, reply) => {
      const res = scanAndLockGuardBaseline(app.db, request.params.id, request.body?.projectId);
      if (!res) return reply.code(404).send({ error: '检查规则不存在' });
      return res;
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/ai-governance/lint-guards/:id',
    (request, reply) => commandTransaction(app.db, reply, () => {
      const existing = app.db
        .prepare('SELECT id, project_id, linked_rule_id FROM custom_lint_guards WHERE id = ?')
        .get(request.params.id) as { id: string; project_id: string | null; linked_rule_id: string | null } | undefined;
      if (!existing) throw new CommandError('检查规则不存在', 404);
      if (existing.linked_rule_id) {
        const linked = app.db
          .prepare('SELECT enforced_by_guard_id FROM knowledge_rules WHERE id = ?')
          .get(existing.linked_rule_id) as { enforced_by_guard_id: string | null } | undefined;
        if (linked?.enforced_by_guard_id === existing.id) {
          // The rule is about to be written to: the same ownership check as linking/unlinking it
          // (a project-scoped account may not touch a global rule).
          checkGuardReferences(app.db, request, existing.project_id, [existing.linked_rule_id], null);
          app.db
            .prepare('UPDATE knowledge_rules SET enforced_by_guard_id = NULL WHERE id = ? AND enforced_by_guard_id = ?')
            .run(existing.linked_rule_id, existing.id);
        }
      }
      app.db.prepare('DELETE FROM custom_lint_guards WHERE id = ?').run(existing.id);
      return { ok: true };
    })
  );

  // ── 3. Page UI Copy Humanizer Bundle & Apply ─────────────────────────────────



  // ── 5. Work Order Governance State (Persona, Risk Flags, Sibling Checklist, Circuit Breaker, Style Probe, Human Delivery) ──


}
