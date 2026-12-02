import { handoffChanges } from '../work-orders/handoff-changes.js';
import { executions } from '../work-orders/step-executions.js';
import { readRequestedOrder } from '../work-orders/order-access.js';
import { QA_BOUNDARY_CHECKLIST } from '@persim/shared';
import type { WorkOrderBriefResponse } from '@persim/shared';
import type { OkResponse, PromptTemplateResponse, PromptTemplatesListResponse, PurgeDisabledResponse } from '@persim/shared';
import { requestHost, requestOrigin } from '../../utils/request-origin.js';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, slugify } from '../../utils/ids.js';
import type { ModelPersonaDialect } from '@persim/shared';
import { readBrief } from './brief-versions.js';
import { upgradeBuiltinPrompt, VALID_PROMPT_ROLES, mapPromptTemplateRow, type PromptRole, type PromptTemplateRow } from './prompt-model.js';
export async function registerPromptRoutes(app: FastifyInstance): Promise<void> {
  // Seed concise built-in baseline prompt_templates for core roles (idempotent INSERT OR IGNORE)
  const ts = nowIso();
  const seedPromptStmt = app.db.prepare(
    `INSERT OR IGNORE INTO prompt_templates (id, slug, role, title, description, content, version, enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`
  );
  const builtinPrompts: Array<{
    id: string;
    slug: string;
    role: PromptRole;
    title: string;
    description: string;
    content: string;
  }> = [
    {
      id: 'prm_product_default',
      slug: 'builtin-product-discovery',
      role: 'product',
      title: '产品需求澄清与范围收敛基线',
      description: '引导 AI 在明确目标阶段快速对齐角色、业务流程、边界条件与页面矩阵。',
      content: [
        '你是资深产品经理。承接工单后先调用 `get_work_order_relay` 读取项目上下文、端样式库与 Field Registry：',
        '1. **范围与角色对齐**：明确本次 In-Scope / Out-of-Scope、涉及终端、用户角色与核心业务闭环，每轮结论通过 `record_work_order_conversation` 留痕。',
        '2. **复用优先**：优先复用 `reusablePages` 已有共享页面（通过 `data-page-code` 跳转），避免重复造页。',
        '3. **锁定范围再动工**：待负责人确认业务规则与验收标准（AC）后调用 `confirm_work_order_scope` 进入制作完善阶段。'
      ].join('\n')
    },
    {
      id: 'prm_prd_default',
      slug: 'builtin-prd-spec',
      role: 'prd',
      title: '需求级唯一 PRD 结构化编写基线',
      description: '确保 PRD 章节完整、字段口径与 Field Registry 一致，并通过 Auto-Lint 体检。',
      content: [
        '请编写与原型页面 1:1 对应的需求级唯一 PRD Markdown：',
        '1. **结构完整**：必须包含「背景与目标」「角色与业务流程 / 交互规则」「字段字典与状态机」「验收标准（AC）」章节，确保所有代码块成对闭合。',
        '2. **字段口径一致**：所有字段的英文 Key、类型、单位（元/分）、脱敏格式与 `displayStyle` 必须与项目 Field Registry 严格对齐。',
        '3. **零 AI 痕迹**：严禁出现「待核验」「TODO」「由 AI 生成」等元文案，保存后核查 `lint.passed === true`。'
      ].join('\n')
    },
    {
      id: 'prm_prototype_default',
      slug: 'builtin-prototype-ui',
      role: 'prototype',
      title: '可交互原型页面与标准设计系统基线',
      description: '统一复用平台注入的 .ui-* 设计系统、端视口规范与 Field Registry 字段展示样式。',
      content: [
        '请基于已确认范围与项目端样式库制作可交互 HTML 原型：',
        '1. **优先使用本端已发布的界面库**：无已发布界面库时使用平台注入的 `.ui-page` / `.ui-card` / `.ui-filter-bar` / `.ui-btn-*` / `.ui-table` / `.ui-num` / `.ui-badge-*` 与 `--ui-*` CSS 变量，禁止重复发明冲突样式。',
        '2. **视口与 Auto-Lint 体检**：桌面端按 >=1280px 全宽布局；移动端/小程序按端配置视口 直接输出页面主体，严禁自建 `.phone` 手机外壳；禁止纯文字图片占位框与 AI 元文案；每次保存必须确认 `lint.passed === true`。',
        '3. **真实数据与 Field Registry**：按 `displayStyle`（`link_primary`/`monospace`/`right_tabular`/`badge`/`masked`/`plain`）渲染全状态真实演示数据，并支持筛选、Tab 切换、详情抽屉与 `data-page-code` 跨页跳转。'
      ].join('\n')
    },
    {
      id: 'prm_rework_default',
      slug: 'builtin-rework-4d',
      role: 'rework',
      title: '4D 画布批注与评审返工闭环基线',
      description: '按 CSS 选择器与坐标锚点精准修复批注问题，逐条核销并保持无回归。',
      content: [
        '当前工单存在评审返工或未关闭 4D 画布批注，请按以下闭环精准处理：',
        '1. **逐条定位锚点**：依据每条批注的 `pageId`、`cssSelector`、`anchorText` 与回复线程定位目标 DOM 节点与交互逻辑。',
        '2. **最小侵入修复**：精准修订目标页面（必要时同步更新 PRD 口径），确保保留既有业务功能并满足 Auto-Lint `lint.passed === true`。',
        '3. **逐条核销与自检**：每修复一条立即调用 `resolve_work_order_annotation` 写明修改说明，确认全部 `open` 批注清零后再调用 `submit_work_order`。'
      ].join('\n')
    },
    {
      id: 'prm_qa_boundary_verification',
      slug: 'qa-boundary-verification',
      role: 'qa',
      title: 'QA 边界用例与 9 态回归测试',
      description: '引导测试工程师与 AI 基于已定稿 PRD、多屏原型、Field Registry 与 OpenAPI 契约输出结构化测试点、边界用例与回归清单。',
      content: [
        '你是一名资深 QA 测试架构师。请基于已定稿的 PRD、原型页面交互、项目 Field Registry 以及 OpenAPI 契约，按以下结构输出可执行测试方案：',
        '1. **主流程冒烟用例（P0）**：覆盖核心业务闭环与跨端数据一致性（小程序/后台联动）。',
        '2. **9 态与异常边界矩阵**：' + QA_BOUNDARY_CHECKLIST + '。',
        '3. **Field Registry 与接口契约核验**：逐项核对请求/响应字段类型、必填项、脱敏规则（`masked`）、编号/金额格式（`monospace`/`right_tabular`）与状态枚举（`badge`）是否一致。',
        '4. **缺陷与状态同步**：发现缺陷时直接调用 Dev MCP `report_dev_issue`（category 从 vocabulary.devIssueCategories 选取），测试流转时调用 `update_dev_status` 更新为 `testing`（测试中）/ `defect`（有缺陷）/ `regression`（回归中）/ `accepting`（待验收）。'
      ].join('\n')
    },
    {
      id: 'prm_ui_copy_humanizer',
      slug: 'ui-copy-humanizer',
      role: 'rework',
      title: 'UI 微文案与空状态“去说明书味”人话润色',
      description: '专门消除 Claude/GPT 常见的啰嗦解释性副标题与机械空状态文案，改写为克制、地道的中文产品语言。',
      content: [
      '你是资深中文产品交互与微文案顾问（Gemini 人话顾问角色）：',
      '1. **删除说明书废话**：砍掉“通过本页面您可以…”、“请点击右上角按钮进行…”等自言自语的操作说明；按钮和标题本身已自解释的不加副标题。',
      '2. **空状态与报错直给**：空状态一句话讲清当前状态并紧贴主动作按钮；报错提示写明“为什么没过 + 用户下一步怎么改”。',
      '3. **严守事实边界**：仅润色语言与清晰度，严禁捏造未实现的自动退款、免审或额外权益承诺；拿不准处仅记入内部待确认清单，交付正文只写已核实的事实。'
      ].join('\n')
    }
  ];
  const builtinIds = builtinPrompts.map(bp => bp.id);
  const presentPrompt = (row: PromptTemplateRow) => ({
    ...mapPromptTemplateRow(row), isBuiltin: builtinIds.includes(row.id)
  });
  for (const bp of builtinPrompts) {
    upgradeBuiltinPrompt(app.db, bp.id, bp.content, ts);
    seedPromptStmt.run(bp.id, bp.slug, bp.role, bp.title, bp.description, bp.content, ts);
  }
  app.db.prepare(`UPDATE prompt_templates SET description=?, version=version+1, updated_at=?
    WHERE id='prm_prd_default' AND description=?`).run(
    builtinPrompts.find(p => p.id === 'prm_prd_default')!.description, ts,
    '确保 PRD 章节完整、字段口径与 Field Registry 一致，并通过 Auto-Lint 门禁。');
  app.get<{
    Querystring: { role?: string; q?: string };
  }>('/api/prompts', async request => {
    const where: string[] = [];
    const params: string[] = [];

    const role = request.query?.role?.trim();
    if (role && (VALID_PROMPT_ROLES as string[]).includes(role)) {
      where.push('role = ?');
      params.push(role);
    }

    const q = request.query?.q?.trim();
    if (q) {
      const pattern = `%${q}%`;
      where.push('(title LIKE ? OR description LIKE ? OR content LIKE ? OR slug LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = app.db
      .prepare(
        `SELECT id, slug, role, title, description, content, version, enabled, updated_at
         FROM prompt_templates
         ${whereClause}
         ORDER BY updated_at DESC, id DESC`
      )
      .all(...params) as unknown as PromptTemplateRow[];

    return { prompts: rows.map(presentPrompt) } satisfies PromptTemplatesListResponse;
  });

  app.post<{
    Body: {
      slug?: string;
      role?: PromptRole;
      title?: string;
      description?: string;
      content?: string;
      enabled?: boolean;
    };
  }>('/api/prompts', async (request, reply) => {
    const body = request.body ?? {};
    const title = String(body.title ?? '').trim();
    const content = String(body.content ?? '').trim();
    if (!title) {
      return reply.code(400).send({ error: 'Prompt title is required' });
    }
    if (!content) {
      return reply.code(400).send({ error: 'Prompt content is required' });
    }

    const role: PromptRole = body.role ?? 'product';
    if (!VALID_PROMPT_ROLES.includes(role)) {
      return reply.code(400).send({ error: `Invalid prompt role: ${role}` });
    }

    const slug = slugify(String(body.slug ?? '').trim() || title, 'prompt');
    const existing = app.db
      .prepare('SELECT id FROM prompt_templates WHERE slug = ?')
      .get(slug) as { id: string } | undefined;
    if (existing) {
      return reply.code(409).send({ error: `Prompt slug already exists: ${slug}` });
    }

    const id = createId('prm');
    const ts = nowIso();
    const description = String(body.description ?? '').trim();
    const enabled = body.enabled === undefined ? 1 : body.enabled ? 1 : 0;

    app.db
      .prepare(
        `INSERT INTO prompt_templates (id, slug, role, title, description, content, version, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(id, slug, role, title, description, content, enabled, ts);

    logAudit(app.db, {
      action: 'prompt_template.create',
      entityType: 'prompt_template',
      entityId: id,
      payload: { slug, role, title }
    });

    const row = app.db
      .prepare('SELECT * FROM prompt_templates WHERE id = ?')
      .get(id) as unknown as PromptTemplateRow;
    return reply.code(201).send({ prompt: presentPrompt(row) } satisfies PromptTemplateResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      slug?: string;
      role?: PromptRole;
      title?: string;
      description?: string;
      content?: string;
      enabled?: boolean;
      expectedVersion?: number;
    };
  }>('/api/prompts/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM prompt_templates WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as unknown as PromptTemplateRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Prompt template not found' });
    }

    const body = request.body ?? {};
    if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
      return reply.code(409).send({ error: '模板版本已变化，请重新读取后合并', current: presentPrompt(existing) });
    }
    const updates: string[] = [];
    const params: Array<string | number> = [];

    if (typeof body.slug === 'string' && body.slug.trim()) {
      const nextSlug = slugify(body.slug.trim(), 'prompt');
      const conflict = app.db
        .prepare('SELECT id FROM prompt_templates WHERE slug = ? AND id != ?')
        .get(nextSlug, existing.id) as { id: string } | undefined;
      if (conflict) {
        return reply.code(409).send({ error: `Prompt slug already exists: ${nextSlug}` });
      }
      updates.push('slug = ?');
      params.push(nextSlug);
    }
    if (body.role !== undefined) {
      if (!VALID_PROMPT_ROLES.includes(body.role)) {
        return reply.code(400).send({ error: `Invalid prompt role: ${body.role}` });
      }
      updates.push('role = ?');
      params.push(body.role);
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim());
    }
    if (typeof body.description === 'string') {
      updates.push('description = ?');
      params.push(body.description.trim());
    }
    if (typeof body.content === 'string' && body.content.trim()) {
      updates.push('content = ?');
      params.push(body.content.trim());
    }
    if (typeof body.enabled === 'boolean') {
      updates.push('enabled = ?');
      params.push(body.enabled ? 1 : 0);
    }

    if (updates.length > 0) {
      updates.push('version = version + 1');
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE prompt_templates SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);

      logAudit(app.db, {
        action: 'prompt_template.update',
        entityType: 'prompt_template',
        entityId: existing.id,
        payload: { nextVersion: Number(existing.version) + 1 }
      });
    }

    const row = app.db
      .prepare('SELECT * FROM prompt_templates WHERE id = ?')
      .get(existing.id) as unknown as PromptTemplateRow;
    return { prompt: presentPrompt(row) } satisfies PromptTemplateResponse;
  });

  app.delete<{ Params: { id: string } }>('/api/prompts/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, slug, title FROM prompt_templates WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as
      | { id: string; slug: string; title: string }
      | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Prompt template not found' });
    }

    if (builtinIds.includes(existing.id)) return reply.code(409).send({ error: '内置模板可停用，停用状态跨重启保留' });
    app.db.prepare('DELETE FROM prompt_templates WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      action: 'prompt_template.delete',
      entityType: 'prompt_template',
      entityId: existing.id,
      payload: { slug: existing.slug, title: existing.title }
    });
    return { ok: true } satisfies OkResponse;
  });

  app.post('/api/prompts/purge-disabled', async () => {
    const res = app.db.prepare('DELETE FROM prompt_templates WHERE enabled = 0 AND id NOT IN (SELECT value FROM json_each(?))').run(JSON.stringify(builtinIds));
    const deletedCount = Number(res.changes ?? 0);
    logAudit(app.db, {
      action: 'prompt_template.purge_disabled',
      entityType: 'prompt_template',
      entityId: 'global',
      payload: { deletedCount }
    });
    return { ok: true, deletedCount } satisfies PurgeDisabledResponse;
  });

  app.get<{
    Params: { id: string };
    Querystring: { dialect?: ModelPersonaDialect; briefVersionId?: string; taskId?: string };
  }>('/api/work-orders/:id/brief', async (request, reply) => {
    const reqOrigin = requestHost(request) ? requestOrigin(request) : undefined;

    const { order, access } = readRequestedOrder(app.db, request, request.params.id);
    const assembled = readBrief(app.db, request.params.id, {
      access,
      origin: reqOrigin,
      dialect: request.query?.dialect
    }, request.query?.briefVersionId);
    if (!assembled) {
      return reply.code(404).send({ error: 'Work order not found' });
    }
    const { briefVersionId, taskId } = request.query;
    if (briefVersionId && !taskId) return assembled satisfies WorkOrderBriefResponse;
    const view = executions(app.db, order, access);
    const instruction = taskId ? view.tasks.find(task => task.id === taskId)?.instruction : view.nextInstruction;
    if (!instruction) return reply.code(404).send({error:'此步骤不可查看'});
    const selected = taskId && view.tasks.find(t => t.id === taskId);
    const supplement = selected && handoffChanges(app.db, order, access, selected, view.currentVersion);
    const text = supplement ? {
      fullBrief: assembled.fullBrief + '\n\n' + supplement,
      relayPrompt: assembled.relayPrompt + '\n\n' + supplement,
      brief: assembled.brief + '\n\n' + supplement
    } : {};
    return { ...assembled, ...text, executionInstruction:instruction } satisfies WorkOrderBriefResponse;
  });
}
