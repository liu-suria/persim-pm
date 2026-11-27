import { Script } from 'node:vm';
import {
  UI_LIBRARY_CODE_RE,
  UI_LIBRARY_FORMAT,
  UI_LIBRARY_FORMAT_VERSION,
  UI_LIBRARY_NAME_RE,
  UI_LIBRARY_STATE_KEYS,
  UI_MISSING_CODE,
  extractUiBlocks,
  htmlAttributes,
  UI_PROTECTED_COLOR_VARS,
  extractUiScene,
  type UiLibraryComponentDoc,
  type UiLibraryDocument,
  type UiLibraryIssue,
  type UiLibraryRequiredBlock,
  type UiLibrarySceneDoc,
  type UiLibrarySlot,
  type UiLibraryStates,
  UI_FONT_SCALE_KEYS,
  UI_SPACE_SCALE_KEYS,
  UI_TOKEN_SPEC_BY_KEY,
  extractRootTokenDefaults,
  normalizeTokenValue,
  scanCssForRawColors,
  scanHtmlForRawColors
} from '@persim/shared';

export class UiLibraryError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
    readonly issues: UiLibraryIssue[] = []
  ) {
    super(message);
  }
}

export const UI_LIBRARY_LIMITS = {
  docBytes: 5 * 1024 * 1024,
  htmlBytes: 200 * 1024,
  cssBytes: 100 * 1024,
  jsBytes: 100 * 1024,
  items: 300,
  textChars: 2000
} as const;

const LENGTH_RE = /^\d{1,3}(?:\.\d{1,2})?(?:px|rem|em)$/;

export interface ValidatedDocument {
  doc: UiLibraryDocument;
  /** Token values found in `:root { --ui-* }` of baseCss (offered as "use as endpoint colours"). */
  rootDefaults?: Record<string, unknown>;
  errors: UiLibraryIssue[];
  warnings: UiLibraryIssue[];
}

function str(v: unknown, max: number = UI_LIBRARY_LIMITS.textChars): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function bytes(s: string): number {
  return Buffer.byteLength(s, 'utf8');
}

// A data URL can contain commas. A trailing comma or the comma after descriptors starts the next candidate.
function* srcsetUrls(value: string): Generator<string> {
  const tokens = /[^\s,]+/gy;
  const dataUrl = /data:[^\s]+/giy;
  let pos = 0;
  while (pos < value.length) {
    if (/[\s,]/.test(value[pos]!)) { pos++; continue; }
    dataUrl.lastIndex = tokens.lastIndex = pos;
    const url = (dataUrl.exec(value) ?? tokens.exec(value))![0];
    pos += url.length;
    yield url.replace(/,+$/, '');
    if (!url.endsWith(',')) {
      const separator = value.indexOf(',', pos);
      pos = separator < 0 ? value.length : separator + 1;
    }
  }
}

function localImageCandidate(value: string): boolean {
  if (/^data:image\//i.test(value)) return true;
  try {
    const base = 'https://ui-library.invalid';
    return !/^(?:[a-z][\w+.\-]*:|[\\/]{2})/i.test(value) && new URL(value, base).origin === base;
  } catch {
    return false;
  }
}

/** Markup that must never ride along in library HTML (preview + prototype injection). */
function checkHtmlSafety(html: string, path: string, errors: UiLibraryIssue[]): void {
  if (/<iframe\b|<object\b|<embed\b|<frame\b/i.test(html)) {
    errors.push({ path, message: '不允许嵌入 iframe / object / embed' });
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(html) || /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html)) {
    errors.push({ path, message: '不允许引用外部脚本或外链样式表' });
  }
  // `javascript:void(0)` / `javascript:;` are inert prototype placeholders; anything else is not.
  if (/\s(?:src|poster|data|background)\s*=\s*["']?\s*(?:https?:)?\/\//i.test(html)) {
    errors.push({ path, message: '不允许引用外部图片或媒体，请用平台资产或内联 SVG' });
  }
  for (const [name, value] of htmlAttributes(html)) {
    if (name !== 'srcset') continue;
    const decoded = value.replace(/&(?:#(\d+);?|#x([a-f\d]+);?|(sol|colon|bsol|comma|Tab|NewLine);)/gi,
      (text, decimal, hex, named: string) => {
        if (named) return ({ sol: '/', colon: ':', bsol: '\\', comma: ',', Tab: '\t', NewLine: '\n' })[named] ?? text;
        const point = parseInt(decimal ?? hex, decimal ? 10 : 16);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\uFFFD';
      });
    for (const url of srcsetUrls(decoded)) {
      if (!localImageCandidate(url)) {
        errors.push({ path, message: 'srcset 候选图片须使用平台资产或内联图片' });
        break;
      }
    }
  }
  // Embedded styles get the same checks as standalone CSS.
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) checkCssSafety(m[1]!, path, errors);
  for (const m of html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) checkCssSafety(m[1] ?? m[2] ?? '', path, errors);
  if (/\b(?:href|src|action)\s*=\s*["']?\s*javascript:(?!\s*(?:void\s*\(\s*0\s*\)|;)\s*;?\s*["'\s>])/i.test(html)) {
    errors.push({ path, message: '不允许 javascript: 链接' });
  }
}

/** CSS is inlined into `<style>`; it must not be able to close the tag or pull remote resources. */
export function checkCssSafety(css: string, path: string, errors: UiLibraryIssue[]): void {
  if (/<\/?\s*style\b|<\s*script\b/i.test(css)) errors.push({ path, message: '样式里不允许出现 <style> / <script> 标签' });
  if (/@import\b/i.test(css)) errors.push({ path, message: '样式里不允许 @import' });
  if (/url\(\s*["']?\s*(?:https?:)?\/\//i.test(css)) errors.push({ path, message: '样式里不允许引用外部地址' });
  if (/expression\s*\(|javascript:/i.test(css)) errors.push({ path, message: '样式里含不安全写法' });
}

/** Validate the CSS appended after the resolved theme, before saving any style-kit changes. */
export function validateEndpointCustomCss(css: string): UiLibraryIssue[] {
  const errors: UiLibraryIssue[] = [];
  if (bytes(css) > UI_LIBRARY_LIMITS.cssBytes) return [{ path: 'customCss', message: 'customCss exceeds 100KB limit' }];
  checkCssSafety(css, 'customCss', errors);
  // Skip strings/comments before decoding identifier escapes so examples in content do not count as declarations.
  const declarations = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g, ' ')
    .replace(/\\(?:([a-f\d]{1,6})[ \t\r\n\f]?|([^\r\n\f]))/gi, (_all, hex, char) => {
      const point = hex ? parseInt(hex, 16) : 0;
      return hex ? String.fromCodePoint(point > 0 && point <= 0x10ffff ? point : 0xfffd) : char;
    });
  for (const m of declarations.matchAll(/(?:^|[;{}])\s*(--[\w-]+)\s*:|@property\s+(--[\w-]+)/gi)) {
    const name = m[1] ?? m[2]!;
    if (UI_PROTECTED_COLOR_VARS.has(name)) errors.push({ path: 'customCss', message: `customCss 不允许重定义受保护的配色变量 ${name}` });
  }
  return errors;
}

function firstElementTag(html: string): string {
  const body = /<body\b[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? html;
  const cleaned = body.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '');
  return /<[a-zA-Z][^>]*>/.exec(cleaned)?.[0] ?? '';
}

function hasDataUi(tag: string, code: string): boolean {
  const m = /\bdata-ui\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  return (m?.[1] ?? m?.[2] ?? '').trim() === code;
}

function normalizeTokens(raw: unknown, errors: UiLibraryIssue[], warnings: UiLibraryIssue[]): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path: 'tokens', message: 'tokens 必须是对象' });
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const path = `tokens.${key}`;
    if (key === 'fontSizes' || key === 'spacing') {
      const keys: readonly string[] = key === 'fontSizes' ? UI_FONT_SCALE_KEYS : UI_SPACE_SCALE_KEYS;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        errors.push({ path, message: `须为对象，键为 ${keys.join('/')}` });
        continue;
      }
      const scale: Record<string, string> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (!keys.includes(k)) warnings.push({ path: `${path}.${k}`, message: `未识别的阶梯键，只支持 ${keys.join('/')}，已忽略` });
        else if (typeof v === 'string' && LENGTH_RE.test(v.trim())) scale[k] = v.trim();
        else errors.push({ path: `${path}.${k}`, message: '尺寸须为数字加 px/rem/em' });
      }
      out[key] = scale;
      continue;
    }
    const spec = UI_TOKEN_SPEC_BY_KEY.get(key);
    if (!spec) {
      warnings.push({ path, message: '不在端配色契约里的变量，已忽略' });
      continue;
    }
    const v = normalizeTokenValue(key, value);
    if (v === null) {
      const hint =
        spec.kind === 'color' ? '颜色须为 #RRGGBB'
        : spec.kind === 'length' ? '尺寸须为数字加 px/rem/em，如 6px'
        : spec.kind === 'enum' ? `只能是 ${spec.options?.join(' / ')}`
        : spec.kind === 'rgba' ? '须为 rgba(…) 写法'
        : spec.kind === 'shadow' ? '须为阴影写法，如 0 4px 16px rgba(0, 0, 0, .12)'
        : '字体名里不能有 ; { } < >';
      errors.push({ path, message: hint });
    } else out[key] = v;
  }
  return out;
}

/** Library HTML/CSS may only use colours through `var(--ui-*)` from the endpoint contract. */
function checkRawColors(kind: 'html' | 'css', content: string, path: string, errors: UiLibraryIssue[]): void {
  const hits = kind === 'html' ? scanHtmlForRawColors(content) : scanCssForRawColors(content);
  const raw = [...new Set(hits.filter(h => h.kind === 'raw-color').map(h => h.value))];
  const unknown = [...new Set(hits.filter(h => h.kind === 'unknown-var').map(h => h.value))];
  if (raw.length) {
    errors.push({ path, message: `出现写死的颜色，请改用端配色变量 var(--ui-*)：${raw.slice(0, 5).join('；')}${raw.length > 5 ? ` 等 ${raw.length} 处` : ''}` });
  }
  if (unknown.length) {
    errors.push({ path, message: `用了端配色契约里没有的变量：${unknown.slice(0, 5).join('、')}` });
  }
}

function rootTokenDefaults(values: Record<string, string>, warnings: UiLibraryIssue[]): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  const fontSizes: Record<string, string> = {};
  const spacing: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    if (name.startsWith('--ui-fs-')) {
      if (LENGTH_RE.test(value)) fontSizes[name.slice(8)] = value;
      continue;
    }
    if (name.startsWith('--ui-sp-')) {
      if (LENGTH_RE.test(value)) spacing[name.slice(8)] = value;
      continue;
    }
    const v = normalizeTokenValue(name, value);
    if (v === null) warnings.push({ path: 'baseCss', message: `:root 里 ${UI_TOKEN_SPEC_BY_KEY.get(name)?.cssVar ?? name} 的默认值无法识别，已忽略` });
    else out[name] = v;
  }
  if (Object.keys(fontSizes).length) out.fontSizes = fontSizes;
  if (Object.keys(spacing).length) out.spacing = spacing;
  return Object.keys(out).length ? out : undefined;
}

function normalizeSlots(raw: unknown, path: string, errors: UiLibraryIssue[]): UiLibrarySlot[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push({ path, message: '须为数组' });
    return [];
  }
  const out: UiLibrarySlot[] = [];
  raw.forEach((s, i) => {
    const name = str((s as Record<string, unknown>)?.name, 48).trim();
    if (!UI_LIBRARY_NAME_RE.test(name)) {
      errors.push({ path: `${path}[${i}].name`, message: '名称须为小写字母开头的 a-z0-9-' });
      return;
    }
    out.push({ name, description: str((s as Record<string, unknown>)?.description).trim() });
  });
  return out;
}

function normalizeBlocks(raw: unknown, path: string, errors: UiLibraryIssue[]): UiLibraryRequiredBlock[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push({ path, message: '须为数组' });
    return [];
  }
  const out: UiLibraryRequiredBlock[] = [];
  raw.forEach((b, i) => {
    const block = str((b as Record<string, unknown>)?.block, 48).trim();
    if (!UI_LIBRARY_NAME_RE.test(block)) {
      errors.push({ path: `${path}[${i}].block`, message: '区块名须为小写字母开头的 a-z0-9-' });
      return;
    }
    out.push({ block, name: str((b as Record<string, unknown>)?.name, 80).trim() || block });
  });
  return out;
}

function normalizeStates(raw: unknown, path: string, errors: UiLibraryIssue[], warnings: UiLibraryIssue[]): UiLibraryStates {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path, message: '须为对象' });
    return {};
  }
  const out: UiLibraryStates = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === 'default') continue; // default state is the main html
    if (!(UI_LIBRARY_STATE_KEYS as readonly string[]).includes(k)) {
      warnings.push({ path: `${path}.${k}`, message: `未识别的状态，只支持 ${UI_LIBRARY_STATE_KEYS.join(' / ')}` });
      continue;
    }
    if (typeof v !== 'string') {
      errors.push({ path: `${path}.${k}`, message: '须为 HTML 字符串' });
      continue;
    }
    if (bytes(v) > UI_LIBRARY_LIMITS.htmlBytes) {
      errors.push({ path: `${path}.${k}`, message: '超过 200KB' });
      continue;
    }
    checkHtmlSafety(v, `${path}.${k}`, errors);
    checkRawColors('html', v, `${path}.${k}`, errors);
    if (v.trim()) out[k as keyof UiLibraryStates] = v;
  }
  return out;
}

function normalizeCodeList(raw: unknown, path: string, errors: UiLibraryIssue[]): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    errors.push({ path, message: '须为数组' });
    return [];
  }
  const out: string[] = [];
  raw.forEach((c, i) => {
    const code = typeof c === 'string' ? c.trim() : '';
    if (!UI_LIBRARY_CODE_RE.test(code)) errors.push({ path: `${path}[${i}]`, message: `编号格式不对：${String(c)}` });
    else if (!out.includes(code)) out.push(code);
  });
  return out;
}

function checkSizes(html: string, css: string, path: string, errors: UiLibraryIssue[]): void {
  if (bytes(html) > UI_LIBRARY_LIMITS.htmlBytes) errors.push({ path: `${path}.html`, message: 'HTML 超过 200KB' });
  if (bytes(css) > UI_LIBRARY_LIMITS.cssBytes) errors.push({ path: `${path}.css`, message: '样式超过 100KB' });
}

export function normalizeComponent(
  raw: unknown,
  path: string,
  errors: UiLibraryIssue[],
  warnings: UiLibraryIssue[]
): UiLibraryComponentDoc | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path, message: '须为对象' });
    return null;
  }
  const o = raw as Record<string, unknown>;
  const code = str(o.code, 120).trim();
  if (!UI_LIBRARY_CODE_RE.test(code)) {
    errors.push({ path: `${path}.code`, message: `编号格式不对（如 admin.filter-bar）：${code || '空'}` });
    return null;
  }
  if (code.split('.').pop() === UI_MISSING_CODE) {
    errors.push({ path: `${path}.code`, message: '"missing" 是缺控件占位保留字，不能作编号' });
  }
  const name = str(o.name, 80).trim();
  if (!name) errors.push({ path: `${path}.name`, message: '名称不能为空' });
  const html = typeof o.html === 'string' ? o.html : '';
  const css = typeof o.css === 'string' ? o.css : '';
  if (!html.trim()) errors.push({ path: `${path}.html`, message: 'HTML 片段不能为空' });
  checkSizes(html, css, path, errors);
  checkHtmlSafety(html, `${path}.html`, errors);
  checkCssSafety(css, `${path}.css`, errors);
  checkRawColors('html', html, `${path}.html`, errors);
  checkRawColors('css', css, `${path}.css`, errors);
  if (html.trim()) {
    if (!hasDataUi(firstElementTag(html), code)) {
      if (new RegExp(`\\bdata-ui\\s*=\\s*["']${code.replace(/[.-]/g, m => `\\${m}`)}["']`).test(html)) {
        warnings.push({ path: `${path}.html`, message: `建议把 data-ui="${code}" 放在片段最外层元素上` });
      } else {
        errors.push({ path: `${path}.html`, message: `片段最外层元素须带 data-ui="${code}"` });
      }
    }
  }
  const slots = normalizeSlots(o.slots, `${path}.slots`, errors);
  for (const s of slots) {
    if (!new RegExp(`\\bdata-ui-slot\\s*=\\s*["']${s.name}["']`).test(html)) {
      warnings.push({ path: `${path}.slots`, message: `声明了可替换位置 ${s.name}，但 HTML 里没有 data-ui-slot="${s.name}"` });
    }
  }
  return {
    code,
    name: name || code,
    category: str(o.category, 40).trim(),
    purpose: str(o.purpose).trim(),
    html,
    css,
    slots,
    states: normalizeStates(o.states, `${path}.states`, errors, warnings),
    devNotes: str(o.devNotes, 8000).trim()
  };
}

export function normalizeScene(
  raw: unknown,
  path: string,
  errors: UiLibraryIssue[],
  warnings: UiLibraryIssue[]
): UiLibrarySceneDoc | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path, message: '须为对象' });
    return null;
  }
  const o = raw as Record<string, unknown>;
  const code = str(o.code, 120).trim();
  if (!UI_LIBRARY_CODE_RE.test(code)) {
    errors.push({ path: `${path}.code`, message: `编号格式不对（如 admin.list）：${code || '空'}` });
    return null;
  }
  const name = str(o.name, 80).trim();
  if (!name) errors.push({ path: `${path}.name`, message: '名称不能为空' });
  const html = typeof o.html === 'string' ? o.html : '';
  const css = typeof o.css === 'string' ? o.css : '';
  if (!html.trim()) errors.push({ path: `${path}.html`, message: '标杆页 HTML 不能为空' });
  checkSizes(html, css, path, errors);
  checkHtmlSafety(html, `${path}.html`, errors);
  checkCssSafety(css, `${path}.css`, errors);
  checkRawColors('html', html, `${path}.html`, errors);
  checkRawColors('css', css, `${path}.css`, errors);
  if (html.trim() && extractUiScene(html) !== code) {
    errors.push({ path: `${path}.html`, message: `标杆页须声明 data-ui-scene="${code}"（建议写在 <body> 上）` });
  }
  const requiredBlocks = normalizeBlocks(o.requiredBlocks, `${path}.requiredBlocks`, errors);
  const present = extractUiBlocks(html);
  for (const b of requiredBlocks) {
    if (!present.has(b.block)) {
      errors.push({ path: `${path}.requiredBlocks`, message: `必有区块 ${b.block} 在标杆页里找不到 data-ui-block="${b.block}"` });
    }
  }
  return {
    code,
    name: name || code,
    category: str(o.category, 40).trim(),
    purpose: str(o.purpose).trim(),
    html,
    css,
    requiredBlocks,
    allowedComponents: normalizeCodeList(o.allowedComponents, `${path}.allowedComponents`, errors),
    devNotes: str(o.devNotes, 8000).trim()
  };
}

/**
 * Parses and validates an import document. Never throws; returns errors that block the import
 * and warnings that don't. `existingComponentCodes` lets merge-mode scenes whitelist components
 * that are already in the draft but not in the file.
 */
export function validateUiLibraryDocument(
  raw: unknown,
  options: { endpointKind?: string; existingComponentCodes?: Iterable<string> } = {}
): ValidatedDocument {
  const errors: UiLibraryIssue[] = [];
  const warnings: UiLibraryIssue[] = [];
  const empty: UiLibraryDocument = {
    format: UI_LIBRARY_FORMAT,
    formatVersion: UI_LIBRARY_FORMAT_VERSION,
    endpointKind: options.endpointKind ?? '',
    name: '',
    baseCss: '',
    components: [],
    scenes: []
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { doc: empty, errors: [{ path: '', message: '文件内容须为 JSON 对象' }], warnings };
  }
  const o = raw as Record<string, unknown>;
  if (o.format !== UI_LIBRARY_FORMAT) {
    errors.push({ path: 'format', message: `format 须为 "${UI_LIBRARY_FORMAT}"` });
  }
  if (o.formatVersion !== UI_LIBRARY_FORMAT_VERSION) {
    errors.push({ path: 'formatVersion', message: `不支持的格式版本 ${String(o.formatVersion)}，当前只支持 ${UI_LIBRARY_FORMAT_VERSION}` });
  }
  if (errors.length) return { doc: empty, errors, warnings };

  const endpointKind = str(o.endpointKind, 40).trim();
  if (options.endpointKind && endpointKind && endpointKind !== options.endpointKind) {
    warnings.push({ path: 'endpointKind', message: `文件是给 ${endpointKind} 端做的，当前端是 ${options.endpointKind}` });
  }
  const rawBaseCss = typeof o.baseCss === 'string' ? o.baseCss : '';
  if (bytes(rawBaseCss) > UI_LIBRARY_LIMITS.cssBytes) errors.push({ path: 'baseCss', message: '公共样式超过 100KB' });
  checkCssSafety(rawBaseCss, 'baseCss', errors);
  // `:root { --ui-*: … }` in a library is only a default: it never overrides the endpoint colours.
  const root = extractRootTokenDefaults(rawBaseCss);
  const baseCss = root.css;
  if (root.unknown.length) {
    errors.push({ path: 'baseCss', message: `:root 里定义了端配色契约里没有的变量：${root.unknown.slice(0, 5).join('、')}` });
  }
  checkRawColors('css', baseCss, 'baseCss', errors);

  const tokens = normalizeTokens(o.tokens, errors, warnings);

  // Library runtime (icons sprite, interaction helpers): runs inside the sandboxed prototype frame.
  const baseJs = typeof o.baseJs === 'string' ? o.baseJs : '';
  if (o.baseJs !== undefined && typeof o.baseJs !== 'string') errors.push({ path: 'baseJs', message: '须为字符串' });
  if (bytes(baseJs) > UI_LIBRARY_LIMITS.jsBytes) errors.push({ path: 'baseJs', message: '运行脚本超过 100KB' });
  if (/<\/script/i.test(baseJs)) errors.push({ path: 'baseJs', message: '脚本里不能出现 </script>' });
  if (baseJs.trim()) {
    // Compiled (never run) the way it is injected: as a classic script.
    try {
      new Script(baseJs, { filename: 'baseJs.js' });
    } catch (err) {
      errors.push({ path: 'baseJs', message: `运行脚本语法错误（按普通脚本注入，不能用 import / export）：${err instanceof Error ? err.message.slice(0, 120) : String(err)}` });
    }
  }
  const jsWithoutNamespaces = baseJs.replace(/https?:\/\/www\.w3\.org\/[\w./-]*/gi, '');
  if (/\b(?:import\s*\(|importScripts\s*\(|new\s+Worker\s*\(|fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon)|(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(jsWithoutNamespaces)) {
    errors.push({ path: 'baseJs', message: '运行脚本不能加载外部代码或访问外部地址' });
  }
  let rules: string[] | undefined;
  if (o.rules !== undefined) {
    if (!Array.isArray(o.rules) || o.rules.some(r => typeof r !== 'string')) errors.push({ path: 'rules', message: '须为字符串数组' });
    else rules = (o.rules as string[]).map(r => r.trim().slice(0, 300)).filter(Boolean).slice(0, 50);
  }
  let glossary: Record<string, unknown> | undefined;
  if (o.glossary !== undefined) {
    if (!o.glossary || typeof o.glossary !== 'object' || Array.isArray(o.glossary)) errors.push({ path: 'glossary', message: '须为对象' });
    else if (bytes(JSON.stringify(o.glossary)) > 20 * 1024) errors.push({ path: 'glossary', message: '业务用语超过 20KB' });
    else glossary = o.glossary as Record<string, unknown>;
  }
  const rootDefaults = rootTokenDefaults(root.values, warnings);

  const rawComponents = o.components ?? [];
  const rawScenes = o.scenes ?? [];
  if (!Array.isArray(rawComponents)) errors.push({ path: 'components', message: '须为数组' });
  if (!Array.isArray(rawScenes)) errors.push({ path: 'scenes', message: '须为数组' });
  const compList = Array.isArray(rawComponents) ? rawComponents : [];
  const sceneList = Array.isArray(rawScenes) ? rawScenes : [];
  if (compList.length + sceneList.length > UI_LIBRARY_LIMITS.items) {
    errors.push({ path: '', message: `条目总数不能超过 ${UI_LIBRARY_LIMITS.items}` });
  }

  const seen = new Map<string, string>();
  const components: UiLibraryComponentDoc[] = [];
  compList.forEach((c, i) => {
    const item = normalizeComponent(c, `components[${i}]`, errors, warnings);
    if (!item) return;
    if (seen.has(item.code)) {
      errors.push({ path: `components[${i}].code`, message: `编号 ${item.code} 与 ${seen.get(item.code)} 重复` });
      return;
    }
    seen.set(item.code, `components[${i}]`);
    components.push(item);
  });
  const scenes: UiLibrarySceneDoc[] = [];
  sceneList.forEach((s, i) => {
    const item = normalizeScene(s, `scenes[${i}]`, errors, warnings);
    if (!item) return;
    if (seen.has(item.code)) {
      errors.push({ path: `scenes[${i}].code`, message: `编号 ${item.code} 与 ${seen.get(item.code)} 重复` });
      return;
    }
    seen.set(item.code, `scenes[${i}]`);
    scenes.push(item);
  });

  const knownComponents = new Set([...components.map(c => c.code), ...(options.existingComponentCodes ?? [])]);
  scenes.forEach((s, i) => {
    for (const code of s.allowedComponents) {
      if (!knownComponents.has(code)) {
        errors.push({ path: `scenes[${i}].allowedComponents`, message: `可用控件 ${code} 不在库里` });
      }
    }
  });

  return {
    rootDefaults,
    doc: {
      format: UI_LIBRARY_FORMAT,
      formatVersion: UI_LIBRARY_FORMAT_VERSION,
      endpointKind,
      name: str(o.name, 80).trim(),
      ...(tokens ? { tokens } : {}),
      baseCss,
      ...(baseJs ? { baseJs } : {}),
      ...(rules ? { rules } : {}),
      ...(glossary ? { glossary } : {}),
      components,
      scenes
    },
    errors,
    warnings
  };
}
