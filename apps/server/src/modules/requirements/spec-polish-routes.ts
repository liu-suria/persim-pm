import type { FastifyInstance } from 'fastify';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { MISSING_LLM_ERROR, loadActiveLlmConfig } from '../builtin-ai/model-config.js';
import { extractHtmlPageSummary, formatEndpointProfileBrief } from '../builtin-ai/prompt-context.js';
import { normalizePlainParagraph } from '../builtin-ai/requirement-fields.js';
import { readEditableDraft } from '../drafts/service.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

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
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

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
      '你是一位资深产品经理，负责为原型页面编写精炼、研发和测试可直接对照开发的「5 维零废话页面规格（specMd）」及一句话「版本变更说明（changeNote）」。\n\n' +
      '必须严格遵守：\n' +
      '1. `specMd`（string）：严格按以下四个二级标题组织（无对应内容的章节可省略，绝不凑字数），系统会自动拆分为右侧双栏 Bento 规格卡片：\n' +
      '   - `## 字段约束与输入规则`（仅含表单/搜索/筛选/选择/开关控件的页面填写）：无序列表，每条严格格式 `- **字段名** | 必填/选填/规则 | 具体长度、格式、范围、默认值或频控规则`（如 `- **订单备注** | 选填 | 0~200字，超出自动截断`）；\n' +
      '   - `## 业务与交互规则`：无序列表 `- **规则标题**：具体说明`，只写本页真实金额计算公式、字段/状态联动、提交后流转动作与权限口径；\n' +
      '   - `## 校验提示与文案`：无序列表 `- **触发场景**：精确提示文案`（不加反引号，研发可直接一键复制；严禁写「操作成功」「请完善必填项」等泛化空话）；\n' +
      '   - `## 状态与异常边界`：无序列表 `- **边界/异常场景**：具体界面表现与兜底处理`（如空态、超区不可服务、时段过期、防连点、未登录/弱网降级）；\n' +
      '   严禁空洞套话，严禁写「上下游页面跳转见左右流转卡片」「触控热区 >=44px」「未提及模块保持不变」等废话，严禁在已上线改版页保留旧版「占位页/功能筹备中」文案，不要在 `specMd` 中重复写 `## 本次改版要点`（由 `changeNote` 单独承载）。\n' +
      '2. `changeNote`（string）：1 句话（15~55 字）概括本页面本次新增或改动的核心要点，纯文本无换行。\n' +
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
