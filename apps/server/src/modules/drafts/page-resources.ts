import { isReviewAssetPath } from '../../utils/assets-root.js';
import { sha256 } from '../../utils/ids.js';
import { inspectScriptRequests } from './script-requests.js';
import { legacyContentPath, verifiedLegacyContent } from '../../utils/legacy-content.js';
import { CommandError } from '../../utils/command.js';
import { BoundedCache } from '../../utils/bounded-cache.js';

type FileReader = (relativeToProject: string) => Buffer | undefined;

interface CachedScriptRefs {
  docUrls: string[];
  baseUrls: string[];
  dynamic: boolean;
}

// Keyed by the text's hash, so an entry never goes stale; LRU-bounded by count.
const scriptRefCache = new BoundedCache<string, CachedScriptRefs>({ maxEntries: 512 });
const styleRefCache = new BoundedCache<string, string[]>({ maxEntries: 512 });

function extractScriptRefs(text: string): CachedScriptRefs {
  const key = text.length >= 256 ? sha256(text) : null;
  if (key) {
    const hit = scriptRefCache.get(key);
    if (hit) return hit;
  }
  const docUrls: string[] = [];
  const baseUrls: string[] = [];
  let dynamic = false;
  inspectScriptRequests(text, url => docUrls.push(url), () => { dynamic = true; });
  for (const m of text.matchAll(/(?:\b(?:import|export)\s+(?:[^;'"\n]*?\sfrom\s*)?|\bimport\s*\(\s*|\bnew\s+URL\(\s*)['"](\.{1,2}\/[^'"]+|\/project-assets\/[^'"]+)['"]/g)) {
    baseUrls.push(m[1]);
  }
  const parsed: CachedScriptRefs = { docUrls, baseUrls, dynamic };
  if (key) {
    scriptRefCache.set(key, parsed);
  }
  return parsed;
}

function extractStyleRefs(text: string): string[] {
  const key = text.length >= 256 ? sha256(text) : null;
  if (key) {
    const hit = styleRefCache.get(key);
    if (hit) return hit;
  }
  const urls: string[] = [];
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'"]+))\s*\)|@import\s+["']([^"']+)["']/gi
  )) {
    urls.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  }
  if (key) {
    styleRefCache.set(key, urls);
  }
  return urls;
}

function parseAttributes(attrs: string) {
  const result = new Map<string, string>();
  for (const m of attrs.matchAll(/([^\s=/<>'"]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const key = m[1].toLowerCase();
    if (!result.has(key)) result.set(key, (m[2] ?? m[3] ?? m[4] ?? '').trim());
  }
  return result;
}

export function pageResourceValidator(
  slug: string,
  pageId: string,
  read: FileReader,
  options?: { allowMissingAssets?: boolean; assetsOnly?: boolean; strictProjectReferences?: boolean; onDynamic?: () => void }
) {
  const allowMissingAssets = options?.allowMissingAssets === true;
  const root = 'https://package.invalid/project-assets/' + encodeURIComponent(slug) + '/';
  const page = root + 'pages/' + encodeURIComponent(pageId) + '/';
  const checked = new Set<string>();
  let documentBase = page;

  function reference(raw: string, base: string, from: string) {
    // Remote URLs, inline data and expressions are checked by the runtime/browser.
    if (!raw || raw.startsWith('#')) return;
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(raw)) {
      const absolute = new URL(raw,base);
      if (!['http:', 'https:'].includes(absolute.protocol) || !absolute.pathname.startsWith(new URL(root).pathname)) return;
      raw = absolute.pathname;
    }
    if (/\$\{|\{\{/.test(raw)) { options?.onDynamic?.(); return; }
    const url = new URL(raw.replaceAll('&amp;', '&'), base);
    url.search = '';
    url.hash = '';
    if (options?.strictProjectReferences && url.pathname.startsWith('/project-assets/') && !url.href.startsWith(root)) {
      throw new CommandError('快照引用了项目范围外的静态资源：' + raw, 400);
    }
    if (!url.href.startsWith(root) || checked.has(url.href)) return;
    const path = decodeURIComponent(url.href.slice(root.length));
    if (!path || !isReviewAssetPath(path) || path.split('/').some((p) => p === '..' || p === '.') || path.includes('\\')) {
      throw new CommandError('无效静态资源路径：' + raw, 400);
    }
    let bytes = read(path);
    if (!bytes) {
      const canonical = legacyContentPath(path);
      if (canonical) bytes = verifiedLegacyContent(canonical, read(canonical));
    }
    if (!bytes) {
      if (allowMissingAssets) {
        checked.add(url.href);
        return;
      }
      throw new CommandError(`页面包缺少静态资源：${from} → ${raw}`, 400);
    }
    checked.add(url.href);
    if (/\.css$/i.test(path)) styles(bytes.toString(), url.href, path);
    if (/\.[cm]?js$/i.test(path)) scripts(bytes.toString(), url.href, path);
  }

  function scripts(text: string, base: string, from: string) {
    const parsed = extractScriptRefs(text);
    if (parsed.dynamic) options?.onDynamic?.();
    for (const url of parsed.docUrls) reference(url, documentBase, from);
    for (const url of parsed.baseUrls) reference(url, base, from);
  }

  function styles(text: string, base: string, from: string) {
    for (const url of extractStyleRefs(text)) {
      reference(url, base, from);
    }
  }

  return function inspect(entry: string, html: string, kind: 'html' | 'css' | 'js' = 'html') {
    const base = new URL(entry, page).href;
    documentBase = kind === 'html' ? base : page;
    checked.clear();
    if (kind === 'css') return styles(html, base, entry);
    if (kind === 'js') return scripts(html, base, entry);
    // Script bodies can contain HTML strings for other views; only inspect real
    // opening tags. The controlled render base is the page's asset directory.
    const tags =
      /<!--[\s\S]*?-->|<(script|style|textarea|title|template)\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/\1\s*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
    const open: Array<{ tag: string; board?: boolean; phone?: boolean; dialog?: boolean }> = [];
    let phones = 0;
    for (const m of html.matchAll(tags)) {
      const tag = (m[1] ?? m[5] ?? '').toLowerCase();
      if (!tag) continue;
      if (m[4] === '/') {
        const idx = open.map((node) => node.tag).lastIndexOf(tag);
        if (idx >= 0) open.length = idx;
        continue;
      }
      const attrs = parseAttributes(m[2] ?? m[6] ?? '');
      if (tag === 'style') styles(m[3], base, entry);
      else if (tag === 'script' || tag === 'img' || tag === 'source')
        reference(attrs.get('src') ?? '', base, entry);
      else if (
        tag === 'link' &&
        /(?:^|\s)(?:stylesheet|preload|modulepreload|icon)(?:\s|$)/i.test(attrs.get('rel') ?? '')
      ) {
        reference(attrs.get('href') ?? '', base, entry);
      }
      if (tag === 'script' && m[3]) scripts(m[3], base, entry);
      if (tag === 'video' || tag === 'audio' || tag === 'track' || tag === 'iframe') reference(attrs.get('src') ?? '', base, entry);
      if (tag === 'video') reference(attrs.get('poster') ?? '', base, entry);
      if (tag === 'object') reference(attrs.get('data') ?? '', base, entry);
      if (tag === 'image' || tag === 'use') reference(attrs.get('href') ?? attrs.get('xlink:href') ?? '', base, entry);
      if (attrs.has('srcset') && !attrs.get('srcset')!.includes('data:')) {
        for (const candidate of attrs.get('srcset')!.split(',')) reference(candidate.trim().split(/\s+/)[0], base, entry);
      }
      for (const [name, handler] of attrs) {
        if (/^on[a-z]/i.test(name)) scripts(handler, base, entry);
      }
      if (attrs.has('style')) styles(attrs.get('style')!, base, entry);
      if (m[1] || /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag))
        continue;
      const classes = (attrs.get('class') ?? '').split(/\s+/);
      const dialog = tag === 'dialog' || attrs.get('role') === 'dialog' || open.at(-1)?.dialog;
      if (
        !dialog &&
        /^(?:article|main|section|div)$/.test(tag) &&
        classes.some((c) => ['phone', 'device', 'screen-phone', 'recruit-phone'].includes(c))
      ) {
        const board = open.findLast((parent) => parent.board);
        if (board && !board.phone) {
          phones++;
          board.phone = true;
        }
      }
      open.push({
        tag,
        dialog,
        board: !dialog && tag === 'article' && classes.some((c) => c === 'item' || c === 'flow-item')
      });
    }
    if (!options?.assetsOnly && phones > 1) {
      throw new CommandError(`分屏 ${entry} 含 ${phones} 个旧式手机画板，请先拆成独立入口`, 400);
    }
  };
}
