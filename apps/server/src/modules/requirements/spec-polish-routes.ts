import type { FastifyInstance } from 'fastify';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { MISSING_LLM_ERROR, loadActiveLlmConfig } from '../builtin-ai/model-config.js';
import { extractHtmlPageSummary, formatEndpointProfileBrief } from '../builtin-ai/prompt-context.js';
import { normalizePlainParagraph } from '../builtin-ai/requirement-fields.js';
import { readEditableDraft } from '../drafts/service.js';

const PAGE_SPEC_LIMIT = 12000;

/** The built-in model drafts a page's spec notes from its working draft and endpoint profile. */
export function registerSpecPolishRoutes(app: FastifyInstance, options: { assetsRootDir: string }): void {
  const { assetsRootDir } = options;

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
}
