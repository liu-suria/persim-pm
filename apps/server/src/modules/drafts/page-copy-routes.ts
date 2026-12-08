import type { FastifyInstance } from 'fastify';
import type { PageCopyBundleResponse } from '@persim/shared';
import { nowIso } from '../../utils/ids.js';
import { callBuiltinLlmJson } from '../builtin-ai/core.js';
import { MISSING_LLM_ERROR, loadActiveLlmConfig } from '../builtin-ai/model-config.js';
import { runTransaction } from '../../db/connection.js';
import { copyRevision, extractPageCopyBundle, readPageCopyHtml, replacePageCopy } from './page-copy.js';
import { readHead } from '../prototype-v2/heads.js';
import { commitNewPageContent, commitPageHtmlEdit } from '../prototype-v2/new-page-content.js';
import { CommandError } from '../../utils/command.js';
import { readLegacyPageSource } from './legacy-page-source.js';

/**
 * A page's interface copy: read it as a bundle, let the built-in model propose plainer wording,
 * and apply chosen replacements to the working draft. Paths keep their /api/ai-governance prefix.
 */
export function registerPageCopyRoutes(app: FastifyInstance, options: { assetsRootDir: string }): void {
  const { assetsRootDir } = options;

  app.get<{ Params: { pageId: string } }>(
    '/api/ai-governance/pages/:pageId/copy-bundle',
    async (request, reply) => {
      const bundle = extractPageCopyBundle(app.db, request.params.pageId, assetsRootDir);
      if (!bundle) return reply.code(404).send({ error: '页面不存在' });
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
    const pageId = request.params.pageId;
    const body = request.body ?? {};
    const pairs = body.replacements ?? [];
    if (!Array.isArray(pairs) || pairs.some(p => !p || typeof p.from !== 'string' || typeof p.to !== 'string')) {
      return reply.code(400).send({ error: '文案替换须提供原文与新文案' });
    }
    // The note is sent back whole, so it must say which revision it was read at, or it could replace a note
    // someone saved meanwhile.
    if (typeof body.specMd === 'string' && typeof body.expectedRevision !== 'string') {
      return reply.code(428).send({ error: '请重新读取文案包后再回写页面旁注' });
    }
    // Read, compare and write in one transaction. Replaced copy is new page content: a v2 revision (other
    // package files kept) through the gate, or, for a page without a head, its first package carrying the
    // files the legacy screen loads. A refusal (409 / 422) changes neither the page nor its note.
    return runTransaction(app.db, () => {
      const page = app.db
        .prepare('SELECT id, project_id, spec_md FROM pages WHERE id = ? AND deleted_at IS NULL')
        .get(pageId) as { id: string; project_id: string; spec_md: string | null } | undefined;
      if (!page) throw new CommandError('页面不存在', 404);
      const spec = page.spec_md || '';
      const html = readPageCopyHtml(app.db, page.id, assetsRootDir);
      const revision = copyRevision(html, spec);
      if (body.expectedRevision !== undefined && body.expectedRevision !== revision) {
        throw new CommandError('页面正文或旁注已更新，请重新读取文案包', 409);
      }
      const next = replacePageCopy(html, pairs);
      if (body.preview === true) return { revision, changes: next.changes, replacedCount: next.count };
      if (next.count > 0) {
        const edit = { projectId: page.project_id, pageId: page.id, actor: 'copy-advisor', origin: 'editor' as const,
          rejectedPrefix: '替换后的页面未通过原子原型 v2 门禁，未保存：' };
        if (readHead(app.db, page.id)) commitPageHtmlEdit(app.db, { ...edit, html: next.html });
        else {
          const source = readLegacyPageSource(app.db, assetsRootDir, page.id, next.html);
          commitNewPageContent(app.db, { ...edit, html: source?.html ?? next.html, assets: source?.assets });
        }
      }
      if (typeof body.specMd === 'string' && body.specMd.trim() !== spec) {
        app.db.prepare('UPDATE pages SET spec_md = ?, updated_at = ? WHERE id = ?').run(body.specMd.trim(), nowIso(), page.id);
      }
      return { ok: true, replacedCount: next.count };
    });
  });

  // 3. POST /api/ai-governance/pages/:pageId/humanize-copy — Built-in AI Page Microcopy Humanizer
  app.post<{
    Params: { pageId: string };
    Body: {
      tone?: 'concise' | 'friendly';
    };
  }>('/api/ai-governance/pages/:pageId/humanize-copy', async (request, reply) => {
    const bundle = extractPageCopyBundle(app.db, request.params.pageId, assetsRootDir);
    if (!bundle) return reply.code(404).send({ error: '页面不存在' });

    const pageRow = app.db
      .prepare('SELECT project_id FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.pageId) as { project_id: string } | undefined;
    if (!pageRow) return reply.code(404).send({ error: '页面不存在' });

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
}
