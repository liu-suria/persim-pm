import { QA_BOUNDARY_CHECKLIST } from '@persim/shared';
import type { OkResponse, PromptTemplateResponse, PromptTemplatesListResponse, PurgeDisabledResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, slugify } from '../../utils/ids.js';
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
        '2. **复用优先**：优先复用 `reusablePages` 已有共享页面（通过 `data-nav="page:<key>"` 跳转），避免重复造页。',
        '3. **锁定范围再动工**：待负责人确认业务规则与验收标准（AC）后调用 `confirm_work_order_scope` 进入制作完善阶段。'
      ].join('\n')
    },
    {
      id: 'prm_prd_default',
      slug: 'builtin-prd-spec',
      role: 'prd',
      title: '需求级唯一 PRD 结构化编写基线',
      description: '确保 PRD 章节完整、字段约束与异常边界清晰、与 Field Registry 一致，并通过 Auto-Lint 体检。',
      content: [
        '请编写与原型页面 1:1 对应的需求级唯一 PRD Markdown：',
        '1. **结构完整**：必须包含「背景与目标」「角色与业务流程 / 交互规则」「字段约束与状态机（必填/选填、字数长度、格式边界、默认值）」「状态与异常边界」「验收标准（AC）」章节，确保所有代码块成对闭合。',
        '2. **字段口径一致**：所有字段的英文 Key、类型、单位（元/分）、脱敏格式与 `displayStyle` 必须与项目 Field Registry 严格对齐。',
        '3. **零套话与零 AI 痕迹**：严禁出现「待核验」「TODO」「由 AI 生成」「上下游跳转见左右流转卡片」等元文案或空洞套话；已上线迭代版本严禁残留 v1「占位页/功能筹备中」过期描述；保存后核查 `lint.passed === true`。'
      ].join('\n')
    },
    {
      id: 'prm_prototype_default',
      slug: 'builtin-prototype-ui',
      role: 'prototype',
      title: '可交互原型页面与标准设计系统基线',
      description: '统一复用端界面库与 .ui-* 设计系统、4 节标准页面规格（字段约束/交互规则/校验文案/异常边界）与主流程版本继承规范。',
      content: [
        '请基于已确认范围与项目端样式库制作可交互 HTML 原型并同步交付结构化 `specMd`：',
        '1. **优先使用本端已发布的界面库与端契约**：PC 管理后台列表页严格遵循 `persim:shared/desktop/admin-*` 与 `.persim-protable-filter` ProTable 契约（不混用 `.ui-filter-bar` / `.ui-tabs`）；移动端与通用页面无已发布界面库时复用平台注入的 `.ui-page` / `.ui-card` / `.ui-btn-*` / `.ui-table` / `.ui-num` / `.ui-badge-*` 与 `--ui-*` CSS 变量，禁止重复发明冲突样式。',
        '2. **界面洁净与 Auto-Lint 体检**：桌面端按 >=1280px 全宽布局；移动端/小程序直接输出页面主体，严禁自建 `.phone` 手机外壳；**严禁在默认界面 HTML 中写死遮挡表单的静态 Toast/报错浮层**（所有校验提示统一写入右侧 `specMd`）；**严禁出现「测试专用」「Lorem」「TODO」等测试脏文案**；每次保存确认 `lint.passed === true`。',
        '3. **4 节标准页面规格（`specMd`）**：随页按以下四节编写（无内容可省略），支撑右侧一屏双栏 Bento 看板直接交付研发测试：`## 字段约束与输入规则`（`- **字段名** | 必填/选填/规则 | 长度/格式/边界`）、`## 业务与交互规则`（真实计算口径与联动流转）、`## 校验提示与文案`（`- **触发场景**：精确提示文案`）、`## 状态与异常边界`（空态/超区/防连点/降级态）。改版要点统一写于 `changeNote`，不要与 `specMd` 重复。',
        '4. **移动端固定主流程编排**：单条主流程控制在 1~12 屏黄金阅读宽度（重履约按业务阶段拆分并与双端镜像对齐）；迭代改版时完整继承存量节点（`reused / modified / new`），确保所有移动端页面 0 孤页。',
        '5. **设计参考与端视觉宪法（按需调用）**：设计 C 端/H5 新微交互或排版层次时可按需调用 `search_design_references` / `get_design_reference` 参考节奏与避坑；制作前可调用 `get_endpoint_design_md(endpointId)` 读取本端完整 `DESIGN.md` 视觉规范。'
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
        '2. **9 态与异常边界矩阵**：逐项对照各页面 `specMd` 中的「字段约束与输入规则」「校验提示与文案」「状态与异常边界」，并覆盖 ' + QA_BOUNDARY_CHECKLIST + '。',
        '3. **Field Registry 与接口契约核验**：逐项核对请求/响应字段类型、必填项、脱敏规则（`masked`）、编号/金额格式（`monospace`/`right_tabular`）与状态枚举（`badge`）是否一致。',
        '4. **缺陷与状态同步**：发现缺陷时直接调用 Dev MCP `report_dev_issue`（category 从 vocabulary.devIssueCategories 选取），测试流转时调用 `update_dev_status` 更新为 `testing`（测试中）/ `defect`（有缺陷）/ `regression`（回归中）/ `accepting`（待验收）；改状态前先向负责人确认，并把负责人的原话放进 `ownerConfirmation`。'
      ].join('\n')
    },
    {
      id: 'prm_ui_copy_humanizer',
      slug: 'ui-copy-humanizer',
      role: 'rework',
      title: 'UI 微文案与空状态“去说明书味”人话润色',
      description: '消除啰嗦的解释性副标题与机械空状态文案，改写为克制、直接、地道的中文产品语言。',
      content: [
      '你是资深中文产品交互与微文案顾问，请以克制、直接的表达润色界面文案：',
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
    upgradeBuiltinPrompt(app.db, bp.id, bp.content, ts, bp.description);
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
      return reply.code(400).send({ error: '请填写提示词标题' });
    }
    if (!content) {
      return reply.code(400).send({ error: '请填写提示词内容' });
    }

    const role: PromptRole = body.role ?? 'product';
    if (!VALID_PROMPT_ROLES.includes(role)) {
      return reply.code(400).send({ error: `提示词角色无效：${role}` });
    }

    const slug = slugify(String(body.slug ?? '').trim() || title, 'prompt');
    const existing = app.db
      .prepare('SELECT id FROM prompt_templates WHERE slug = ?')
      .get(slug) as { id: string } | undefined;
    if (existing) {
      return reply.code(409).send({ error: `提示词标识已存在：${slug}` });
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
      return reply.code(404).send({ error: '提示词模板不存在' });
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
        return reply.code(409).send({ error: `提示词标识已存在：${nextSlug}` });
      }
      updates.push('slug = ?');
      params.push(nextSlug);
    }
    if (body.role !== undefined) {
      if (!VALID_PROMPT_ROLES.includes(body.role)) {
        return reply.code(400).send({ error: `提示词角色无效：${body.role}` });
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
      return reply.code(404).send({ error: '提示词模板不存在' });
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

}
