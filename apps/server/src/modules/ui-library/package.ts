import {
  UI_LIBRARY_FORMAT,
  UI_LIBRARY_FORMAT_VERSION,
  type UiLibraryComponentDoc,
  type UiLibraryDocument,
  type UiLibraryIssue,
  type UiLibrarySceneDoc
} from '@persim/shared';

/**
 * v2.15 library *package* import: a folder with a `library.json` manifest (controls, scenes,
 * endpoints, shared assets, rules, glossary) plus the HTML/CSS/JS files it points to — the
 * shape designers maintain the library in. One package can serve several endpoints; the
 * importer converts the chosen package endpoint into a standard `suria-ui-library` document,
 * which then goes through the normal dry-run → import flow.
 *
 * Manifest (fields read here):
 *   endpoints: { [key]: { name, css } }            css decides the control family (admin.css / mobile.css)
 *   shared:    { motion?, runtime?, icons? }       paths; motion CSS joins baseCss, icons + runtime become baseJs
 *   controls:  [{ id, name, endpoint, usage, aliases?, source }]   source = "file.html#id" | "file.css"
 *   scenes:    [{ id, title, endpoint, businessLine?, file, controls[], missingControls[] }]
 *   rules?: string[]    glossary?: object
 */

export interface LibraryPackageInput {
  manifest: unknown;
  /** Package-relative path → text content. */
  files: Record<string, string>;
  /** Key of `manifest.endpoints` to import. */
  packageEndpoint: string;
}

export interface LibraryPackageResult {
  doc: UiLibraryDocument | null;
  errors: UiLibraryIssue[];
  warnings: UiLibraryIssue[];
  /** Controls the package itself marks as still missing (become "待补控件" on import). */
  missingControls: Array<{ code: string; scene: string }>;
}

const MAX_PACKAGE_ENDPOINT_KEY = /^[a-z][a-z0-9_-]{0,31}$/i;

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Package-relative path; null when it climbs out of the package root or is absolute/hidden. */
function normPath(p: string): string | null {
  if (!p || p.includes('\0')) return null;
  const normalized = p.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const parts: string[] = [];
  for (const seg of normalized.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (seg.startsWith('.')) {
      return null;
    } else {
      parts.push(seg);
    }
  }
  return parts.length ? parts.join('/') : null;
}

/** Strict key check for uploaded package file map keys (no `..`, no absolute paths, no dotfiles). */
export function isSafePackageFileKey(p: string): boolean {
  if (!p || p.includes('\0')) return false;
  const normalized = p.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  const segs = normalized.split('/').filter(Boolean);
  if (segs.length === 0) return false;
  return segs.every(seg => seg !== '.' && seg !== '..' && !seg.startsWith('.'));
}

/**
 * Same-length copy of the HTML with comment, script and style bodies blanked out, so tag
 * matching never trips over `</div>` written inside a comment or a script string.
 */
function maskRawText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->|(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi, (all: string, open?: string, _t?: string, body?: string, close?: string) =>
    open !== undefined ? open + ' '.repeat(body!.length) + close! : ' '.repeat(all.length)
  );
}

/** End index (exclusive) of the element whose start tag ends at `from`, balanced by tag name. */
function closeOf(masked: string, tag: string, from: number): number {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    if (m[1]) depth -= 1;
    else if (!/\/>$/.test(m[0])) depth += 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

const VOID_TAGS = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'source']);

/** Element whose start tag carries `data-ui="code"`, returned as outer HTML (balanced by tag name). */
export function extractElementByDataUi(html: string, code: string, masked = maskRawText(html)): string | null {
  const esc = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = new RegExp(`<([a-zA-Z][\\w-]*)\\b[^>]*\\bdata-ui\\s*=\\s*["']${esc}["'][^>]*>`, 'i').exec(masked);
  if (!start) return null;
  const tag = start[1]!.toLowerCase();
  if (/\/>$/.test(start[0]) || VOID_TAGS.has(tag)) return html.slice(start.index, start.index + start[0].length);
  const end = closeOf(masked, tag, start.index + start[0].length);
  return end === -1 ? null : html.slice(start.index, end);
}

/** Inner HTML of the first element with the given class (balanced by tag name). */
function innerOfClass(html: string, cls: string): string | null {
  const masked = maskRawText(html);
  const start = new RegExp(`<([a-zA-Z][\\w-]*)\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>`, 'i').exec(masked);
  if (!start) return null;
  const tag = start[1]!.toLowerCase();
  const from = start.index + start[0].length;
  const end = closeOf(masked, tag, from);
  if (end === -1) return null;
  const closeTag = masked.slice(0, end).lastIndexOf('<');
  return html.slice(from, closeTag);
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Documentation gallery block (`.doc-spec`) → snippet + rules text. */
function fromDocSpec(block: string, code: string): { html: string; notes: string } {
  const body = innerOfClass(block, 'doc-spec-body') ?? '';
  // Captions inside the gallery become comments so the snippet stays copyable.
  const snippet = body.replace(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bdoc-state\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi, (_m, t: string) => `<!-- ${textOf(t)} -->`);
  const rulesBlock = innerOfClass(block, 'doc-rules');
  const notes = rulesBlock
    ? [...rulesBlock.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(m => `- ${textOf(m[1]!)}`).join('\n')
    : '';
  return { html: `<div data-ui="${code}">\n${snippet.trim()}\n</div>`, notes };
}

/** Nearest preceding `.doc-group` heading before `index` (the gallery's section name). */
function groupBefore(html: string, index: number): string {
  let found = '';
  for (const m of html.slice(0, index).matchAll(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bdoc-group\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi)) found = textOf(m[1]!);
  return found;
}

/** Drops the package's own asset links: the platform injects library CSS / runtime itself. */
function stripPackageAssets(html: string): string {
  return html
    .replace(/<link\b[^>]*\bhref\s*=\s*["'](?!https?:|\/\/)[^"']*["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*\bsrc\s*=\s*["'](?!https?:|\/\/)[^"']*["'][^>]*>\s*<\/script>\s*/gi, '');
}

export function listPackageEndpoints(manifest: unknown): Array<{ key: string; name: string; family: 'desktop' | 'mobile' }> {
  const eps = (manifest as { endpoints?: Record<string, { name?: string; css?: string }> } | null)?.endpoints;
  if (!eps || typeof eps !== 'object') return [];
  return Object.entries(eps).map(([key, v]) => ({
    key,
    name: str(v?.name) || key,
    family: /mobile/i.test(str(v?.css)) ? 'mobile' : 'desktop'
  }));
}

export function convertLibraryPackage(input: LibraryPackageInput): LibraryPackageResult {
  const errors: UiLibraryIssue[] = [];
  const warnings: UiLibraryIssue[] = [];
  const missingControls: LibraryPackageResult['missingControls'] = [];
  const m = input.manifest as Record<string, any> | null;
  if (!m || typeof m !== 'object') return { doc: null, errors: [{ path: 'library.json', message: 'library.json 不是对象' }], warnings, missingControls };
  const files = new Map<string, string>();
  for (const [k, v] of Object.entries(input.files ?? {})) {
    if (typeof v !== 'string') continue;
    const key = isSafePackageFileKey(k) ? normPath(k) : null;
    if (key === null) errors.push({ path: k, message: '文件路径越出了库文件夹' });
    else if (files.has(key)) errors.push({ path: k, message: `与另一个文件归一后同名：${key}` });
    else files.set(key, v);
  }
  const file = (p: string) => {
    const key = normPath(p);
    return key === null ? undefined : files.get(key);
  };
  // Bound the work before converting anything.
  const rawControls = Array.isArray(m.controls) ? (m.controls as unknown[]) : [];
  const rawScenes = Array.isArray(m.scenes) ? (m.scenes as unknown[]) : [];
  if (files.size > 2000 || rawControls.length > 400 || rawScenes.length > 400) {
    return { doc: null, errors: [{ path: 'library.json', message: '库包太大：文件不超过 2000 个，控件、场景各不超过 400 个' }], warnings, missingControls };
  }
  const badEntry = (list: unknown[], name: string) =>
    list.forEach((x, i) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) errors.push({ path: `${name}[${i}]`, message: '须为对象' });
    });
  badEntry(rawControls, 'controls');
  badEntry(rawScenes, 'scenes');
  // Each HTML file is masked once and reused for every lookup.
  const maskedCache = new Map<string, string>();
  const masked = (p: string, html: string) => {
    let v = maskedCache.get(p);
    if (v === undefined) {
      v = maskRawText(html);
      maskedCache.set(p, v);
    }
    return v;
  };

  const key = input.packageEndpoint;
  const ep = MAX_PACKAGE_ENDPOINT_KEY.test(key) ? m.endpoints?.[key] : undefined;
  if (!ep) {
    return { doc: null, errors: [{ path: 'endpoints', message: `库包里没有端「${key}」` }], warnings, missingControls };
  }
  const family = /mobile/i.test(str(ep.css)) ? 'mobile' : 'desktop';
  const cssPath = str(ep.css);
  const css = file(cssPath);
  if (css === undefined) errors.push({ path: cssPath || 'endpoints.css', message: `缺少样式文件 ${cssPath}` });
  const shared = (m.shared ?? {}) as Record<string, unknown>;
  const motion = str(shared.motion) ? file(str(shared.motion)) : undefined;
  if (str(shared.motion) && motion === undefined) warnings.push({ path: str(shared.motion), message: '缺少动效样式文件，已跳过' });
  const jsParts: string[] = [];
  for (const k of ['icons', 'runtime']) {
    const p = str(shared[k]);
    if (!p) continue;
    const js = file(p);
    if (js === undefined) warnings.push({ path: p, message: `缺少${k === 'icons' ? '图标' : '交互运行时'}脚本，已跳过` });
    else jsParts.push(`/* ${p} */\n${js}`);
  }

  // Scenes of this endpoint, and the scene files of the whole family (control examples may live there).
  const allScenes = rawScenes.filter((x): x is Record<string, any> => Boolean(x) && typeof x === 'object' && !Array.isArray(x));
  const familyEndpoints = new Set(listPackageEndpoints(m).filter(e => e.family === family).map(e => e.key));
  const familyFiles = [...new Set(allScenes.filter(s => familyEndpoints.has(str(s.endpoint))).map(s => normPath(str(s.file))).filter((p): p is string => Boolean(p)))];

  const declared = rawControls
    .filter((x): x is Record<string, any> => Boolean(x) && typeof x === 'object' && !Array.isArray(x))
    .filter(c => str(c.endpoint) === family);
  // The placeholder for missing controls is provided by the platform, not imported as a control.
  const controls = declared.filter(c => !str(c.id).endsWith('.missing'));
  // Controls scenes use with data-ui but the manifest never declared: pick them up from the pages.
  const declaredCodes = new Set(controls.map(c => str(c.id)));
  for (const s of allScenes.filter(sc => familyEndpoints.has(str(sc.endpoint)))) {
    for (const used of Array.isArray(s.controls) ? s.controls : []) {
      if (typeof used !== 'string' || declaredCodes.has(used) || used.endsWith('.missing')) continue;
      declaredCodes.add(used);
      controls.push({ id: used, name: used, endpoint: family, usage: '', source: '', __undeclared: true });
      warnings.push({ path: `controls.${used}`, message: `控件 ${used} 场景页在用但清单里没登记，已从场景页提取，请补登记名称和用途` });
    }
  }
  const components: UiLibraryComponentDoc[] = [];
  for (const c of controls) {
    const code = str(c.id).trim();
    const [srcFile, anchor] = str(c.source).split('#') as [string, string | undefined];
    let html: string | null = null;
    let notes = '';
    let category = '';
    const srcHtml = /\.html?$/i.test(srcFile ?? '') ? file(srcFile!) : undefined;
    if (srcHtml) {
      const block = extractElementByDataUi(srcHtml, anchor || code, masked(normPath(srcFile!) ?? srcFile!, srcHtml));
      if (block && /\bdoc-spec\b/.test(block.slice(0, block.indexOf('>')))) {
        ({ html, notes } = fromDocSpec(block, code));
        category = groupBefore(srcHtml, srcHtml.indexOf(block));
      } else if (block) {
        html = block;
      }
    }
    if (!html) {
      for (const f of familyFiles) {
        const page = file(f);
        const found = page ? extractElementByDataUi(page, code, masked(f, page)) : null;
        if (found) {
          html = found;
          category = category || '场景内控件';
          break;
        }
      }
    }
    if (!html) {
      warnings.push({ path: `controls.${code}`, message: `控件 ${code} 在库包里找不到示例 HTML，已用空壳代替` });
      html = `<div data-ui="${code}"></div>`;
    }
    const aliases = Array.isArray(c.aliases) ? c.aliases.filter((a: unknown) => typeof a === 'string' && a) : [];
    components.push({
      code,
      name: str(c.name) || code,
      category: category || '其他',
      purpose: [str(c.usage), aliases.length ? `也叫：${aliases.join('、')}` : ''].filter(Boolean).join('；'),
      html: stripPackageAssets(html),
      css: '',
      slots: [],
      states: {},
      devNotes: notes
    });
  }
  const componentCodes = new Set(components.map(c => c.code));

  const scenes: UiLibrarySceneDoc[] = [];
  for (const s of allScenes.filter(sc => str(sc.endpoint) === key)) {
    const code = str(s.id).trim();
    const html = file(str(s.file));
    if (html === undefined) {
      errors.push({ path: `scenes.${code}`, message: `缺少场景页文件 ${str(s.file)}` });
      continue;
    }
    const used = (Array.isArray(s.controls) ? s.controls : []).filter((x: unknown): x is string => typeof x === 'string');
    // Local scripts other than the shared runtime would be dropped with the asset links: say so.
    const sharedPaths = new Set(['icons', 'runtime'].map(k => normPath(str(shared[k]))).filter(Boolean));
    const base = str(s.file).split('/').slice(0, -1).join('/');
    for (const sm of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']((?!https?:|\/\/)[^"']+)["']/gi)) {
      const resolved = normPath(`${base}/${sm[1]}`);
      if (!resolved || !sharedPaths.has(resolved)) {
        warnings.push({ path: `scenes.${code}`, message: `场景页引用的脚本 ${sm[1]} 不是库的公共运行脚本，导入后不会带上；如需保留请并入 shared.runtime` });
      }
    }
    const unknown = used.filter(x => !componentCodes.has(x));
    if (unknown.length) warnings.push({ path: `scenes.${code}`, message: `场景用到的控件不在本端控件里，已从可用控件中去掉：${unknown.join('、')}` });
    for (const miss of Array.isArray(s.missingControls) ? s.missingControls : []) {
      if (typeof miss === 'string' && miss && missingControls.length < 200) missingControls.push({ code: miss, scene: code });
    }
    scenes.push({
      code,
      name: str(s.title) || code,
      category: str(s.businessLine) || '通用',
      purpose: [str(s.businessLine), str(s.title)].filter(Boolean).join(' · '),
      html: stripPackageAssets(html),
      css: '',
      requiredBlocks: [],
      allowedComponents: used.filter(x => componentCodes.has(x)),
      devNotes: ''
    });
  }

  const doc: UiLibraryDocument = {
    format: UI_LIBRARY_FORMAT,
    formatVersion: UI_LIBRARY_FORMAT_VERSION,
    endpointKind: family,
    name: [str(m.project), str(ep.name)].filter(Boolean).join(' · ') || str(m.library),
    baseCss: [css ?? '', motion ?? ''].filter(Boolean).join('\n\n'),
    ...(jsParts.length ? { baseJs: jsParts.join('\n\n') } : {}),
    ...(Array.isArray(m.rules) ? { rules: (m.rules as unknown[]).filter((r): r is string => typeof r === 'string') } : {}),
    ...(m.glossary && typeof m.glossary === 'object' && !Array.isArray(m.glossary) ? { glossary: m.glossary as Record<string, unknown> } : {}),
    components,
    scenes
  };
  return { doc, errors, warnings, missingControls };
}
