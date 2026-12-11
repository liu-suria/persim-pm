import { endpointFormFactor } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { detectAiManualCopySmells, evaluateCustomLintGuards } from '../ai-governance/lint-guards.js';
import { lintPageAgainstUiLibrary } from '../ai-governance/ui-library-lint.js';

import type { DraftLintIssue, DraftLintResult } from '@persim/shared';

export type { DraftLintIssue, DraftLintResult };

function buildLintResult(issues: DraftLintIssue[]): DraftLintResult {
  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  return {
    passed: errorCount === 0,
    errorCount,
    warningCount,
    issues
  };
}

function stripNonVisibleHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

/**
 * Checks whether a desktop page locks its root/body/wrapper container to mobile width (max-width: 390px),
 * while ignoring @media queries and small inner components (cards, tooltips, dialogs, inputs).
 */
function hasDesktopMobileViewportLock(html: string): boolean {
  const withoutCommentsAndScripts = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

  // 1. Inspect <style> blocks with @media blocks stripped
  const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  const rootWrapperSelectorRe =
    /(?:^|[\s,>+~])(?:html|body|main|#app|#root|\.(?:phone|mobile|wrap|wrapper|container|page|app|shell|viewport|page-wrap|main-wrap))\b/i;

  let styleMatch: RegExpExecArray | null;
  while ((styleMatch = styleBlockRe.exec(withoutCommentsAndScripts)) !== null) {
    const css = (styleMatch[1] ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@media\b[^{]*\{(?:[^{}]*|\{[^{}]*\})*\}/gi, '');

    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let ruleMatch: RegExpExecArray | null;
    while ((ruleMatch = ruleRe.exec(css)) !== null) {
      const selector = (ruleMatch[1] ?? '').trim();
      const body = ruleMatch[2] ?? '';
      if (/max-width\s*:\s*390px\b/i.test(body) && rootWrapperSelectorRe.test(selector)) {
        return true;
      }
    }
  }

  // 2. Inspect inline style="..." on <html>, <body>, <main>, or wrapper elements
  const visibleHtml = withoutCommentsAndScripts.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const tagWithStyleRe = /<([a-zA-Z][a-zA-Z0-9-]*)([^>]*\bstyle\s*=\s*(?:"[^"]*max-width\s*:\s*390px[^"]*"|'[^']*max-width\s*:\s*390px[^']*')[^>]*)>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagWithStyleRe.exec(visibleHtml)) !== null) {
    const tag = (tagMatch[1] ?? '').toLowerCase();
    const attrs = tagMatch[2] ?? '';
    if (tag === 'html' || tag === 'body' || tag === 'main') {
      return true;
    }
    if (
      /\b(?:class|id)\s*=\s*(?:"[^"]*\b(?:phone|mobile|wrap|wrapper|container|page|app|shell|viewport)\b[^"]*"|'[^']*\b(?:phone|mobile|wrap|wrapper|container|page|app|shell|viewport)\b[^']*')/i.test(
        attrs
      )
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Detects whether a `.phone` container is nested inside another `.phone` container.
 */
function hasNestedPhoneClass(html: string, mobile: boolean): boolean {
  const tokenRegex = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
  const stack: Array<{ tag: string; isPhone: boolean }> = [];
  const voidTags = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr'
  ]);
  let phoneDepth = 0;

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html)) !== null) {
    const isClosing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const attrs = match[3] || '';
    const isSelfClosing = attrs.trimEnd().endsWith('/') || voidTags.has(tag);

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const popped = stack.pop();
        if (popped?.isPhone) {
          phoneDepth = Math.max(0, phoneDepth - 1);
        }
        if (popped?.tag === tag) {
          break;
        }
      }
      continue;
    }

    const classMatch = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const classValue = classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : '';
    const isPhone = classValue.split(/\s+/).includes('phone');

    if (isPhone && (mobile || phoneDepth > 0)) {
      return true;
    }

    if (!isSelfClosing) {
      stack.push({ tag, isPhone });
      if (isPhone) {
        phoneDepth += 1;
      }
    }
  }

  return false;
}

export function lintPageHtmlDraft(
  html: string,
  options?: {
    endpointKind?: string;
    db?: DatabaseSync;
    projectId?: string | null;
    entityId?: string | null;
    readOnly?: boolean;
  }
): DraftLintResult {
  const issues: DraftLintIssue[] = [];
  const source = typeof html === 'string' ? html : '';
  const visibleHtml = stripNonVisibleHtml(source);

  // 1. Forbidden AI / preview meta strings
  const forbiddenMetaRules: Array<{
    pattern: RegExp;
    label: string;
    severity: 'error' | 'warning';
    code: string;
  }> = [
    {
      pattern: /[\[【(（]\s*待核验\s*[\]】)）]|待核验\s*[:：]/,
      label: '待核验',
      severity: 'error',
      code: 'FORBIDDEN_META_UNVERIFIED'
    },
    {
      pattern: /当前预览尚未接入/,
      label: '当前预览尚未接入',
      severity: 'error',
      code: 'FORBIDDEN_META_PREVIEW_STUB'
    },
    {
      pattern: /演示状态/,
      label: '演示状态',
      severity: 'warning',
      code: 'FORBIDDEN_META_STRING'
    },
    {
      pattern: /Agent\s*备注/i,
      label: 'Agent 备注',
      severity: 'warning',
      code: 'FORBIDDEN_META_STRING'
    },
    {
      pattern: /AI\s*生成占位/i,
      label: 'AI 生成占位',
      severity: 'warning',
      code: 'FORBIDDEN_META_STRING'
    },
    {
      pattern: /TODO\s*:/i,
      label: 'TODO:',
      severity: 'warning',
      code: 'FORBIDDEN_META_STRING'
    },
    {
      pattern: /Lorem\s+ipsum/i,
      label: 'Lorem ipsum',
      severity: 'warning',
      code: 'FORBIDDEN_META_STRING'
    }
  ];

  for (const rule of forbiddenMetaRules) {
    if (rule.pattern.test(visibleHtml)) {
      issues.push({
        severity: rule.severity,
        code: rule.code,
        message: `页面 HTML 包含禁止的 AI/预览元文案「${rule.label}」。`,
        suggestion: '请移除元信息或占位注释，替换为真实业务文案与可交互界面数据。'
      });
    }
  }

  // 2. Nested phone shell wrappers inside content HTML
  const hasForbiddenPhoneShellClass =
    /\bclass\s*=\s*(?:"[^"]*\b(?:screen-phone|recruit-phone|preview-stage|device-status)\b[^"]*"|'[^']*\b(?:screen-phone|recruit-phone|preview-stage|device-status)\b[^']*')/i.test(
      visibleHtml
    );
  const hasNestedPhone = hasNestedPhoneClass(visibleHtml, endpointFormFactor(options?.endpointKind) === 'phone');
  if (hasForbiddenPhoneShellClass || hasNestedPhone) {
    issues.push({
      severity: 'error',
      code: 'NESTED_PHONE_SHELL',
      message: hasForbiddenPhoneShellClass
        ? '页面 HTML 内包含嵌套手机壳或伪状态栏容器类名（screen-phone / recruit-phone / preview-stage / device-status）。'
        : '页面 HTML 内检测到重复设备外壳 .phone。',
      suggestion: '平台渲染层已为移动端/小程序/H5 统一注入 iPhone 灵动岛状态栏与底部指示条，请直接输出干净页面内容，移除多余的手机壳与状态栏包装层。'
    });
  }

  // 3. Empty placeholder boxes ("占位图" / "图片占位" without <img> or <svg>)
  if (/(?:占位图|图片占位)/.test(visibleHtml) && !/<(?:img|svg)\b/i.test(visibleHtml)) {
    issues.push({
      severity: 'warning',
      code: 'EMPTY_IMAGE_PLACEHOLDER',
      message: '页面包含「占位图 / 图片占位」文案但缺少真实 <img> 或 <svg> 视觉元素。',
      suggestion: '请使用内联 SVG 矢量插画/图标或真实图片替换纯文字占位框。'
    });
  }

  // 4. Endpoint-viewport mismatch (desktop endpoint with root/body/wrapper hardcoded max-width: 390px)
  if (options?.endpointKind === 'desktop' && hasDesktopMobileViewportLock(source)) {
    issues.push({
      severity: 'error',
      code: 'VIEWPORT_MISMATCH',
      message: '当前页面归属 desktop 桌面端，但 HTML 中硬编码了移动端手机壳宽度（max-width: 390px）。',
      suggestion: '桌面端页面应采用全宽响应式布局（>= 1280px），请移除 390px 移动端宽度限制。'
    });
  }

  // 5. Anti-Manual / Robotic AI UI Copy Smell Sniffer
  issues.push(...detectAiManualCopySmells(visibleHtml));

  // 6. Dynamic Custom Lint Guards with Baseline Debt Ratchet
  if (options?.db) {
    issues.push(
      ...evaluateCustomLintGuards(options.db, {
        projectId: options.projectId,
        targetType: 'page_html',
        entityId: options.entityId,
        readOnly: options.readOnly,
        endpointKind: options.endpointKind,
        content: source
      })
    );
  }

  // v2.15: deviation from the endpoint's published UI template library (warnings only).
  if (options?.db && options.entityId) {
    try {
      const pageRow = options.db.prepare('SELECT endpoint_id FROM pages WHERE id = ?').get(options.entityId) as
        | { endpoint_id: string | null }
        | undefined;
      const lib = lintPageAgainstUiLibrary(options.db, { endpointId: pageRow?.endpoint_id, pageId: options.entityId, html: source });
      if (lib) issues.push(...lib.issues);
    } catch {
      // library tables missing on a very old DB: skip the library checks
    }
  }

  return buildLintResult(issues);
}

const PRD_AI_CLICHE_RULES: Array<{ word: string; minCount: number }> = [
  { word: '赋能', minCount: 1 },
  { word: '抓手', minCount: 1 },
  { word: '闭环', minCount: 2 },
  { word: '全方位', minCount: 1 },
  { word: '一站式', minCount: 1 },
  { word: '显著提升', minCount: 1 },
  { word: '核心痛点', minCount: 1 },
  { word: '生态体系', minCount: 1 },
  { word: '降本增效', minCount: 1 },
  { word: '深度融合', minCount: 1 },
  { word: '无缝衔接', minCount: 1 },
  { word: '智能化升级', minCount: 1 }
];

function detectPrdAiClicheCopy(markdown: string): DraftLintIssue | null {
  const plainText = markdown.replace(/```[\s\S]*?```/g, '');
  const matched: Array<{ word: string; count: number }> = [];
  let totalMatches = 0;

  for (const rule of PRD_AI_CLICHE_RULES) {
    const matches = plainText.match(new RegExp(rule.word, 'g'));
    const count = matches ? matches.length : 0;
    if (count >= rule.minCount) {
      matched.push({ word: rule.word, count });
      totalMatches += count;
    }
  }

  if (totalMatches < 3 && matched.length < 2) {
    return null;
  }

  const matchedSummary = matched
    .map(item => (item.count > 1 ? `${item.word}×${item.count}` : item.word))
    .join('、');

  return {
    severity: 'warning',
    code: 'PRD_AI_CLICHE_COPY',
    message: `检测到较多 AI 套话（${matchedSummary}）`,
    suggestion: '建议改为具体业务动作、角色与可验证指标，或点击「✨ 去 AI 味润色」一键改写'
  };
}

export function lintPrdMarkdownDraft(
  markdown: string,
  options?: {
    db?: DatabaseSync;
    projectId?: string | null;
    entityId?: string | null;
    readOnly?: boolean;
  }
): DraftLintResult {
  const issues: DraftLintIssue[] = [];
  const source = typeof markdown === 'string' ? markdown : '';

  // 1. Forbidden AI / Agent meta traces
  const forbiddenTraces: Array<{
    pattern: RegExp;
    label: string;
    severity: 'error' | 'warning';
    code: string;
  }> = [
    {
      pattern: /[\[【(（]\s*待核验\s*[\]】)）]|待核验\s*[:：]/,
      label: '待核验',
      severity: 'error',
      code: 'PRD_FORBIDDEN_META_TRACE'
    },
    {
      pattern: /Agent\s*转录/i,
      label: 'Agent 转录',
      severity: 'warning',
      code: 'PRD_FORBIDDEN_META_TRACE'
    },
    {
      pattern: /由\s*AI\s*生成/i,
      label: '由 AI 生成',
      severity: 'warning',
      code: 'PRD_FORBIDDEN_META_TRACE'
    },
    {
      pattern: /TODO\s*:/i,
      label: 'TODO:',
      severity: 'warning',
      code: 'PRD_FORBIDDEN_META_TRACE'
    }
  ];

  for (const rule of forbiddenTraces) {
    if (rule.pattern.test(source)) {
      issues.push({
        severity: rule.severity,
        code: rule.code,
        message: `PRD 文档包含禁止的 AI/Agent 元痕迹「${rule.label}」。`,
        suggestion: '请清理临时标注与 AI 元描述，确保 PRD 可直接面向研发与评审交付。'
      });
    }
  }

  // 2. Unclosed fenced code blocks (odd number of ```)
  const fenceMatches = source.match(/^\s*```/gm);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    issues.push({
      severity: 'error',
      code: 'UNCLOSED_CODE_BLOCK',
      message: `PRD 文档存在未闭合的代码块（共检测到 ${fenceMatches.length} 个 \`\`\` 围栏标记）。`,
      suggestion: '请检查并补全缺失的 ``` 闭合标记，避免后续 Markdown 渲染错乱。'
    });
  }

  // 3. Basic structure coverage warnings
  if (!/(?:背景|目标|概述|定位|需求说明|Background|Goal|Overview)/i.test(source)) {
    issues.push({
      severity: 'warning',
      code: 'PRD_MISSING_BACKGROUND',
      message: 'PRD 缺少「背景 / 目标」章节说明。',
      suggestion: '建议补充业务背景、核心目标与解决的用户痛点。'
    });
  }

  if (!/(?:交互|规则|流程|逻辑|状态|Interaction|Rule|Flow|State)/i.test(source)) {
    issues.push({
      severity: 'warning',
      code: 'PRD_MISSING_INTERACTION_RULES',
      message: 'PRD 缺少「交互 / 业务规则 / 流程」说明。',
      suggestion: '建议补充页面交互逻辑、字段校验、状态流转与异常边界规则。'
    });
  }

  if (!/(?:验收|标准|测试|Acceptance|Criteria|\bAC\b)/i.test(source)) {
    issues.push({
      severity: 'warning',
      code: 'PRD_MISSING_ACCEPTANCE',
      message: 'PRD 缺少「验收标准（Acceptance Criteria）」章节。',
      suggestion: '建议补充可验证的验收清单与关键边界场景。'
    });
  }

  if (
    source.trim().length > 600 &&
    !/(?:不做|不涉及|范围外|Out\s+of\s+Scope|非本期|本期范围)/i.test(source)
  ) {
    issues.push({
      severity: 'warning',
      code: 'PRD_MISSING_SCOPE_BOUNDARY',
      message: '较长 PRD 缺少明确的「本期范围 / 不做项（Out of Scope）」界定。',
      suggestion: '建议参照 Shape Up 规范显式补充「本期范围」与「本期不做项（Out of Scope）」，防止范围蔓延与返工。'
    });
  }

  // 4. Hollow AI cliché copy detection
  const clicheIssue = detectPrdAiClicheCopy(source);
  if (clicheIssue) {
    issues.push(clicheIssue);
  }

  if (options?.db) {
    issues.push(
      ...evaluateCustomLintGuards(options.db, {
        projectId: options.projectId,
        targetType: 'requirement_prd',
        entityId: options.entityId,
        readOnly: options.readOnly,
        content: source
      })
    );
  }

  return buildLintResult(issues);
}
