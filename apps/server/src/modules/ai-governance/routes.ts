import { upgradeBuiltinPrompt } from '../prompts/prompt-model.js';
import { copyRevision, replacePageCopy } from './page-copy.js';
import { lintPageHtmlDraft } from '../drafts/lint.js';
import { commandTransaction, CommandError, readOrder, submitOrder, orderAccess, assertOrderAccess, assertSiblingCheckAccess } from '../work-orders/work-order-commands.js';
import { workbenchActor } from '../../utils/actor.js';
import { dirname, join, resolve } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type {
  AskFirstPolicyConfig,
  AskFirstPolicyResponse,
  DialectRulebooksResponse,
  HumanDeliveryCard,
  LintGuardDryRunResponse,
  LintGuardResponse,
  LintGuardsResponse,
  ModelPersonaDialect,
  PageCopyBundleResponse,
  RiskFlagKey,
  RoutingPreviewResponse,
  WorkOrderGovernanceStateResponse
} from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { withPageFileTransaction } from '../drafts/page-files.js';
import { saveWorkingDraft } from '../drafts/service.js';
import { syncAutoPageLinksForPage } from '../page-graph/service.js';
import {
  dryRunLintGuard,
  extractPageCopyBundle, readPageCopyHtml,
  mapCustomLintGuardRow,
  scanAndLockGuardBaseline,
  validateSafeLintRegex
} from './lint-guards.js';
import {
  exportProjectDialectRulebook,
  loadAskFirstPolicy,
  recommendModelPersona,
  saveAskFirstPolicy
} from './model-dialects.js';
import {
  computeWorkOrderSiblingChecklist,
  updateWorkOrderSiblingChecks
} from './sibling-impact.js';
import {
  activeProjectRiskFlags,
  listProjectRiskFlags,
  projectRiskFlagMeta,
  sanitizeProjectRiskFlags
} from './risk-flags.js';
import { projectScopeSql } from '../auth/project-scope.js';

function resolveProjectId(app: FastifyInstance, idOrSlug: string): string | null {
  const row = app.db
    .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .get(idOrSlug, idOrSlug) as { id: string } | undefined;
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
      if (request.workbenchProjectScope || (role && role !== 'admin' && role !== 'pm')) {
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
  const assetsRootDir =
    !options.dbPath || options.dbPath === ':memory:'
      ? resolve(process.cwd(), 'data', 'assets')
      : join(dirname(resolve(options.dbPath)), 'assets');
  // Seed built-in Prompt Template for UI Copy Humanizer (idempotent)
  const ts = nowIso();
  const seedPrompt = app.db.prepare(
    `INSERT OR IGNORE INTO prompt_templates (id, slug, role, title, description, content, version, enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`
  );
  const copyPrompt = [
      '你是资深中文产品交互与微文案顾问（Gemini 人话顾问角色）：',
      '1. **删除说明书废话**：砍掉“通过本页面您可以…”、“请点击右上角按钮进行…”等自言自语的操作说明；按钮和标题本身已自解释的不加副标题。',
      '2. **空状态与报错直给**：空状态一句话讲清当前状态并紧贴主动作按钮；报错提示写明“为什么没过 + 用户下一步怎么改”。',
      '3. **严守事实边界**：仅润色语言与清晰度，严禁捏造未实现的自动退款、免审或额外权益承诺；拿不准处仅记入内部待确认清单，交付正文只写已核实的事实。'
    ].join('\n');
  upgradeBuiltinPrompt(app.db, 'prm_ui_copy_humanizer', copyPrompt, ts);
  seedPrompt.run(
    'prm_ui_copy_humanizer',
    'ui-copy-humanizer',
    'rework',
    'UI 微文案与空状态“去说明书味”人话润色',
    '专门消除 Claude/GPT 常见的啰嗦解释性副标题与机械空状态文案，改写为克制、地道的中文产品语言。',
    copyPrompt,
    ts
  );

  // ── 1. Ask-First Policy & Dialect Rulebooks (CLAUDE.md / AGENTS.md / GEMINI.md) ──

  app.get<{ Params: { projectId: string } }>(
    '/api/ai-governance/projects/:projectId/policy',
    async (request, reply) => {
      const pid = resolveProjectId(app, request.params.projectId);
      if (!pid) return reply.code(404).send({ error: 'Project not found' });
      return { policy: loadAskFirstPolicy(app.db, pid) } satisfies AskFirstPolicyResponse;
    }
  );

  app.put<{ Params: { projectId: string }; Body: Partial<AskFirstPolicyConfig> }>(
    '/api/ai-governance/projects/:projectId/policy',
    async (request, reply) => {
      const pid = resolveProjectId(app, request.params.projectId);
      if (!pid) return reply.code(404).send({ error: 'Project not found' });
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

  app.get<{
    Params: { projectId: string };
    Querystring: { dialect?: 'claude' | 'codex' | 'gemini' };
  }>('/api/ai-governance/projects/:projectId/dialect-rulebooks', async (request, reply) => {
    const pid = resolveProjectId(app, request.params.projectId);
    if (!pid) return reply.code(404).send({ error: 'Project not found' });
    const single = request.query?.dialect;
    if (single && ['claude', 'codex', 'gemini'].includes(single)) {
      return { rulebooks: [exportProjectDialectRulebook(app.db, pid, single)] } satisfies DialectRulebooksResponse;
    }
    return {
      rulebooks: [
        exportProjectDialectRulebook(app.db, pid, 'claude'),
        exportProjectDialectRulebook(app.db, pid, 'codex'),
        exportProjectDialectRulebook(app.db, pid, 'gemini')
      ]
    } satisfies DialectRulebooksResponse;
  });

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
    if (!pid) return reply.code(404).send({ error: 'Project not found' });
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
                 WHERE (scope = 'global' OR project_id = ?) AND ${scope.sql}
                 ORDER BY enabled DESC, updated_at DESC`
              )
              .all(pid, ...scope.params)
          : app.db
              .prepare(`SELECT * FROM custom_lint_guards WHERE ${scope.sql} ORDER BY enabled DESC, updated_at DESC`)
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
    if (!pid) return reply.code(404).send({ error: 'Project not found' });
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
    if (!existing) return reply.code(404).send({ error: 'Lint guard not found' });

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
      if (!res) return reply.code(404).send({ error: 'Lint guard not found' });
      return res;
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/ai-governance/lint-guards/:id',
    (request, reply) => commandTransaction(app.db, reply, () => {
      const existing = app.db
        .prepare('SELECT id, project_id, linked_rule_id FROM custom_lint_guards WHERE id = ?')
        .get(request.params.id) as { id: string; project_id: string | null; linked_rule_id: string | null } | undefined;
      if (!existing) throw new CommandError('Lint guard not found', 404);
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

  app.get<{ Params: { pageId: string } }>(
    '/api/ai-governance/pages/:pageId/copy-bundle',
    async (request, reply) => {
      const bundle = extractPageCopyBundle(app.db, request.params.pageId, assetsRootDir);
      if (!bundle) return reply.code(404).send({ error: 'Page not found' });
      return bundle satisfies PageCopyBundleResponse;
    }
  );

  app.post<{
    Params: { pageId: string };
    Body: {
      expectedRevision?: string;
      preview?: boolean;
      specMd?: string;
      replacements?: Array<{ from: string; to: string }>;
    };
  }>('/api/ai-governance/pages/:pageId/apply-copy', async (request, reply) => {
    const page = app.db
      .prepare('SELECT p.id, p.project_id, p.spec_md, e.kind FROM pages p LEFT JOIN endpoints e ON e.id=p.endpoint_id WHERE p.id = ? AND p.deleted_at IS NULL')
      .get(request.params.pageId) as { id: string; project_id: string; spec_md: string; kind: string } | undefined;
    if (!page) return reply.code(404).send({ error: 'Page not found' });

    const body = request.body ?? {};
    const html = readPageCopyHtml(app.db, page.id, assetsRootDir);
    if (body.expectedRevision !== undefined && body.expectedRevision !== copyRevision(html, page.spec_md || '')) {
      return reply.code(409).send({ error: '页面正文或旁注已更新，请重新读取文案包' });
    }
    const pairs = body.replacements ?? [];
    if (!Array.isArray(pairs) || pairs.some(p => !p || typeof p.from !== 'string' || typeof p.to !== 'string')) {
      return reply.code(400).send({ error: '文案替换须提供原文与新文案' });
    }
    const next = replacePageCopy(html, pairs);
    if (body.preview === true) {
      return { revision: copyRevision(html, page.spec_md || ''), changes: next.changes, replacedCount: next.count };
    }
    const lint = withPageFileTransaction(app.db, assetsRootDir, stage => {
      if (typeof body.specMd === 'string' && body.specMd.trim() !== page.spec_md) {
        app.db.prepare('UPDATE pages SET spec_md = ?, updated_at = ? WHERE id = ?')
          .run(body.specMd.trim(), nowIso(), page.id);
      }
      if (next.count) {
        saveWorkingDraft(app.db, { projectId: page.project_id, entityType: 'page_html', entityId: page.id,
          content: next.html, note: `文案润色（${next.count} 处）`, updatedBy: 'copy-advisor' });
        stage({ projectId: page.project_id, pageId: page.id, html: next.html });
        syncAutoPageLinksForPage(app.db, page.project_id, page.id, next.html);
        return lintPageHtmlDraft(next.html, { db: app.db, projectId: page.project_id, entityId: page.id, endpointKind: page.kind });
      }
    });
    return { ok: true, replacedCount: next.count, lint };
  });

  // ── 5. Work Order Governance State (Persona, Risk Flags, Sibling Checklist, Circuit Breaker, Style Probe, Human Delivery) ──

  app.get<{ Params: { id: string } }>(
    '/api/ai-governance/work-orders/:id/state',
    async (request, reply) => {
      const wo = app.db
        .prepare(
          `SELECT id, project_id, requirement_id, page_id, title, goal, workflow_type, status,
                  model_persona, risk_flags_json, rework_count, circuit_breaker_resolution,
                  style_probe_mode, selected_style_entry, human_delivery_json
           FROM work_orders WHERE id = ?`
        )
        .get(request.params.id) as
        | {
            id: string;
            project_id: string;
            requirement_id: string | null;
            page_id: string | null;
            title: string;
            goal: string;
            workflow_type: string;
            status: string;
            model_persona?: string;
            risk_flags_json?: string;
            rework_count?: number;
            circuit_breaker_resolution?: string;
            style_probe_mode?: number;
            selected_style_entry?: string;
            human_delivery_json?: string;
          }
        | undefined;
      if (!wo) return reply.code(404).send({ error: 'Work order not found' });

      let reqRiskFlags: RiskFlagKey[] = [];
      let pageCount = wo.page_id ? 1 : 0;
      if (wo.requirement_id) {
        const req = app.db
          .prepare('SELECT risk_flags_json FROM requirements WHERE id = ?')
          .get(wo.requirement_id) as { risk_flags_json?: string } | undefined;
        reqRiskFlags = activeProjectRiskFlags(app.db, wo.project_id, req?.risk_flags_json);
        const cnt = app.db
          .prepare('SELECT COUNT(*) AS c FROM pages WHERE requirement_id = ? AND deleted_at IS NULL')
          .get(wo.requirement_id) as { c: number };
        pageCount = Number(cnt?.c ?? 0);
      }

      const woFlags = activeProjectRiskFlags(app.db, wo.project_id, wo.risk_flags_json);
      const effectiveRiskFlags = Array.from(new Set([...reqRiskFlags, ...woFlags]));
      const styleProbeMode = Boolean(wo.style_probe_mode);
      const recommendation = recommendModelPersona({
        workflowType: wo.workflow_type,
        title: wo.title,
        goal: wo.goal,
        riskFlags: effectiveRiskFlags,
        pageCount,
        styleProbeMode,
        riskMeta: projectRiskFlagMeta(app.db, wo.project_id)
      });

      let humanDeliveryCard: HumanDeliveryCard | null = null;
      if (wo.human_delivery_json) {
        try {
          humanDeliveryCard = JSON.parse(wo.human_delivery_json) as HumanDeliveryCard;
        } catch {
          humanDeliveryCard = null;
        }
      }

      const siblingChecklist = computeWorkOrderSiblingChecklist(app.db, wo.id);

      return {
        workOrderId: wo.id,
        modelPersona: (wo.model_persona || 'auto') as ModelPersonaDialect,
        recommendation,
        riskFlags: effectiveRiskFlags,
        riskFlagOptions: listProjectRiskFlags(app.db, wo.project_id),
        reworkCount: Number(wo.rework_count ?? 0),
        circuitBreakerTriggered:
          Number(wo.rework_count ?? 0) >= 2 &&
          wo.status !== 'accepted' &&
          wo.status !== 'closed' &&
          !wo.circuit_breaker_resolution,
        circuitBreakerResolution: wo.circuit_breaker_resolution || '',
        styleProbeMode,
        selectedStyleEntry: wo.selected_style_entry || '',
        humanDeliveryCard,
        siblingChecklist
      } satisfies WorkOrderGovernanceStateResponse;
    }
  );

  app.patch<{
    Params: { id: string };
    Body: {
      modelPersona?: ModelPersonaDialect;
      riskFlags?: RiskFlagKey[];
      styleProbeMode?: boolean;
      selectedStyleEntry?: string;
      circuitBreakerAction?: 'force_pass_with_todo' | 'final_locked_rework' | 'switch_persona';
      circuitBreakerNote?: string;
      siblingUpdates?: Array<{
        id: string;
        status: 'pending' | 'checked' | 'not_applicable';
        note?: string;
      }>;
    };
  }>('/api/ai-governance/work-orders/:id/state', async (request, reply) => commandTransaction(app.db, reply, () => {
    const wo = readOrder(app.db, request.params.id);
    const access = orderAccess(app.db, request, wo.project_id);
    assertOrderAccess(app.db, wo, access);
    assertSiblingCheckAccess(app.db, wo.id, access, request.body?.siblingUpdates);
    const body = request.body ?? {};
    if (body.circuitBreakerAction === 'force_pass_with_todo' && wo.status === 'awaiting_review') {
      const resolution = app.db.prepare('SELECT circuit_breaker_resolution FROM work_orders WHERE id=?').get(wo.id);
      const note = body.circuitBreakerNote?.trim() ?? '';
      if (resolution?.circuit_breaker_resolution !== `force_pass_with_todo${note ? ':' + note : ''}`)
        throw new CommandError('协作单已提交验收，不能重复熔断放行');
      submitOrder(app.db, wo, { summary: note }, workbenchActor(request), 'pm', access);
      return { ok: true };
    }
    const now = nowIso();
    const updates: string[] = [];
    const params: Array<string | number> = [];

    if (body.modelPersona && ['auto', 'claude', 'codex', 'gemini'].includes(body.modelPersona)) {
      updates.push('model_persona = ?');
      params.push(body.modelPersona);
    }

    if (Array.isArray(body.riskFlags)) {
      const cleaned = sanitizeProjectRiskFlags(app.db, wo.project_id, body.riskFlags);
      updates.push('risk_flags_json = ?');
      params.push(JSON.stringify(cleaned));
      if (wo.requirement_id) {
        app.db
          .prepare('UPDATE requirements SET risk_flags_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(cleaned), now, wo.requirement_id);
      }
    }

    if (typeof body.styleProbeMode === 'boolean') {
      updates.push('style_probe_mode = ?');
      params.push(body.styleProbeMode ? 1 : 0);
    }

    if (typeof body.selectedStyleEntry === 'string') {
      updates.push('selected_style_entry = ?');
      params.push(body.selectedStyleEntry.trim());
      if (body.selectedStyleEntry.trim()) {
        app.db
          .prepare(
            `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
             VALUES (?, ?, '产品负责人', 'pm', ?, ?)`
          )
          .run(
            createId('woc'),
            wo.id,
            `🎨 【锁定主视觉小样方向】已拍板采用风格方案 \`${body.selectedStyleEntry.trim()}\`，请沿用此视觉风格铺开后续页面。`,
            now
          );
      }
    }

    if (body.circuitBreakerAction) {
      const note = body.circuitBreakerNote?.trim() || '';
      updates.push('circuit_breaker_resolution = ?');
      params.push(`${body.circuitBreakerAction}${note ? `:${note}` : ''}`);

      if (body.circuitBreakerAction === 'force_pass_with_todo') {
        // The PM's call ends the rework loop: an order still in 返工中 is moved back to 执行中 first,
        // so the single submit rule (only in-progress work is submitted) still holds.
        let current = wo;
        if (wo.status === 'rework') {
          app.db.prepare("UPDATE work_orders SET status = 'in_progress', updated_at = ? WHERE id = ? AND status = 'rework'").run(now, wo.id);
          current = readOrder(app.db, wo.id);
        }
        submitOrder(app.db, current, { summary: note }, workbenchActor(request), 'pm', access);
        // Spawn a lightweight P2 quick_fix follow-up work order & mark current work order awaiting_review
        const srcRefs = app.db
          .prepare('SELECT page_id, linked_requirement_ids_json, linked_page_ids_json, pipeline_json FROM work_orders WHERE id = ?')
          .get(wo.id) as {
            page_id?: string | null;
            linked_requirement_ids_json?: string | null;
            linked_page_ids_json?: string | null;
            pipeline_json?: string | null;
          } | undefined;
        const inheritedReqIds = new Set<string>();
        const inheritedPageIds = new Set<string>();
        if (wo.requirement_id) inheritedReqIds.add(wo.requirement_id);
        if (srcRefs?.page_id) inheritedPageIds.add(srcRefs.page_id);
        try {
          for (const id of JSON.parse(srcRefs?.linked_requirement_ids_json || '[]') as unknown[]) {
            if (typeof id === 'string' && id) inheritedReqIds.add(id);
          }
          for (const id of JSON.parse(srcRefs?.linked_page_ids_json || '[]') as unknown[]) {
            if (typeof id === 'string' && id) inheritedPageIds.add(id);
          }
          const pipe = JSON.parse(srcRefs?.pipeline_json || '{}') as {
            outputs?: Array<{ type?: string; id?: string }>;
            acceptanceReceipt?: Array<{ entityType?: string; entityId?: string }>;
          };
          for (const o of pipe.outputs ?? []) {
            if (!o?.id) continue;
            if (o.type === 'page' || o.type === 'page_html') inheritedPageIds.add(o.id);
            else if (['requirement', 'prd', 'requirement_prd'].includes(String(o.type))) inheritedReqIds.add(o.id);
          }
          for (const r of pipe.acceptanceReceipt ?? []) {
            if (!r?.entityId) continue;
            if (r.entityType === 'page' || r.entityType === 'page_html') inheritedPageIds.add(r.entityId);
            else if (['requirement', 'prd', 'requirement_prd'].includes(String(r.entityType))) inheritedReqIds.add(r.entityId);
          }
        } catch {
          // ignore malformed legacy json
        }
        app.db
          .prepare(
            `INSERT INTO work_orders (
               id, project_id, requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json,
               title, goal, workflow_type, brief, description, status, priority, assignee, created_by,
               pipeline_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'quick_fix', '', ?, 'open', 'p2', 'ai', 'pm', '{}', ?, ?)`
          )
          .run(
            createId('wo'),
            wo.project_id,
            wo.requirement_id,
            srcRefs?.page_id ?? null,
            JSON.stringify([...inheritedReqIds]),
            JSON.stringify([...inheritedPageIds]),
            `[熔断放行后续微调] ${wo.title}`,
            note || '承接 2 轮熔断放行时剥离的非阻断细节优化',
            note || '承接 2 轮熔断放行时剥离的非阻断细节优化',
            now,
            now
          );
      }

      app.db
        .prepare(
          `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
           VALUES (?, ?, '产品负责人', 'pm', ?, ?)`
        )
        .run(
          createId('woc'),
          wo.id,
          `⚡ 【2 轮返工熔断拍板】处理决定：${
            body.circuitBreakerAction === 'force_pass_with_todo'
              ? '准予带建议放行（次要微瑕已自动转入待办池）'
              : body.circuitBreakerAction === 'final_locked_rework'
                ? '锁定唯一明确改法，再执行最后一轮收敛'
                : '切换执行模型档位重新承接'
          }${note ? ` —— 说明：${note}` : ''}`,
          now
        );
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(now, wo.id);
      app.db.prepare(`UPDATE work_orders SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    }

    if (Array.isArray(body.siblingUpdates) && body.siblingUpdates.length > 0) {
      updateWorkOrderSiblingChecks(app.db, wo.id, body.siblingUpdates);
    }

    return { ok: true };
  }));
}
