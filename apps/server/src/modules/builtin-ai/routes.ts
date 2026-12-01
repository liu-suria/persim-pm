import { parseEndpointTargetUsersJson } from '../../utils/json.js';
import type { FastifyInstance } from 'fastify';
import { PUBLIC_SPEC_KIND_SQL } from '../../db/project-specs.js';
import { extractPageCopyBundle } from '../ai-governance/lint-guards.js';
import { readEditableDraft } from '../drafts/service.js';
import { MISSING_LLM_ERROR, loadActiveLlmConfig } from './model-config.js';
import { callBuiltinLlmJson, callBuiltinLlmText } from './core.js';
import { extractHtmlPageSummary, extractPrioritizedPrdContext, formatEndpointProfileBrief } from './prompt-context.js';
import { normalizeNumberedLines, normalizePlainParagraph, normalizeTargetUsersList } from './requirement-fields.js';

const PAGE_SPEC_LIMIT = 12000;

export async function registerBuiltinAiRoutes(
  app: FastifyInstance,
  opts: { assetsRootDir: string }
): Promise<void> {
  const { assetsRootDir } = opts;

  // 1. POST /api/projects/:id/polish-summary — Built-in AI Project Summary Generator
  app.post<{
    Params: { id: string };
    Body: {
      idea?: string;
      currentSummary?: string;
    };
  }>('/api/projects/:id/polish-summary', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug, name, company, summary FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as
      | { id: string; slug: string; name: string; company: string; summary: string }
      | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) return reply.code(400).send(MISSING_LLM_ERROR);

    const endpoints = app.db
      .prepare(
        `SELECT code, code_prefix, name, kind, description, target_users_json, supported_features, navigation_notes
         FROM endpoints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`
      )
      .all(project.id) as Array<{
      code: string;
      code_prefix: string;
      name: string;
      kind: string;
      description?: string;
      target_users_json?: string;
      supported_features?: string;
      navigation_notes?: string;
    }>;

    const reqs = app.db
      .prepare(
        `SELECT code, title, summary, status FROM requirements
         WHERE project_id = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT 20`
      )
      .all(project.id) as Array<{ code: string; title: string; summary: string; status: string }>;

    const specs = app.db
      .prepare(
        `SELECT kind, label, value_json FROM project_standard_overrides
         WHERE project_id = ? AND kind IN (${PUBLIC_SPEC_KIND_SQL})
           AND kind NOT IN ('endpoint_theme', 'status_config', 'dictionary', 'project_dictionary', 'release_log')
         ORDER BY updated_at DESC LIMIT 10`
      )
      .all(project.id) as Array<{ kind: string; label: string; value_json: string }>;

    const body = request.body ?? {};
    const currentSummary = String(body.currentSummary ?? project.summary ?? '').trim();
    const idea = String(body.idea ?? '').trim();

    const contextLines = [
      `【项目名称】${project.name}${project.company ? `（${project.company}）` : ''}`,
      currentSummary ? `【当前简介】${currentSummary}` : '',
      idea ? `【补充说明】${idea.slice(0, 800)}` : '',
      endpoints.length > 0
        ? `【多端矩阵】\n${endpoints.map(ep => `- ${formatEndpointProfileBrief(ep)}`).join('\n')}`
        : '',
      reqs.length > 0
        ? `【项目已有需求（${reqs.length} 条）】\n${reqs
            .map(r => `- ${r.code} ${r.title}${r.summary ? `：${r.summary.slice(0, 80)}` : ''}`)
            .join('\n')}`
        : '',
      specs.length > 0
        ? `【项目规范关键词】${specs.map(s => s.label).filter(Boolean).join('、')}`
        : '',
    ].filter(Boolean);

    const systemPrompt =
      '你是一位资深产品总监（CPO），负责为产品工作台与对外预览站撰写高信息密度的「项目简介」。\n' +
      '必须严格遵守：\n' +
      '1. 字数控制在 100~220 字，2~4 句话或 1 段精炼纯文本，不要使用 Markdown 标题、加粗或列表符号；\n' +
      '2. 清晰写明：项目面向什么行业/业务、覆盖哪些业务端与核心角色、已沉淀的核心功能域；\n' +
      '3. 严禁空洞套话（如「赋能」「一站式」「全方位」「生态闭环」「智能化升级」「降本增效」），只写基于真实多端与需求的客观事实；\n' +
      '4. 直接输出简介纯文本，不要加任何开场白或解释。';

    const result = await callBuiltinLlmText(llm, {
      systemPrompt,
      userContent: `${contextLines.join('\n\n')}\n\n请生成/润色一份高信息密度的项目简介。`,
      maxTokens: 1024,
      temperature: 0.3,
    });
    if (!result.ok) return reply.code(result.status).send({ error: result.error });

    const summary = normalizePlainParagraph(result.text);
    if (!summary) {
      return reply.code(502).send({ error: '内置 AI 未生成有效项目简介，请重试' });
    }
    return { ok: true, model: result.model, summary };
  });

  // 2. POST /api/projects/:id/endpoints/polish-profile — Built-in AI Endpoint Profile Synthesizer
  app.post<{
    Params: { id: string };
    Body: {
      endpointId?: string;
      mode?: 'fill_empty' | 'refresh_all';
      name?: string;
      kind?: string;
      templateId?: string | null;
      idea?: string;
      currentProfile?: {
        description?: string;
        targetUsers?: string[];
        supportedFeatures?: string;
        navigationNotes?: string;
      };
    };
  }>('/api/projects/:id/endpoints/polish-profile', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug, name, company, summary FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as
      | { id: string; slug: string; name: string; company: string; summary: string }
      | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) return reply.code(400).send(MISSING_LLM_ERROR);

    const body = request.body ?? {};
    const mode: 'fill_empty' | 'refresh_all' = body.mode === 'refresh_all' ? 'refresh_all' : 'fill_empty';

    const epRow = body.endpointId
      ? (app.db
          .prepare('SELECT * FROM endpoints WHERE id = ? AND project_id = ?')
          .get(body.endpointId, project.id) as
          | {
              id: string;
              code: string;
              name: string;
              kind: string;
              template_id: string | null;
              description?: string;
              target_users_json?: string;
              supported_features?: string;
              navigation_notes?: string;
            }
          | undefined)
      : undefined;

    if (body.endpointId && !epRow) {
      return reply.code(404).send({ error: '端不存在或不属于当前项目' });
    }

    const epName = String(body.name ?? epRow?.name ?? '').trim();
    const epKind = String(body.kind ?? epRow?.kind ?? 'mobile').trim();
    if (!epName) {
      return reply.code(400).send({ error: '请先填写端名称，再调用内置 AI 归纳端画像' });
    }

    const templateId = body.templateId !== undefined ? body.templateId : epRow?.template_id;
    const tplRow = templateId
      ? (app.db
          .prepare('SELECT name, sop_rules FROM prototype_templates WHERE id = ? OR slug = ? LIMIT 1')
          .get(templateId, templateId) as { name: string; sop_rules: string } | undefined)
      : undefined;

    const epPages = epRow
      ? (app.db
          .prepare(
            `SELECT code, title, menu_path, spec_md FROM pages
             WHERE project_id = ? AND endpoint_id = ? AND deleted_at IS NULL
             ORDER BY sort_order ASC, code ASC LIMIT 40`
          )
          .all(project.id, epRow.id) as Array<{
          code: string;
          title: string;
          menu_path: string;
          spec_md: string;
        }>)
      : [];

    const epReqs = epRow
      ? (app.db
          .prepare(
            `SELECT code, title, summary FROM requirements
             WHERE project_id = ? AND deleted_at IS NULL
               AND (endpoint_id = ? OR endpoint_ids_json LIKE ?)
             ORDER BY updated_at DESC LIMIT 24`
          )
          .all(project.id, epRow.id, `%${epRow.id}%`) as Array<{
          code: string;
          title: string;
          summary: string;
        }>)
      : [];

    const cur = {
      description: String(body.currentProfile?.description ?? epRow?.description ?? '').trim(),
      targetUsers: Array.isArray(body.currentProfile?.targetUsers)
        ? body.currentProfile.targetUsers.map(String).filter(Boolean)
        : parseEndpointTargetUsersJson(epRow?.target_users_json),
      supportedFeatures: String(body.currentProfile?.supportedFeatures ?? epRow?.supported_features ?? '').trim(),
      navigationNotes: String(body.currentProfile?.navigationNotes ?? epRow?.navigation_notes ?? '').trim(),
    };

    const missingFields = [
      !cur.description ? 'description（端定位简介）' : null,
      cur.targetUsers.length === 0 ? 'targetUsers（面向角色）' : null,
      !cur.supportedFeatures ? 'supportedFeatures（已支持核心功能）' : null,
      !cur.navigationNotes ? 'navigationNotes（主导航与页面骨架说明）' : null,
    ].filter((x): x is string => Boolean(x));

    if (mode === 'fill_empty' && missingFields.length === 0) {
      return reply.code(400).send({ error: '当前端画像 4 项均已填写，如需更新请点击「从需求/页面全面更新」' });
    }

    const menuPaths = Array.from(new Set(epPages.map(p => p.menu_path).filter(Boolean))).slice(0, 20);

    const contextLines = [
      `【当前项目】${project.name}${project.company ? `（${project.company}）` : ''}`,
      project.summary ? `【项目简介】${project.summary.slice(0, 260)}` : '',
      `【目标终端】${epName}（形态：${epKind}${epRow?.code ? `，编码：${epRow.code}` : ''}）`,
      tplRow ? `【绑定原型 SOP 模板】${tplRow.name}（${String(tplRow.sop_rules || '').slice(0, 220)}）` : '',
      body.idea ? `【补充说明】${String(body.idea).trim().slice(0, 800)}` : '',
      epReqs.length > 0
        ? `【归属该端的需求（${epReqs.length} 条）】\n${epReqs
            .map(r => `- ${r.code} ${r.title}${r.summary ? `：${r.summary.slice(0, 70)}` : ''}`)
            .join('\n')}`
        : '',
      epPages.length > 0
        ? `【归属该端的原型页面（${epPages.length} 页）】\n${epPages
            .map(p => `- ${p.code} ${p.title}${p.menu_path ? `（菜单：${p.menu_path}）` : ''}`)
            .join('\n')}`
        : '',
      menuPaths.length > 0 ? `【已出现的菜单路径】${menuPaths.join('、')}` : '',
      mode === 'fill_empty'
        ? `【本次待补填空白字段】${missingFields.length > 0 ? missingFields.join('、') : '无'}`
        : '【模式】基于最新需求与页面全面更新端画像',
      `【当前已填内容】\n${JSON.stringify(cur, null, 2)}`,
    ].filter(Boolean);

    const systemPrompt =
      '你是一位资深产品架构师，负责为项目中的单个业务终端梳理高密度的「端业务画像」，供后续 AI Agent 设计原型、规划页面与导航骨架时直接引用。\n\n' +
      '必须严格遵守：\n' +
      '1. 事实优先：优先依据归属该端的已有需求、页面名称与 menu_path 归纳，绝不编造与项目无关的模块；禁止空洞套话。\n' +
      '2. 逐字段格式硬约束：\n' +
      '   - `description`（string）：1~3 句纯文本（40~120 字），说明该端的核心业务定位与使用场景，不带 Markdown。\n' +
      '   - `targetUsers`（string[]）：2~5 个精炼角色短名（每个 2~12 字），严禁带括号长解释、序号或逗号。\n' +
      '   - `supportedFeatures`（string）：使用「1. 」「2. 」数字编号的逐行纯文本清单（3~8 条，每条一行用 \\n 分隔），归纳该端已支持或已规划的核心功能模块，禁止 Markdown 加粗。\n' +
      '   - `navigationNotes`（string）：1~3 句说明该端的主导航结构（如左侧菜单分组、底部 Tab 栏、顶部全局操作区与典型入口布局），方便 Agent 画页面时保持导航一致。\n' +
      '3. 只输出合法 JSON 对象，键名严格为：description, targetUsers, supportedFeatures, navigationNotes。不要加任何解释或代码块包裹。';

    const llmRes = await callBuiltinLlmJson(llm, {
      systemPrompt,
      userPrompt: `${contextLines.join('\n\n')}\n\n请输出规范的端业务画像 JSON。`,
      maxTokens: 4096,
      temperature: 0.3,
    });
    if (!llmRes.ok) return reply.code(llmRes.status).send({ error: llmRes.error });

    const parsed = llmRes.parsed;
    const rawProfile = {
      description: normalizePlainParagraph(parsed.description),
      targetUsers: normalizeTargetUsersList(parsed.targetUsers, 8),
      supportedFeatures: normalizeNumberedLines(parsed.supportedFeatures, 10),
      navigationNotes: normalizePlainParagraph(parsed.navigationNotes),
    };

    const profile =
      mode === 'fill_empty'
        ? {
            description: cur.description ? '' : rawProfile.description,
            targetUsers: cur.targetUsers.length > 0 ? [] : rawProfile.targetUsers,
            supportedFeatures: cur.supportedFeatures ? '' : rawProfile.supportedFeatures,
            navigationNotes: cur.navigationNotes ? '' : rawProfile.navigationNotes,
          }
        : rawProfile;

    const hasProfileContent =
      Boolean(profile.description) ||
      profile.targetUsers.length > 0 ||
      Boolean(profile.supportedFeatures) ||
      Boolean(profile.navigationNotes);
    if (!hasProfileContent) {
      return reply.code(502).send({ error: '内置 AI 这次没有生成有效端画像内容，请补充说明后重试' });
    }

    return {
      ok: true,
      model: llmRes.model,
      mode,
      stats: { reqCount: epReqs.length, pageCount: epPages.length },
      profile,
    };
  });

  // 3. POST /api/ai-governance/pages/:pageId/humanize-copy — Built-in AI Page Microcopy Humanizer
  app.post<{
    Params: { pageId: string };
    Body: {
      tone?: 'concise' | 'friendly';
    };
  }>('/api/ai-governance/pages/:pageId/humanize-copy', async (request, reply) => {
    const bundle = extractPageCopyBundle(app.db, request.params.pageId, assetsRootDir);
    if (!bundle) return reply.code(404).send({ error: 'Page not found' });

    const pageRow = app.db
      .prepare('SELECT project_id FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.pageId) as { project_id: string } | undefined;
    if (!pageRow) return reply.code(404).send({ error: 'Page not found' });

    const llm = loadActiveLlmConfig(app, pageRow.project_id);
    if (!llm) return reply.code(400).send(MISSING_LLM_ERROR);

    const tone = request.body?.tone === 'friendly' ? 'friendly' : 'concise';
    const rawSpecMd = bundle.specMd || '';
    const specTooLongForRewrite = rawSpecMd.length > 3000;
    const allowedCopyCandidates = new Set<string>([
      ...bundle.extractedTexts.headings,
      ...bundle.extractedTexts.buttons,
      ...bundle.extractedTexts.placeholders,
      ...bundle.extractedTexts.longHelperSentences,
    ].map(s => s.trim()).filter(Boolean));

    const systemPrompt =
      '你是一位资深 UX Writing（界面微文案）专家，负责把原型页面里“说明书味/AI 废话味”的文案改成自然、克制、一眼看懂的人话。\n\n' +
      '必须严格遵守：\n' +
      '1. `replacements`（Array<{from, to}>）：从提供的页面文案中挑出最需要润色的 2~10 处（长提示句、空状态、报错、冗长按钮或标题）。\n' +
      '   - `from` 必须**逐字精确匹配**输入的原始文案，否则前端无法替换！\n' +
      '   - `to` 为润色后的精炼纯文本人话，严禁包含任何 HTML 标签（< 或 >），保持语义不变，不编造新功能或假数字；\n' +
      `   - 风格：${tone === 'friendly' ? '温和自然、面向 C 端用户的友好口吻' : '干练克制、面向 B 端/业务人员的直白口吻'}。\n` +
      (specTooLongForRewrite
        ? '2. `specMd`（string）：当前页面交互说明较长，为避免截断丢失条款，请固定返回空字符串 ""，仅专注润色 `replacements`。\n'
        : '2. `specMd`（string）：若原页面有右侧交互说明，去 AI 味润色并保留全部业务规则与结构；若原说明为空，返回空字符串 ""。\n') +
      '3. 只输出合法 JSON 对象，键名严格为：replacements, specMd。不要加任何解释或代码块。';

    const userPrompt =
      `【页面】${bundle.pageCode} · ${bundle.pageTitle}\n` +
      `【页面标题】${bundle.extractedTexts.headings.join(' / ') || '无'}\n` +
      `【按钮文案】${bundle.extractedTexts.buttons.join(' / ') || '无'}\n` +
      `【输入占位提示】${bundle.extractedTexts.placeholders.join(' / ') || '无'}\n` +
      `【偏长说明句与空状态/报错提示（重点润色候选）】\n${bundle.extractedTexts.longHelperSentences.map(s => `- ${s}`).join('\n') || '无'}\n\n` +
      (specTooLongForRewrite
        ? '【当前右侧交互说明 specMd】内容超过 3000 字，本次跳过润色以防截断丢失，specMd 请返回 ""。\n\n'
        : `【当前右侧交互说明 specMd】\n${rawSpecMd || '（空）'}\n\n`) +
      '请输出 JSON 对象（replacements 中每条 from 必须精确复制上面出现过的原文）。';

    const llmRes = await callBuiltinLlmJson(llm, {
      systemPrompt,
      userPrompt,
      // Only rewriting an existing description needs a normally ended reply; wording suggestions, or a
      // first description for an empty page, do not.
      requireStop: !specTooLongForRewrite && rawSpecMd.trim().length > 0,
      maxTokens: 4096,
      temperature: 0.3,
    });
    if (!llmRes.ok) return reply.code(llmRes.status).send({ error: llmRes.error });

    const rawPairs = Array.isArray(llmRes.parsed.replacements) ? llmRes.parsed.replacements : [];
    const replacements: Array<{ from: string; to: string }> = [];
    const seenFrom = new Set<string>();
    for (const item of rawPairs) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const from = String(obj.from ?? '').trim();
      const to = String(obj.to ?? '').trim();
      // Security: only accept `from` that actually came from extracted UI copy candidates, and disallow HTML tags in `to`.
      if (
        from &&
        to &&
        from !== to &&
        allowedCopyCandidates.has(from) &&
        !/[<>]/.test(to) &&
        !seenFrom.has(from)
      ) {
        seenFrom.add(from);
        replacements.push({ from, to });
      }
      if (replacements.length >= 12) break;
    }

    const specMd =
      !specTooLongForRewrite && typeof llmRes.parsed.specMd === 'string' && llmRes.parsed.specMd.trim()
        ? llmRes.parsed.specMd.trim()
        : rawSpecMd;

    return { ok: true, model: llmRes.model, replacements, specMd, specMdSkipped: specTooLongForRewrite };
  });

  // 4. POST /api/projects/:id/pages/:pageId/polish-spec — Built-in AI Page Spec & Change Note Generator
  app.post<{
    Params: { id: string; pageId: string };
    Body: {
      idea?: string;
      currentSpecMd?: string;
      currentChangeNote?: string;
      title?: string;
      menuPath?: string;
      changeRole?: string;
    };
  }>('/api/projects/:id/pages/:pageId/polish-spec', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, name, company, summary FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as { id: string; name: string; company: string; summary: string } | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const page = app.db
      .prepare('SELECT * FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(request.params.pageId, project.id) as
      | {
          id: string;
          requirement_id: string;
          endpoint_id: string | null;
          code: string;
          title: string;
          menu_path: string;
          change_role: string;
          change_note: string;
          spec_md: string;
        }
      | undefined;
    if (!page) return reply.code(404).send({ error: 'Page not found' });

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) return reply.code(400).send(MISSING_LLM_ERROR);

    const reqRow = app.db
      .prepare('SELECT code, title, summary, jtbd_json FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(page.requirement_id, project.id) as
      | { code: string; title: string; summary: string; jtbd_json: string | null }
      | undefined;

    const epRow = page.endpoint_id
      ? (app.db
          .prepare(
            'SELECT code, code_prefix, name, kind, description, target_users_json, supported_features, navigation_notes FROM endpoints WHERE id = ? AND project_id = ?'
          )
          .get(page.endpoint_id, project.id) as
          | {
              code: string;
              code_prefix: string;
              name: string;
              kind: string;
              description?: string;
              target_users_json?: string;
              supported_features?: string;
              navigation_notes?: string;
            }
          | undefined)
      : undefined;

    const editable = readEditableDraft(app.db, 'page_html', page.id, assetsRootDir);
    const htmlSummary = extractHtmlPageSummary(editable.current?.content ?? '', 3400);

    const body = request.body ?? {};
    const pageTitle = String(body.title ?? page.title).trim();
    const menuPath = String(body.menuPath ?? page.menu_path ?? '').trim();
    const changeRole = String(body.changeRole ?? page.change_role ?? 'new').trim();
    const currentSpecMd = String(body.currentSpecMd ?? page.spec_md ?? '').trim();
    const currentChangeNote = String(body.currentChangeNote ?? page.change_note ?? '').trim();
    // The reply replaces the whole page description, so the model must see all of it — never a prefix.
    if (currentSpecMd.length > PAGE_SPEC_LIMIT) {
      return reply.code(422).send({ error: `当前页面说明超过 ${PAGE_SPEC_LIMIT} 字，AI 整理会遗漏后半部分，请先精简或分段后再试` });
    }

    const contextLines = [
      `【所属项目】${project.name}${project.company ? `（${project.company}）` : ''}`,
      epRow ? `【所属终端】${formatEndpointProfileBrief(epRow)}` : '',
      reqRow ? `【所属需求】${reqRow.code} ${reqRow.title}${reqRow.summary ? `（${reqRow.summary.slice(0, 120)}）` : ''}` : '',
      `【目标页面】${page.code} ${pageTitle}${menuPath ? `（菜单路径：${menuPath}）` : ''}，变更角色：${changeRole}`,
      body.idea ? `【补充说明】${String(body.idea).trim().slice(0, 800)}` : '',
      currentSpecMd ? `【当前已有页面说明】\n${currentSpecMd}` : '',
      currentChangeNote ? `【当前变更说明】${currentChangeNote}` : '',
      htmlSummary ? `【页面原型 HTML 结构摘录】\n${htmlSummary}` : '【提示】当前页面暂无 HTML 原型草稿，请结合需求与页面标题生成结构化交互说明。',
    ].filter(Boolean);

    const systemPrompt =
      '你是一位资深产品经理，负责为原型页面编写精炼、研发和测试可直接对照开发的「页面规格与文案（specMd）」及一句话「版本变更说明（changeNote）」。\n\n' +
      '必须严格遵守：\n' +
      '1. `specMd`（string）：严格按以下两个二级标题组织，方便系统自动拆分为评审站与工作台的「校验提示与文案」和「交互逻辑与页面说明」卡片：\n' +
      '   - `## 校验与文案`：使用无序列表，每条格式为 `- **触发场景**：精确提示文案`（如必填校验失败、提交成功 Toast、网络异常/空态提示，研发可直接一键复制）；\n' +
      '   - `## 交互逻辑与页面说明`：简明列出核心操作入口、关键字段/金额计算口径、显隐条件、边界/异常态与权限限制；\n' +
      '   严禁空洞套话，严禁写「上下游页面跳转见左右流转卡片」「本期流转/全站总览」等旧版占位话术，不编造原型与需求中不存在的接口名或假数据。\n' +
      '2. `changeNote`（string）：1 句话（15~50 字）概括本页面本次新增或改动的核心要点，纯文本无换行。\n' +
      '3. 只输出合法 JSON 对象，键名严格为：specMd, changeNote。不要加任何解释或代码块包裹。';

    const llmRes = await callBuiltinLlmJson(llm, {
      systemPrompt,
      userPrompt: `${contextLines.join('\n\n')}\n\n请输出合法 JSON 对象。`,
      requireStop: true,
      maxTokens: 4096,
      temperature: 0.3,
    });
    if (!llmRes.ok) return reply.code(llmRes.status).send({ error: llmRes.error });

    const specMd = typeof llmRes.parsed.specMd === 'string' ? llmRes.parsed.specMd.trim() : '';
    const changeNote = normalizePlainParagraph(llmRes.parsed.changeNote).replace(/\s+/g, ' ').slice(0, 120);
    if (!specMd && !changeNote) {
      return reply.code(502).send({ error: '内置 AI 未生成有效页面说明，请重试' });
    }
    return { ok: true, model: llmRes.model, specMd, changeNote };
  });

  // 5. POST /api/projects/:id/release-logs/polish — Built-in AI Release Log Drafter
  app.post<{
    Params: { id: string };
    Body: {
      requirementIds?: string[];
      audience?: 'team' | 'business';
      currentTitle?: string;
      currentContent?: string;
      idea?: string;
    };
  }>('/api/projects/:id/release-logs/polish', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, name, company FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as { id: string; name: string; company: string } | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) return reply.code(400).send(MISSING_LLM_ERROR);

    const body = request.body ?? {};
    const allReqIds = Array.isArray(body.requirementIds) ? body.requirementIds.filter(Boolean) : [];
    const reqIds = allReqIds.slice(0, 50);
    const reqRows =
      reqIds.length > 0
        ? (app.db
            .prepare(
              `SELECT id, code, title, summary, jtbd_json, confirmed_version
               FROM requirements
               WHERE project_id = ? AND deleted_at IS NULL AND id IN (${reqIds.map(() => '?').join(',')})
               ORDER BY updated_at DESC`
            )
            .all(project.id, ...reqIds) as Array<{
            id: string;
            code: string;
            title: string;
            summary: string;
            jtbd_json: string | null;
            confirmed_version: number;
          }>)
        : [];

    if (
      reqRows.length === 0 &&
      !String(body.idea ?? '').trim() &&
      !String(body.currentTitle ?? '').trim() &&
      !String(body.currentContent ?? '').trim()
    ) {
      return reply.code(400).send({ error: '请先勾选本次发版关联的需求，或输入更新标题/发版要点' });
    }

    const reqDetails = reqRows.map(r => {
      let goal = '';
      let inScope = '';
      if (r.jtbd_json) {
        try {
          const parsed = JSON.parse(r.jtbd_json) as Record<string, unknown>;
          if (typeof parsed.goal === 'string') goal = parsed.goal.trim().slice(0, 140);
          if (typeof parsed.inScope === 'string') inScope = parsed.inScope.replace(/\s+/g, ' ').trim().slice(0, 180);
        } catch {
          // ignore
        }
      }
      const pages = app.db
        .prepare('SELECT code, title FROM pages WHERE requirement_id = ? AND deleted_at IS NULL ORDER BY code ASC LIMIT 10')
        .all(r.id) as Array<{ code: string; title: string }>;
      return [
        `- ${r.code} ${r.title}${r.confirmed_version > 0 ? ` (v${r.confirmed_version})` : ''}`,
        r.summary ? `  摘要：${r.summary}` : '',
        goal ? `  目标：${goal}` : '',
        inScope ? `  范围：${inScope}` : '',
        pages.length > 0 ? `  涉及页面：${pages.map(p => `${p.code} ${p.title}`).join('、')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    });

    const audience = body.audience === 'business' ? 'business' : 'team';
    const systemPrompt =
      '你是一位资深产品负责人，负责根据本次迭代关联的需求清单撰写清晰、克制、可读性强的「发版更新日志」。\n\n' +
      '必须严格遵守：\n' +
      '1. `title`（string）：精炼的发版标题（15~36 字），概括本次核心更新主题（如「服务商对账单与结算流程上线」）。\n' +
      '2. `content`（string）：结构化纯文本日志（使用「1. 」「2. 」分条列出核心变更与涉及页面/端），禁止空洞套话；\n' +
      `   - 受众口吻：${
        audience === 'business'
          ? '面向业务方与客户：聚焦用户可感知的新能力与操作变化，少用内部技术黑话。'
          : '面向研发/测试/项目团队：明确列出需求编号、核心能力改动与涉及页面编号，便于核对验收。'
      }\n` +
      '3. 只输出合法 JSON 对象，键名严格为：title, content。不要加任何解释或代码块包裹。';

    const userPrompt = [
      `【所属项目】${project.name}${project.company ? `（${project.company}）` : ''}`,
      body.currentTitle ? `【当前标题】${body.currentTitle}` : '',
      body.currentContent ? `【当前草稿】${body.currentContent}` : '',
      body.idea ? `【补充说明】${String(body.idea).trim().slice(0, 600)}` : '',
      reqDetails.length > 0 ? `【本次发版关联需求（${reqDetails.length} 条）】\n${reqDetails.join('\n')}` : '',
      '请生成发版更新日志 JSON。',
    ]
      .filter(Boolean)
      .join('\n\n');

    const llmRes = await callBuiltinLlmJson(llm, {
      systemPrompt,
      userPrompt,
      maxTokens: 2048,
      temperature: 0.3,
    });
    if (!llmRes.ok) return reply.code(llmRes.status).send({ error: llmRes.error });

    const title = normalizePlainParagraph(llmRes.parsed.title).replace(/\s+/g, ' ').slice(0, 80);
    const content = typeof llmRes.parsed.content === 'string' ? llmRes.parsed.content.trim() : '';
    if (!title && !content) {
      return reply.code(502).send({ error: '内置 AI 未生成有效发版日志，请重试' });
    }
    return { ok: true, model: llmRes.model, title, content };
  });

  // 6. POST /api/projects/:id/specs/extract-candidates — Built-in AI Spec Miner from Requirements & PRDs
  app.post<{
    Params: { id: string };
    Body: {
      kind?: 'glossary' | 'persona' | 'field_constraint';
      requirementIds?: string[];
    };
  }>('/api/projects/:id/specs/extract-candidates', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, name, company, summary FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as { id: string; name: string; company: string; summary: string } | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) return reply.code(400).send(MISSING_LLM_ERROR);

    const kind: 'glossary' | 'persona' | 'field_constraint' =
      request.body?.kind === 'persona' || request.body?.kind === 'field_constraint'
        ? request.body.kind
        : 'glossary';

    const existingSpecs = app.db
      .prepare(
        `SELECT key, label FROM project_standard_overrides WHERE project_id = ? AND kind = ?`
      )
      .all(project.id, kind) as Array<{ key: string; label: string }>;
    const existingKeys = new Set(existingSpecs.map(s => s.key.toLowerCase()));
    const existingLabels = new Set(existingSpecs.map(s => s.label.toLowerCase()));

    const requestedReqIds = Array.isArray(request.body?.requirementIds)
      ? request.body.requirementIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 20)
      : [];

    const reqRows = (
      requestedReqIds.length > 0
        ? app.db
            .prepare(
              `SELECT id, code, title, summary, jtbd_json FROM requirements
               WHERE project_id = ? AND deleted_at IS NULL AND id IN (${requestedReqIds.map(() => '?').join(',')})
               ORDER BY updated_at DESC`
            )
            .all(project.id, ...requestedReqIds)
        : app.db
            .prepare(
              `SELECT id, code, title, summary, jtbd_json FROM requirements
               WHERE project_id = ? AND deleted_at IS NULL
               ORDER BY updated_at DESC LIMIT 12`
            )
            .all(project.id)
    ) as Array<{
      id: string;
      code: string;
      title: string;
      summary: string;
      jtbd_json: string | null;
    }>;

    if (reqRows.length === 0) {
      return reply.code(400).send({ error: '当前项目暂无匹配的需求或 PRD 内容可供提炼规范' });
    }

    const materialParts: string[] = [];
    let prdBudgetRemaining = 5000;
    for (const r of reqRows) {
      const lines = [`### ${r.code} ${r.title}`];
      if (r.summary) lines.push(`摘要：${r.summary}`);
      if (r.jtbd_json) lines.push(`结构化定义：${r.jtbd_json.slice(0, 450)}`);
      if (prdBudgetRemaining > 400) {
        const draft = app.db
          .prepare(
            `SELECT content FROM working_drafts WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current' LIMIT 1`
          )
          .get(r.id) as { content?: string } | undefined;
        const prd = String(draft?.content ?? '').trim();
        if (prd) {
          const slice = extractPrioritizedPrdContext(prd, Math.min(1400, prdBudgetRemaining));
          lines.push(`PRD 摘录：\n${slice}`);
          prdBudgetRemaining -= slice.length;
        }
      }
      materialParts.push(lines.join('\n'));
    }

    const schemaByKind: Record<typeof kind, string> = {
      glossary:
        '提炼 3~6 个本项目高频核心业务术语（glossary）。每条对象格式：{"key": "英文snake_case标识", "label": "中文术语名", "value": {"description": "清晰业务定义与边界说明（1~2句）", "alias": "别名/英文缩写（可选）"}}',
      persona:
        '提炼 2~5 个本项目核心用户/业务角色画像（persona）。每条对象格式：{"key": "英文snake_case标识", "label": "角色名称", "value": {"description": "角色定位、所属端与核心诉求（1~2句）", "permissions": "典型权限边界与高频操作（1~2句）"}}',
      field_constraint:
        '提炼 3~6 个跨页面复用的关键业务字段约束（field_constraint，如单号、金额、账期、状态枚举）。每条对象格式：{"key": "英文snake_case字段名", "label": "字段中文名", "value": {"fieldType": "code|currency|phone|datetime|enum|string|integer|number|boolean 之一", "generationRule": "格式/校验/生成规则", "example": "示例值", "displayStyle": "link_primary|monospace|right_tabular|badge|masked|plain 之一", "description": "业务含义与一致性说明"}}',
    };

    const systemPrompt =
      '你是一位资深产品架构师，负责从项目已有的需求定义与 PRD 正文中提炼可跨需求复用的「项目规范资产」，供团队与 AI Agent 长期遵循。\n\n' +
      '必须严格遵守：\n' +
      `1. ${schemaByKind[kind]}\n` +
      '2. 严禁重复输出【项目规范库已存在项】里已有的 key 或名称；只提炼项目中真实出现、具有长期复用价值的条目，绝不凭空编造。\n' +
      '3. 只输出合法 JSON 对象：{"candidates": [ ... ]}。不要加任何解释或代码块包裹。';

    const userPrompt = [
      `【项目】${project.name}${project.company ? `（${project.company}）` : ''}`,
      project.summary ? `【项目简介】${project.summary.slice(0, 220)}` : '',
      existingSpecs.length > 0
        ? `【项目规范库已存在项（严禁重复）】${existingSpecs.map(s => `${s.label}(${s.key})`).join('、')}`
        : '【项目规范库已存在项】暂无',
      `【项目需求与 PRD 语料】\n${materialParts.join('\n\n')}`,
      '请输出候选规范 JSON 对象。',
    ]
      .filter(Boolean)
      .join('\n\n');

    const llmRes = await callBuiltinLlmJson(llm, {
      systemPrompt,
      userPrompt,
      maxTokens: 4096,
      temperature: 0.25,
    });
    if (!llmRes.ok) return reply.code(llmRes.status).send({ error: llmRes.error });

    const rawList = Array.isArray(llmRes.parsed.candidates) ? llmRes.parsed.candidates : [];
    const candidates: Array<{ key: string; label: string; value: Record<string, string> }> = [];
    const seen = new Set<string>();

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawKey = String(obj.key ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
      const label = normalizePlainParagraph(obj.label).slice(0, 40);
      if (!rawKey || !label) continue;
      if (existingKeys.has(rawKey) || existingLabels.has(label.toLowerCase()) || seen.has(rawKey)) continue;
      seen.add(rawKey);

      const rawVal = obj.value && typeof obj.value === 'object' && !Array.isArray(obj.value)
        ? (obj.value as Record<string, unknown>)
        : {};
      const cleanVal: Record<string, string> = {};
      for (const [vk, vv] of Object.entries(rawVal)) {
        const str = normalizePlainParagraph(vv);
        if (str) cleanVal[vk] = str;
      }
      if (Object.keys(cleanVal).length === 0) continue;
      candidates.push({ key: rawKey, label, value: cleanVal });
      if (candidates.length >= 8) break;
    }

    return { ok: true, model: llmRes.model, kind, candidates };
  });
}
