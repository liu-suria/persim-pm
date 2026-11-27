import { Script, createContext } from 'node:vm';
import { copyRevision, extractCopyTexts } from './page-copy.js';
import { untrustedMaterial, untrustedPolicy } from '../prompts/untrusted.js';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { CustomLintGuardItem } from '@persim/shared';
import type { DraftLintIssue } from '../drafts/lint.js';
import { readEditableDraft } from '../drafts/service.js';
import { createId, nowIso } from '../../utils/ids.js';

const CATASTROPHIC_QUANTIFIER_RE = /\([^()]*[+*][^()]*\)\s*[+*?{]/;

/** Quantified group whose body contains a quantifier or an alternation: (a+)+ (a|aa)* (\w|\d){2,} */
const RISKY_QUANTIFIED_GROUP_RE = /\((?:[^()\\]|\\.)*(?:[+*]|\{\d|\|)(?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,)/;
const BACKREFERENCE_RE = /\\[1-9]|\\k</;
// Generous budget: only genuine super-linear blow-ups exceed it, not a busy CPU.
const MATCH_BUDGET_MS = 150;

// Only this fixed script executes in the VM. Each match, including legacy stored patterns,
// has an interruptible deadline on the single server thread.
const matchScript = new Script('regex.exec(content)');
const regexCache = new Map<string, RegExp>();

function matchWithinBudget(regex: RegExp, content: string): RegExpExecArray | null {
  const context = createContext({ regex, content });
  return matchScript.runInContext(context, { timeout: MATCH_BUDGET_MS }) as RegExpExecArray | null;
}

export function validateSafeLintRegex(
  rawPattern: string
): { ok: true; regex: RegExp } | { ok: false; error: string } {
  const pattern = String(rawPattern ?? '').trim();
  const cached = regexCache.get(pattern);
  if (cached) return { ok: true, regex: cached };
  if (!pattern) {
    return { ok: false, error: '匹配正则不能为空' };
  }
  if (pattern.length > 300) {
    return { ok: false, error: '正则表达式长度不能超过 300 字符' };
  }
  // v2.7.12: guards run on every page / PRD save, so a catastrophic regex would stall the
  // server. Reject structurally risky shapes, then apply an interruptible timeout when matching.
  if (CATASTROPHIC_QUANTIFIER_RE.test(pattern) || RISKY_QUANTIFIED_GROUP_RE.test(pattern)) {
    return {
      ok: false,
      error: '检测到可能引发灾难性回溯的写法（如 (a+)+、(a|aa)+），请改写为扁平匹配或使用「反例文字生成规则」'
    };
  }
  if (BACKREFERENCE_RE.test(pattern)) {
    return { ok: false, error: '守卫规则不支持反向引用（\\1、\\k<name>），请改写为普通匹配' };
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, 'im');
  } catch (err) {
    return {
      ok: false,
      error: `无效的正则表达式：${err instanceof Error ? err.message : String(err)}`
    };
  }
  if (regexCache.size >= 256) regexCache.delete(regexCache.keys().next().value!);
  regexCache.set(pattern, regex);
  return { ok: true, regex };
}

interface CustomLintGuardRow {
  id: string;
  project_id: string | null;
  scope: 'global' | 'project';
  code: string;
  title: string;
  target_type: 'page_html' | 'requirement_prd';
  endpoint_kind: string;
  match_mode: 'forbidden_regex' | 'required_regex';
  pattern: string;
  severity: 'error' | 'warning';
  fix_hint: string;
  baseline_exempt_json: string;
  linked_rule_id: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
}

function parseIdList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(x => String(x).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function mapCustomLintGuardRow(row: CustomLintGuardRow): CustomLintGuardItem {
  return {
    id: row.id,
    projectId: row.project_id,
    scope: row.scope === 'project' ? 'project' : 'global',
    code: row.code,
    title: row.title,
    targetType: row.target_type === 'requirement_prd' ? 'requirement_prd' : 'page_html',
    endpointKind: row.endpoint_kind || 'all',
    matchMode: row.match_mode === 'required_regex' ? 'required_regex' : 'forbidden_regex',
    pattern: row.pattern,
    severity: row.severity === 'warning' ? 'warning' : 'error',
    fixHint: row.fix_hint,
    baselineExemptEntityIds: parseIdList(row.baseline_exempt_json),
    linkedRuleId: row.linked_rule_id,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * Module 3: Built-in Anti-Manual / Robotic AI UI Copy Smell Sniffer
 * Catches verbose instructional filler that Claude/GPT love to put in UI headers & empty states.
 */
const AI_MANUAL_COPY_SMELLS: Array<{ pattern: RegExp; sample: string; fixHint: string }> = [
  {
    pattern: /通过本(?:页面|功能|模块|面板)[，,、\s]*您可以[^<>。\n]{6,}/,
    sample: '通过本页面，您可以…',
    fixHint: '删掉说明书式导语！界面标题与按钮本身已表达功能，无需解释“通过本页面您可以做什么”。'
  },
  {
    pattern: /请点击(?:右上角|左上角|上方|下方|右侧|左侧)的?[「“"【]?[^<>”"」】\n]{1,12}[」”"】]?按钮(?:进行|来|以)[^<>。\n]{2,}/,
    sample: '请点击右上角「XXX」按钮进行…',
    fixHint: '空状态直接放主操作按钮（如「+ 新建报修单」），把啰嗦的位置指引改为一句话价值或状态（如“暂无待处理报修单”）。'
  },
  {
    pattern: /选中[^<>。\n]{2,16}[，,]\s*点[「“"]?[^<>。\n]{1,10}[」”"]?[，,]\s*就能在这(?:儿|里)顺便/,
    sample: '选中…点…就能在这儿顺便…',
    fixHint: '避免在空状态堆砌操作步骤绕口令，改为简短直白的召唤语（如“划选任意文字即可追问”）。'
  },
  {
    pattern: /在此(?:区域|列表|模块|处)[，,、\s]*(?:系统将|支持|用于)展示[^<>。\n]{8,}/,
    sample: '在此区域系统将展示…',
    fixHint: '去掉自言自语的区域功能解释，直接展示真实业务数据或简洁空态。'
  }
];

export function detectAiManualCopySmells(visibleHtmlOrSpec: string): DraftLintIssue[] {
  const issues: DraftLintIssue[] = [];
  for (const rule of AI_MANUAL_COPY_SMELLS) {
    const m = rule.pattern.exec(visibleHtmlOrSpec);
    if (m) {
      const snippet = m[0].replace(/\s+/g, ' ').trim().slice(0, 36);
      issues.push({
        severity: 'warning',
        code: 'COPY_AI_MANUAL_SMELL',
        message: `检测到“AI 说明书味”啰嗦界面文案：「${snippet}…」`,
        suggestion: rule.fixHint
      });
    }
  }
  return issues;
}

/**
 * Module 4: Evaluate Custom Lint Guards with Baseline Debt Ratchet
 * - If an entity violates a guard and is NOT in baseline_exempt_json -> triggers error/warning!
 * - If an entity is in baseline_exempt_json and STILL violates -> downgraded to non-blocking legacy debt warning.
 * - If an entity is in baseline_exempt_json and NO LONGER violates -> automatically ratchets it OUT of baseline_exempt_json!
 */
export function evaluateCustomLintGuards(
  db: DatabaseSync,
  options: {
    projectId?: string | null;
    targetType: 'page_html' | 'requirement_prd';
    entityId?: string | null;
    endpointKind?: string | null;
    content: string;
    readOnly?: boolean;
  }
): DraftLintIssue[] {
  let rows: CustomLintGuardRow[] = [];
  try {
    rows = db
      .prepare(
        `SELECT * FROM custom_lint_guards
         WHERE enabled = 1 AND target_type = ?
           AND (scope = 'global' OR project_id = ?)`
      )
      .all(options.targetType, options.projectId ?? '') as unknown as CustomLintGuardRow[];
  } catch {
    return [];
  }

  if (rows.length === 0) return [];
  const issues: DraftLintIssue[] = [];
  const epKind = (options.endpointKind ?? '').trim().toLowerCase();

  for (const row of rows) {
    const guardEp = (row.endpoint_kind || 'all').trim().toLowerCase();
    if (guardEp !== 'all' && guardEp !== '' && guardEp !== epKind) {
      continue;
    }

    const check = validateSafeLintRegex(row.pattern);
    let matched: boolean;
    try {
      if (!check.ok) throw new Error(check.error);
      matched = Boolean(matchWithinBudget(check.regex, options.content));
    } catch {
      issues.push({ severity: 'error', code: row.code + '_UNCHECKED', message: row.title + '：规则无效或检查超时',
        suggestion: '请简化守卫表达式，再重新检查。' });
      continue;
    }
    const violated = row.match_mode === 'required_regex' ? !matched : matched;
    const exemptIds = parseIdList(row.baseline_exempt_json);
    const isExempt = Boolean(options.entityId && exemptIds.includes(options.entityId));

    if (!violated) {
      // Ratchet! Debt only decreases — once fixed, remove from exempt list permanently
      if (isExempt && options.entityId && !options.readOnly) {
        const nextExempt = exemptIds.filter(id => id !== options.entityId);
        try {
          db.prepare(
            `UPDATE custom_lint_guards SET baseline_exempt_json = ?, updated_at = ? WHERE id = ?`
          ).run(JSON.stringify(nextExempt), nowIso(), row.id);
        } catch {
          // ignore read-only or tx edge cases
        }
      }
      continue;
    }

    if (isExempt) {
      issues.push({
        severity: 'warning',
        code: `${row.code}_LEGACY_DEBT`,
        message: `[存量欠账豁免 · 触碰重修时建议顺手清零] ${row.title}`,
        suggestion: row.fix_hint || '请按守卫规范修复，修复后该页欠账豁免将自动核销且不再回退。'
      });
    } else {
      issues.push({
        severity: row.severity === 'warning' ? 'warning' : 'error',
        code: row.code,
        message: row.title,
        suggestion: row.fix_hint || '请按机械体检守卫提示修正后重新保存。'
      });
    }
  }

  return issues;
}

function* matchingDrafts(db: DatabaseSync, targetType: string, projectId: string | null, ep: string) {
  const rows = (
    targetType === 'page_html'
      ? db
          .prepare(
            `SELECT wd.entity_id, wd.content, p.code, p.title, COALESCE(e.kind, '') AS kind
             FROM working_drafts wd
             JOIN pages p ON p.id = wd.entity_id AND p.deleted_at IS NULL
             LEFT JOIN endpoints e ON e.id = p.endpoint_id
             WHERE wd.entity_type = 'page_html' AND wd.slot = 'current' AND (? IS NULL OR wd.project_id = ?)
             ORDER BY p.code ASC, p.id ASC`
          )
          .iterate(projectId, projectId)
      : db
          .prepare(
            `SELECT wd.entity_id, wd.content, r.code, r.title, '' AS kind
             FROM working_drafts wd
             JOIN requirements r ON r.id = wd.entity_id AND r.deleted_at IS NULL
             WHERE wd.entity_type = 'requirement_prd' AND wd.slot = 'current' AND (? IS NULL OR wd.project_id = ?)
             ORDER BY r.code ASC, r.id ASC`
          )
          .iterate(projectId, projectId)
  ) as Iterable<{ entity_id: string; content: string; code: string; title: string; kind: string }>;
  for (const row of rows) {
    if (!ep || ep === 'all' || row.kind.toLowerCase() === ep) yield row;
  }
}

export function scanAndLockGuardBaseline(
  db: DatabaseSync,
  guardId: string,
  filterProjectId?: string | null
): { guard: CustomLintGuardItem; scannedCount: number; exemptCount: number } | null {
  const row = db
    .prepare('SELECT * FROM custom_lint_guards WHERE id = ?')
    .get(guardId) as unknown as CustomLintGuardRow | undefined;
  if (!row) return null;

  const check = validateSafeLintRegex(row.pattern);
  if (!check.ok) throw new Error(check.error);
  const effectiveProjectId = row.scope === 'project' ? row.project_id : filterProjectId ?? null;
  const drafts = matchingDrafts(db, row.target_type, effectiveProjectId, row.endpoint_kind);
  const scannedIds = new Set<string>();
  const violatingIds = new Set<string>();
  for (const d of drafts) {
    scannedIds.add(d.entity_id);
    const matched = matchWithinBudget(check.regex, d.content || '');
    const violated = row.match_mode === 'required_regex' ? !matched : matched;
    if (violated) {
      violatingIds.add(d.entity_id);
    }
  }

  // A global guard re-baselined for one project keeps the other projects' exemptions.
  const entityTable = row.target_type === 'page_html' ? 'pages' : 'requirements';
  const kept = row.scope === 'global' && effectiveProjectId
    ? parseIdList(row.baseline_exempt_json).filter(id => db.prepare(
        `SELECT 1 FROM ${entityTable} WHERE id=? AND project_id<>? AND deleted_at IS NULL`).get(id, effectiveProjectId))
    : [];
  const exemptArr = Array.from(new Set([...kept, ...violatingIds]));
  const ts = nowIso();
  db.prepare(
    `UPDATE custom_lint_guards SET baseline_exempt_json = ?, updated_at = ? WHERE id = ?`
  ).run(JSON.stringify(exemptArr), ts, guardId);

  const updated = db
    .prepare('SELECT * FROM custom_lint_guards WHERE id = ?')
    .get(guardId) as unknown as CustomLintGuardRow;
  return {
    guard: mapCustomLintGuardRow(updated),
    scannedCount: scannedIds.size,
    exemptCount: exemptArr.length
  };
}

export function readPageCopyHtml(db: DatabaseSync, pageId: string, assetsRootDir?: string) {
  const editable = readEditableDraft(
    db,
    'page_html',
    pageId,
    assetsRootDir ?? resolve(process.cwd(), 'data', 'assets')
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
export function dryRunLintGuard(
  db: DatabaseSync,
  input: {
    projectId: string;
    pattern: string;
    matchMode: 'forbidden_regex' | 'required_regex';
    targetType: 'page_html' | 'requirement_prd';
    endpointKind?: string;
  }
): { ok: true; scannedCount: number; violationCount: number; hits: Array<{ entityType: 'page_html' | 'requirement_prd'; entityId: string; code: string; title: string; snippet: string }> } | { ok: false; error: string } {
  const check = validateSafeLintRegex(input.pattern);
  if (!check.ok) return check;
  const ep = (input.endpointKind ?? 'all').trim().toLowerCase();
  const scoped = matchingDrafts(db, input.targetType, input.projectId, ep);
  let scannedCount = 0;
  const hits: Array<{ entityType: 'page_html' | 'requirement_prd'; entityId: string; code: string; title: string; snippet: string }> = [];
  let violationCount = 0;
  for (const r of scoped) {
    scannedCount++;
    const content = r.content || '';
    let m: RegExpExecArray | null;
    try { m = matchWithinBudget(check.regex, content); }
    catch { return { ok: false, error: '试跑超时，请简化规则' }; }
    const violated = input.matchMode === 'required_regex' ? !m : Boolean(m);
    if (!violated) continue;
    violationCount += 1;
    if (hits.length >= 20) continue;
    let snippet = '';
    if (m) {
      const start = Math.max(0, m.index - 30);
      snippet = content.slice(start, m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
    } else {
      snippet = '（没有找到必需的内容）';
    }
    hits.push({ entityType: input.targetType, entityId: r.entity_id, code: r.code, title: r.title, snippet });
  }
  return { ok: true, scannedCount, violationCount, hits };
}
