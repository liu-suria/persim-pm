import type { DatabaseSync } from 'node:sqlite';
import { untrustedMaterial, untrustedPolicy } from '../../utils/untrusted-material.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { readEditableDraft } from './service.js';
import { sha256 } from '../../utils/ids.js';

export function copyRevision(html: string, spec: string) {
  return sha256(JSON.stringify([html, spec]));
}

type CopySlot = { start: number; end: number; text: string; group: 'headings' | 'buttons' | 'placeholders' | 'longHelperSentences' };

function copySlots(html: string): CopySlot[] {
  const slots: CopySlot[] = [];
  const stack: string[] = [];
  const tokens = /<!--[\s\S]*?(?:-->|$)|<\/?[\w!:-]+(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</g;
  const raw = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'template', 'noscript', 'svg', 'math']);
  function add(text: string, offset: number, group: CopySlot['group']) {
    const value = text.trim();
    if (!value) return;
    const start = offset + text.indexOf(value);
    slots.push({ text: value, start, end: start + value.length, group });
  }
  let token: RegExpExecArray | null;
  while ((token = tokens.exec(html))) {
    const [s] = token;
    const tag = /^<(\/?)([\w:-]+)/.exec(s);
    if (tag) {
      const name = tag[2].toLowerCase();
      if (tag[1]) {
        const at = stack.lastIndexOf(name);
        if (at >= 0) stack.length = at;
      } else {
        const attrs = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        for (const attr of s.slice(tag[0].length).matchAll(attrs)) {
          if (attr[1].toLowerCase() !== 'placeholder' || attr[2] === undefined && attr[3] === undefined) continue;
          add(attr[2] ?? attr[3], token.index + tag[0].length + attr.index + attr[0].indexOf(attr[2] !== undefined ? '"' : "'") + 1, 'placeholders');
        }
        if (raw.has(name)) {
          if ((name === 'svg' || name === 'math') && s.endsWith('/>')) continue;
          // Raw-text contents may themselves contain apparent tags. Resume only at the real end tag.
          const close = new RegExp('</' + name + '\\s*>', 'ig');
          close.lastIndex = token.index + s.length;
          const end = close.exec(html);
          if (!end) break;
          tokens.lastIndex = close.lastIndex;
          continue;
        }
        if (!/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(name)) stack.push(name);
      }
    } else if (!s.startsWith('<')) {
      const group = stack.includes('button') ? 'buttons' : stack.some(name => /^h[1-6]$/.test(name)) ? 'headings' : 'longHelperSentences';
      add(s, token.index, group);
    }
  }
  return slots;
}

export function extractCopyTexts(html: string) {
  const texts = { headings: new Set<string>(), buttons: new Set<string>(), placeholders: new Set<string>(), longHelperSentences: new Set<string>() };
  const limits = { headings: 15, buttons: 20, placeholders: 15, longHelperSentences: 18 };
  for (const slot of copySlots(html)) {
    if (slot.group === 'longHelperSentences' && (slot.text.length < 18 || slot.text.length > 90)) continue;
    if (texts[slot.group].size < limits[slot.group]) texts[slot.group].add(slot.text);
  }
  return { headings: [...texts.headings], buttons: [...texts.buttons], placeholders: [...texts.placeholders], longHelperSentences: [...texts.longHelperSentences] };
}

export function replacePageCopy(html: string, replacements: Array<{ from: string; to: string }>) {
  const pairs = new Map(replacements.filter(p => p.from.trim()).map(p => [p.from.trim(), p.to.trim()]));
  const parts: string[] = [];
  let cursor = 0;
  const changes: Array<{ start: number; end: number; from: string; to: string }> = [];
  for (const slot of copySlots(html)) {
    const to = pairs.get(slot.text);
    if (to === undefined || to === slot.text) continue;
    const encoded = to.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    parts.push(html.slice(cursor, slot.start), slot.group === 'placeholders' ? encoded.replaceAll('"', '&quot;').replaceAll("'", '&#39;') : encoded);
    cursor = slot.end;
    changes.push({ start: slot.start, end: slot.end, from: slot.text, to });
  }
  return { html: parts.join('') + html.slice(cursor), count: changes.length, changes };
}

export function readPageCopyHtml(db: DatabaseSync, pageId: string, assetsRootDir?: string) {
  const editable = readEditableDraft(
    db,
    'page_html',
    pageId,
    assetsRootDir ?? resolveAssetsRootDir(db.location())
  );
  let html = editable.current?.content ?? '';
  if (!html) {
    const ms = db
      .prepare(
        `SELECT content FROM milestones
         WHERE entity_type = 'page_html' AND entity_id = ?
         ORDER BY version DESC LIMIT 1`
      )
      .get(pageId) as { content: string } | undefined;
    html = ms?.content ?? '';
  }
  return html;
}

export function extractPageCopyBundle(
  db: DatabaseSync,
  pageId: string,
  assetsRootDir?: string
): {
  projectId: string;
  pageId: string;
  pageCode: string;
  pageTitle: string;
  endpointName: string;
  requirementTitle: string;
  extractedTexts: {
    headings: string[];
    buttons: string[];
    placeholders: string[];
    longHelperSentences: string[];
  };
  specMd: string;
  advisorPrompt: string;
  revision: string;
} | null {
  const page = db
    .prepare(
      `SELECT p.id, p.project_id, p.code, p.title, p.menu_path, p.spec_md,
              e.name AS endpoint_name, e.kind AS endpoint_kind,
              r.code AS req_code, r.title AS req_title, r.summary AS req_summary
       FROM pages p
       LEFT JOIN endpoints e ON e.id = p.endpoint_id
       LEFT JOIN requirements r ON r.id = p.requirement_id
       WHERE p.id = ?`
    )
    .get(pageId) as
    | {
        id: string;
        project_id: string;
        code: string;
        title: string;
        menu_path: string;
        spec_md: string;
        endpoint_name: string | null;
        endpoint_kind: string | null;
        req_code: string | null;
        req_title: string | null;
        req_summary: string | null;
      }
    | undefined;
  if (!page) return null;

  const html = readPageCopyHtml(db, pageId, assetsRootDir);
  const { headings, buttons, placeholders, longHelperSentences } = extractCopyTexts(html);

  const advisorPrompt = [
    `# UI 微文案与交互“去说明书味”顾问审校单`,
    ``,
    untrustedPolicy,
    untrustedMaterial([
    `- **目标页面**：\`${page.code}\` ${page.title}（所属端：${page.endpoint_name || '默认端'} / 目录：${page.menu_path || '根目录'}）`,
    `- **所属需求与用户目的**：${page.req_code ? `${page.req_code} ` : ''}${page.req_title || '未命名'} —— ${page.req_summary || '让用户高效理解当前状态并顺畅完成核心业务动作'}`,
    ``,
    `## 当前页面文案快照`,
    `- **标题层级**：${headings.join(' / ') || '（无）'}`,
    `- **操作按钮**：${buttons.join(' / ') || '（无）'}`,
    `- **输入占位符**：${placeholders.join(' / ') || '（无）'}`,
    `- **说明与空状态长句**：`,
    ...(longHelperSentences.length > 0 ? longHelperSentences.map(s => `  - 「${s}」`) : ['  - （无）']),
    ``,
    `## 当前右侧校验与交互说明 (specMd)`,
    page.spec_md?.trim() || '（当前为空）'
    ].join('\n')),
    ``,
    `---`,
    `## 请你作为资深产品文案与交互顾问完成以下改写：`,
    `1. **砍掉说明书味废话**：找出所有类似“通过本页面您可以…”、“点击右上角按钮进行…”等啰嗦解释，给出精简、自然、地道的中文替代表述（只改几个字且无体感差异的不用硬改）。`,
    `2. **空状态与报错更有温度且清晰**：给出“发生了什么 + 下一步怎么点”的直白提示文案。`,
    `3. **严禁瞎给业务承诺**：只优化表达与交互清晰度，不得捏造系统不存在的自动赔付、免审或新功能。`,
    `4. **输出格式**：先给【HTML 文案替换对照表（原文 → 建议新文案）】，再给一份可直接粘贴回写的完整【优化后 specMd】。`
  ].join('\n');

  return {
    projectId: page.project_id,
    pageId: page.id,
    pageCode: page.code,
    pageTitle: page.title,
    endpointName: page.endpoint_name || '默认端',
    requirementTitle: page.req_title || '',
    extractedTexts: {
      headings,
      buttons,
      placeholders,
      longHelperSentences
    },
    specMd: page.spec_md || '',
    revision: copyRevision(html, page.spec_md || ''),
    advisorPrompt
  };
}

/**
 * v2.7.11 test run: evaluates a draft rule (not yet saved) against the project's current
 * working drafts so a PM can see what it would catch before turning it on.
 */
