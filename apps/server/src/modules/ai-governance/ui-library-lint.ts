import type { DatabaseSync } from 'node:sqlite';
import {
  UI_MISSING_CODE,
  extractUiBlocks,
  extractUiCodes,
  extractUiScene,
  scanCssForRawColors,
  scanHtmlForRawColors,
  type DraftLintIssue,
  type UiLibraryDocument
} from '@persim/shared';
import { compileDesignSystemCss, buildDefaultTokensForEndpoint } from '../templates/design-system.js';
import { getPublishedSnapshot } from '../ui-library/service.js';
import { sha256 } from '../../utils/ids.js';

/**
 * v2.15 deviation checks: a page on an endpoint with a published UI library should be built
 * from the library's scenes and components, using only `var(--ui-*)` for visual styling.
 * Everything here is a warning (never blocks a save) and the whole check is skipped for
 * endpoints without a published library.
 */

const KIT_CLASSES: ReadonlySet<string> = new Set(
  [...compileDesignSystemCss(buildDefaultTokensForEndpoint('desktop')).matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(m => m[1]!)
);

const libraryClassCache = new WeakMap<UiLibraryDocument, Set<string>>();

function classesIn(text: string, out: Set<string>): void {
  for (const m of text.matchAll(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    for (const c of (m[1] ?? m[2] ?? '').split(/\s+/)) if (c) out.add(c);
  }
}

function cssClassesIn(css: string, out: Set<string>): void {
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z_][\w-]*)/g)) out.add(m[1]!);
}

function libraryClasses(doc: UiLibraryDocument): Set<string> {
  const cached = libraryClassCache.get(doc);
  if (cached) return cached;
  const out = new Set<string>(KIT_CLASSES);
  cssClassesIn(doc.baseCss, out);
  for (const item of [...doc.components, ...doc.scenes]) {
    classesIn(item.html, out);
    cssClassesIn(item.css, out);
    if ('states' in item) for (const v of Object.values(item.states)) if (v) classesIn(v, out);
  }
  libraryClassCache.set(doc, out);
  return out;
}

/** Chart / illustration areas keep their own colours. */
/** Largest page the deviation check reads; anything beyond is skipped (keeps saves fast). */
const MAX_LINT_CHARS = 400_000;

/**
 * Removes comments and chart / illustration / script areas in one linear pass (an unclosed
 * block drops the rest of the document instead of being rescanned for every opening tag).
 */
function stripExempt(html: string): string {
  const src = html.length > MAX_LINT_CHARS ? html.slice(0, MAX_LINT_CHARS) : html;
  const lower = src.toLowerCase();
  const opens: Array<[string, string]> = [
    ['<!--', '-->'],
    ['<svg', '</svg>'],
    ['<canvas', '</canvas>'],
    ['<script', '</script>']
  ];
  let out = '';
  let i = 0;
  while (i < src.length) {
    let next = -1;
    let close = '';
    for (const [open, end] of opens) {
      const at = lower.indexOf(open, i);
      if (at !== -1 && (next === -1 || at < next)) {
        next = at;
        close = end;
      }
    }
    if (next === -1) {
      out += src.slice(i);
      break;
    }
    out += src.slice(i, next);
    const end = lower.indexOf(close, next + 4);
    if (end === -1) break;
    i = end + close.length;
  }
  return out;
}

const VISUAL_PROP_RE = /(?:^|;|\s)(?:color|background[\w-]*|border[\w-]*|outline[\w-]*|box-shadow|text-shadow|fill|stroke|font[\w-]*|opacity|filter)\s*:/i;

/** `.ui-*` rules a page redefines visually (layout-only rules such as `[hidden]{display:none}` are fine). */
function kitOverrides(css: string): string[] {
  const out: string[] = [];
  for (const chunk of css.replace(/\/\*[\s\S]*?\*\//g, '').split('}')) {
    const brace = chunk.lastIndexOf('{');
    if (brace === -1) continue;
    const body = chunk.slice(brace + 1);
    if (!VISUAL_PROP_RE.test(body)) continue;
    for (const selector of chunk.slice(0, brace).split(',')) {
      const last = selector.trim().split(/[\s>+~]+/).pop() ?? '';
      const m = /\.(ui-[\w-]+)/.exec(last);
      if (m) out.push(`.${m[1]}`);
    }
  }
  return out;
}

const RADIUS_OK = /^(?:0|0px|50%|999px|9999px|inherit|none)$/i;
const SHADOW_OK = /^(?:none|0|inherit)$/i;

/** Radius / shadow / gradient written by hand instead of through the contract variables. */
function privateShapeHits(css: string): string[] {
  const hits: string[] = [];
  for (const m of css.matchAll(/(^|[;{\s])(border(?:-[a-z]+)*-radius|box-shadow|background(?:-image)?)\s*:\s*([^;{}]+)/gi)) {
    const prop = m[2]!.toLowerCase();
    const value = m[3]!.trim();
    if (/gradient\(/i.test(value)) hits.push(`${prop}: 渐变`);
    else if (prop.endsWith('radius') && !RADIUS_OK.test(value) && !/^var\(--ui-/.test(value)) hits.push(`${prop}: ${value}`);
    else if (prop === 'box-shadow' && !SHADOW_OK.test(value) && !/^var\(--ui-/.test(value)) hits.push(`${prop}: ${value}`);
  }
  return hits;
}

/** Contents of `<style>` blocks, found with indexOf (no backtracking on unclosed tags). */
function styleBlocks(html: string): string[] {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let i = 0;
  for (;;) {
    const open = lower.indexOf('<style', i);
    if (open === -1) break;
    const start = lower.indexOf('>', open);
    if (start === -1) break;
    const end = lower.indexOf('</style', start);
    if (end === -1) break;
    out.push(html.slice(start + 1, end));
    i = end + 7;
  }
  return out;
}

function withoutStyleBlocks(html: string): string {
  const lower = html.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const open = lower.indexOf('<style', i);
    if (open === -1) break;
    const end = lower.indexOf('</style', open);
    if (end === -1) break;
    out += html.slice(i, open);
    i = end + 7;
  }
  return out + html.slice(i);
}

function styleSources(html: string): string[] {
  const out: string[] = [];
  out.push(...styleBlocks(html));
  for (const m of html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) out.push(m[1] ?? m[2] ?? '');
  return out;
}

function list(values: Iterable<string>, max = 10): string {
  const arr = [...values];
  return arr.slice(0, max).join('、') + (arr.length > max ? ` 等 ${arr.length} 处` : '');
}

export interface UiLibraryLintResult {
  issues: DraftLintIssue[];
  version: number;
  components: string[];
}

export function lintPageAgainstUiLibrary(
  db: DatabaseSync,
  options: { endpointId: string | null | undefined; pageId?: string | null; html: string }
): UiLibraryLintResult | null {
  if (!options.endpointId) return null;
  const snap = getPublishedSnapshot(db, options.endpointId);
  if (!snap) return null;
  const { doc, version } = snap;
  const issues: DraftLintIssue[] = [];
  const html = options.html ?? '';
  const visible = stripExempt(html);
  const codes = extractUiCodes(visible);
  const componentCodes = new Set(doc.components.map(c => c.code));
  const sceneCode = extractUiScene(visible);
  const scene = doc.scenes.find(s => s.code === sceneCode);

  if (!sceneCode && doc.scenes.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_NO_SCENE',
      message: `页面没有声明场景页（界面库 v${version}）`,
      suggestion: `从界面库选一个场景页照抄，并在 <body> 上写 data-ui-scene，可选：${doc.scenes.map(s => `${s.code}（${s.name}）`).join('、')}`
    });
  } else if (sceneCode && !scene) {
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_UNKNOWN_SCENE',
      message: `场景页 ${sceneCode} 不在界面库 v${version} 里`,
      suggestion: '改用库里已有的场景页编号；确实缺少就用 report_missing_ui_component 上报。'
    });
  }
  if (scene) {
    const blocks = extractUiBlocks(visible);
    const missing = scene.requiredBlocks.filter(b => !blocks.has(b.block));
    if (missing.length) {
      issues.push({
        severity: 'warning',
        code: 'UI_LIB_SCENE_BLOCK_MISSING',
        message: `按「${scene.name}」做的页面缺少必有区块：${missing.map(b => `${b.name}（${b.block}）`).join('、')}`,
        suggestion: `照场景页标杆补上，并标出 ${missing.map(b => `data-ui-block="${b.block}"`).join('、')}。`
      });
    }
  }

  const unknown = codes.filter(c => c !== UI_MISSING_CODE && !componentCodes.has(c) && !doc.scenes.some(s => s.code === c));
  if (unknown.length) {
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_UNKNOWN_COMPONENT',
      message: `用了界面库里没有的控件编号：${list(unknown)}`,
      suggestion: '换成库里的控件；库里没有的用 data-ui="missing" 占位并上报。'
    });
  }
  if (scene && scene.allowedComponents.length) {
    const allowed = new Set(scene.allowedComponents);
    const off = codes.filter(c => componentCodes.has(c) && !allowed.has(c));
    if (off.length) {
      issues.push({
        severity: 'warning',
        code: 'UI_LIB_COMPONENT_NOT_ALLOWED',
        message: `「${scene.name}」不使用这些控件：${list(off)}`,
        suggestion: `这个场景可用的控件：${scene.allowedComponents.join('、')}`
      });
    }
  }

  const allowedClasses = libraryClasses(doc);
  const pageClasses = new Set<string>();
  classesIn(withoutStyleBlocks(visible), pageClasses);
  const foreign = [...pageClasses].filter(c => !allowedClasses.has(c));
  if (foreign.length) {
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_FOREIGN_CLASS',
      message: `页面用了界面库以外的类名：${list(foreign)}`,
      suggestion: '照抄库里控件和场景页的写法；布局微调可以用行内 style 加 var(--ui-sp-*) 间距变量。'
    });
  }

  const colorHits = scanHtmlForRawColors(visible);
  const raw = [...new Set(colorHits.filter(h => h.kind === 'raw-color').map(h => h.value))];
  const shape = [...new Set(styleSources(visible).flatMap(privateShapeHits))];
  if (raw.length || shape.length) {
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_PRIVATE_STYLE',
      message: `页面私写了颜色、圆角、阴影或渐变：${list([...raw, ...shape], 8)}`,
      suggestion: '颜色用 var(--ui-*) 端配色变量，圆角用 var(--ui-radius)，阴影用 var(--ui-shadow)；不要写渐变。'
    });
  }
  const unknownVars = [...new Set(colorHits.filter(h => h.kind === 'unknown-var').map(h => h.value))];
  const overrides = new Set<string>();
  for (const css of styleBlocks(visible)) {
    for (const sel of kitOverrides(css)) overrides.add(sel);
    for (const h of scanCssForRawColors(css)) if (h.value.startsWith('--ui-')) overrides.add(h.value.split(':')[0]!);
  }
  if (unknownVars.length || overrides.size) {
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_KIT_OVERRIDE',
      message: `页面改写了平台样式或用了不存在的变量：${list([...overrides, ...unknownVars])}`,
      suggestion: '不要在页面里重定义 .ui-* 类或 --ui-* 变量，样式统一由端配色和界面库提供。'
    });
  }

  const placeholders = (visible.match(/\bdata-ui\s*=\s*["']missing["']/gi) ?? []).length;
  if (placeholders) {
    let reported = false;
    if (options.pageId) {
      reported = Boolean(
        db
          .prepare(
            `SELECT 1 FROM ui_library_gaps g WHERE g.endpoint_id = ? AND g.status = 'open'
               AND EXISTS (SELECT 1 FROM json_each(g.source_pages_json) j WHERE json_extract(j.value, '$.pageId') = ?) LIMIT 1`
          )
          .get(options.endpointId, options.pageId)
      );
    }
    issues.push({
      severity: 'warning',
      code: 'UI_LIB_MISSING_PLACEHOLDER',
      message: `有 ${placeholders} 处待补控件占位${reported ? '（已上报）' : '（还没上报）'}`,
      suggestion: reported ? '库里补齐并发布后，按新版替换占位。' : '调用 report_missing_ui_component 把缺的控件报给界面库。'
    });
  }

  return { issues, version, components: codes.filter(c => c !== UI_MISSING_CODE && componentCodes.has(c)) };
}

/**
 * Records which library version / components the page's current HTML was built with. A content
 * seen before (identical re-save, restore of the previous draft) keeps the version it was first
 * saved under, so saving an old page unchanged never marks it as "using the new version".
 */
export function recordPageLibraryUsage(db: DatabaseSync, pageId: string, html: string): void {
  const page = db.prepare('SELECT endpoint_id, ui_library_usage_json FROM pages WHERE id = ?').get(pageId) as
    | { endpoint_id: string | null; ui_library_usage_json: string | null }
    | undefined;
  if (!page?.endpoint_id) return;
  const snap = getPublishedSnapshot(db, page.endpoint_id);
  if (!snap) return;
  const hash = sha256(html).slice(0, 24);
  let usage: Record<string, number> = {};
  try {
    const parsed = JSON.parse(page.ui_library_usage_json || '{}') as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) usage = parsed as Record<string, number>;
  } catch {
    usage = {};
  }
  const version = Number.isInteger(usage[hash]) ? usage[hash]! : snap.version;
  const next = Object.fromEntries([...Object.entries(usage).filter(([k]) => k !== hash), [hash, version]].slice(-8));
  const known = new Set(snap.doc.components.map(c => c.code));
  const codes = extractUiCodes(stripExempt(html)).filter(c => c === UI_MISSING_CODE || known.has(c));
  db.prepare('UPDATE pages SET ui_library_version = ?, ui_components_json = ?, ui_library_usage_json = ? WHERE id = ?').run(
    version,
    JSON.stringify(codes),
    JSON.stringify(next),
    pageId
  );
}
