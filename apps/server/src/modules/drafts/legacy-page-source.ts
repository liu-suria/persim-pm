import type { DatabaseSync } from 'node:sqlite';
import { lstatSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { isAllowedAssetPath } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { parseJsonObject, parseJsonOr } from '../../utils/primitives.js';
import { readPageFile } from '../../utils/safe-file.js';
import { getAttr, isElement, parseHtmlDoc, serializeHtmlDoc, setAttr, walkHtml } from '../prototype-v2/ast-helpers.js';
import { readHead } from '../prototype-v2/heads.js';
import { readLegacyPageHtml } from './service.js';

/** Old content of a page without a v2 head, ready to enter the atomic gate as one page's first package. */
interface LegacyPageSource {
  html: string;
  assets: Record<string, Uint8Array>;
}

const SOURCE_INCOMPLETE = 'LEGACY_SOURCE_INCOMPLETE';
const MULTI_SCREEN = 'LEGACY_MULTI_SCREEN';
const URL_ATTRS = ['src', 'poster', 'href'] as const;
/** Elements whose href is navigation, not a file the screen loads; the gate judges those links. */
const NAV_TAGS = new Set(['a', 'area', 'base', 'form']);
/** Links that may point at a page file to open or download (`<a href="manual.pdf" download>`). */
const LINK_TAGS = new Set(['a', 'area']);
const CSS_URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const CSS_IMPORT_RE = /@import\s+(['"])([^'"]+)\1/gi;

/** Every file of the legacy page: its folder, else the package frozen with its latest milestone. */
function legacyPageFiles(db: DatabaseSync, assetsRoot: string, slug: string, pageId: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const folder = join(assetsRoot, slug, 'pages', pageId);
  if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    const walk = (rel: string) => {
      for (const entry of readdirSync(join(folder, rel), { withFileTypes: true })) {
        const path = rel ? rel + '/' + entry.name : entry.name;
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) {
          const bytes = readPageFile(assetsRoot, slug, pageId, path);
          if (bytes) files.set(path, bytes);
        }
      }
    };
    walk('');
    return files;
  }
  const latest = db
    .prepare("SELECT id, summary_json FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1")
    .get(pageId) as { id: string; summary_json: string | null } | undefined;
  if (!latest) return files;
  const prefix = 'pages/' + pageId + '/';
  const frozen = db
    .prepare(
      `SELECT f.path, b.bytes FROM milestone_asset_files f JOIN milestone_asset_blobs b ON b.hash = f.hash
       WHERE f.milestone_id = ? AND substr(f.path, 1, ?) = ? ORDER BY f.path`
    )
    .all(latest.id, prefix.length, prefix) as Array<{ path: string; bytes: Uint8Array }>;
  for (const row of frozen) files.set(row.path.slice(prefix.length), Buffer.from(row.bytes));
  const packageFiles = parseJsonObject(latest.summary_json).packageFiles;
  const listed = (Array.isArray(packageFiles) ? packageFiles : []).filter(
    (p): p is string => typeof p === 'string' && p.startsWith(prefix)
  );
  const missing = listed.filter((p) => !files.has(p.slice(prefix.length)));
  if (missing.length) {
    throw new CommandError('来源页面的文件包缺失（' + missing[0].slice(prefix.length) + '），请修复后再创建改版', 409, SOURCE_INCOMPLETE);
  }
  return files;
}

/**
 * The screens of a legacy page: its entry file, every other HTML file in it and every entries.json screen.
 * index.html is the mirror an old save wrote of the entry (not a screen) only when its bytes are the entry
 * content actually used (`entryHtml`) or the entry file's own bytes; otherwise it may hold a screen of its own
 * and cannot be proven a copy. Every screen entries.json lists, other than the entry, is a screen.
 */
function legacyScreens(files: Map<string, Buffer>, entryFile: string, entryHtml: string): string[] {
  const screens = new Set([entryFile]);
  const entry = files.get(entryFile);
  const used = Buffer.from(entryHtml, 'utf8');
  for (const path of files.keys()) {
    if (!/\.html?$/i.test(path) || path === entryFile) continue;
    if (path === 'index.html') {
      const index = files.get(path)!;
      if (index.equals(used) || entry?.equals(index)) continue;
    }
    screens.add(path);
  }
  const manifest = files.get('entries.json');
  if (manifest) {
    const parsed = parseJsonOr<unknown>(manifest.toString('utf8'), undefined);
    if (parsed === undefined) {
      throw new CommandError('来源页面的 entries.json 无法解析，请修复后再创建改版', 409, SOURCE_INCOMPLETE);
    }
    const items: unknown[] = Array.isArray(parsed) ? parsed : [];
    for (const item of items) {
      const file = (item as { file?: unknown; mirrorsMain?: unknown })?.file;
      if (typeof file !== 'string' || !file.trim() || (item as { mirrorsMain?: unknown }).mirrorsMain === true) continue;
      if (file === entryFile) continue;
      screens.add(file);
    }
  }
  return [...screens];
}

/**
 * Maps one URL of the legacy screen to the package asset it becomes (`./assets/...`) and records its bytes.
 * Returns undefined for a URL that is not a page file (external, data:, shared, fragment). A page file that
 * cannot be carried refuses the copy, except paths the gate already refuses (absolute project paths, ../).
 */
function carryRef(
  ref: string,
  ctx: { files: Map<string, Buffer>; selfPrefix: RegExp; assets: Record<string, Uint8Array>; claimed: Map<string, string> },
  link = false
): string | undefined {
  const raw = ref.trim();
  const self = ctx.selfPrefix.test(raw);
  if (!raw || (!self && /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw))) return undefined;
  if (raw.startsWith('/') && !self) return undefined;
  const local = raw.replace(ctx.selfPrefix, '');
  const cut = local.search(/[?#]/);
  const bare = cut < 0 ? local : local.slice(0, cut);
  // The query and fragment (`icons.svg#approve`) stay on the rewritten reference. Only the old `v=` cache
  // buster is dropped: it never selected content, and the gate refuses it in v2 packages.
  const suffix = cut < 0 ? '' : withoutCacheBuster(local.slice(cut));
  let rel: string;
  try {
    rel = posix.normalize(decodeURIComponent(bare).replace(/^\.\//, ''));
  } catch {
    rel = bare;
  }
  // A link the gate does not judge is refused by where it lands (`sub/../manual.pdf` is the page's own file), so
  // it is never left out silently; any other reference with `../` stays for the gate to refuse.
  const gateRefuses = self || rel === '..' || rel.startsWith('../') || (!link && raw.includes('../'));
  const target = packageAssetPath(rel, ctx.files);
  const bytes = ctx.files.get(rel);
  // A link is carried only when it opens a page file that exists: a screen link (`*.html`) is navigation the
  // gate judges, and a link to no file loses nothing. A linked file a package cannot hold is refused below.
  if (link && (!bytes || /\.html?$/i.test(rel))) return undefined;
  if (!bytes || !isAllowedAssetPath(target)) {
    // An absolute download link to this very page's file (`<a href="/project-assets/<slug>/pages/<id>/manual.pdf">`)
    // that exists but cannot be a package asset is refused like a relative one: the gate does not refuse a link,
    // so it would be dropped silently. Other absolute references stay for the gate to refuse.
    if (gateRefuses && !(link && self && bytes)) return undefined;
    throw new CommandError(
      bytes
        ? '来源页面引用了无法带入原子原型 v2 的文件：' + rel + '（仅支持图片、字体、JSON、视频资源），请先迁移该页面'
        : '来源页面引用的文件缺失：' + rel + '，请修复后再创建改版',
      409,
      SOURCE_INCOMPLETE
    );
  }
  if (/[\s"'()\\<>]/.test(suffix)) {
    throw new CommandError('来源页面的引用 ' + raw + ' 带有无法原样保留的参数或锚点，请修复后再创建改版', 409, SOURCE_INCOMPLETE);
  }
  const owner = ctx.claimed.get(target);
  if (owner !== undefined && owner !== rel) {
    throw new CommandError(
      '来源页面的两个文件 ' + owner + ' 与 ' + rel + ' 会落到同一个原型文件 ' + target + '，请先改名其中一个',
      409,
      SOURCE_INCOMPLETE
    );
  }
  ctx.claimed.set(target, rel);
  ctx.assets[target] = bytes;
  return './' + target + suffix;
}

/** `?v=2&theme=dark#approve` → `?theme=dark#approve`; `?v=2` → ``. */
function withoutCacheBuster(suffix: string): string {
  const hashAt = suffix.indexOf('#');
  const fragment = hashAt < 0 ? '' : suffix.slice(hashAt);
  const query = (hashAt < 0 ? suffix : suffix.slice(0, hashAt)).replace(/^\?/, '');
  const kept = query.split('&').filter((part) => part && !/^v=/i.test(part));
  return (kept.length ? '?' + kept.join('&') : '') + fragment;
}

/**
 * The package path a page file becomes. A file already under assets/ keeps its path; any other file moves
 * under assets/, unless the folder also holds a file at that very path (`logo.svg` beside `assets/logo.svg`),
 * in which case it goes under assets/_page/ so neither file's bytes replace the other's.
 */
function packageAssetPath(rel: string, files: Map<string, Buffer>): string {
  if (rel.startsWith('assets/')) return rel;
  const plain = 'assets/' + rel;
  return files.has(plain) ? 'assets/_page/' + rel : plain;
}

/** Page files that still hold something: everything but hidden bookkeeping files and blank files. */
function leftoverContent(files: Map<string, Buffer>): string[] {
  return [...files]
    .filter(([path, bytes]) => !path.split('/').some((part) => part.startsWith('.')) && bytes.toString('utf8').trim() !== '')
    .map(([path]) => path)
    .sort();
}

function rewriteCss(css: string, map: (ref: string) => string | undefined): string {
  return css
    .replace(CSS_URL_RE, (whole, quote: string, ref: string) => {
      const next = map(ref);
      return next ? 'url(' + quote + next + quote + ')' : whole;
    })
    .replace(CSS_IMPORT_RE, (whole, quote: string, ref: string) => {
      const next = map(ref);
      return next ? '@import ' + quote + next + quote : whole;
    });
}

/**
 * Collects a headless (legacy) page as migration input for its first v2 package (a revised copy, a release
 * refreeze, a copy edit): its entry HTML (draft row, page folder, else latest milestone) plus every page file
 * the screen loads, rewritten to `./assets/...` package assets. A multi-screen legacy page cannot be folded into
 * views faithfully here, so it is refused (409), as is a referenced file that is missing or cannot be a package
 * asset, and a folder that lost its entry file but still holds other screens or files. Read-only.
 * `editedHtml` replaces the stored entry HTML (a copy edit of it); its references are carried the same way.
 * Returns undefined when the page has a v2 head (its package is the source) or has no legacy content at all.
 */
export function readLegacyPageSource(
  db: DatabaseSync,
  assetsRoot: string,
  pageId: string,
  editedHtml?: string
): LegacyPageSource | undefined {
  if (readHead(db, pageId)) return undefined;
  const page = db
    .prepare('SELECT p.entry_file, j.slug FROM pages p JOIN projects j ON j.id = p.project_id WHERE p.id = ?')
    .get(pageId) as { entry_file: string | null; slug: string } | undefined;
  if (!page || ![page.slug, pageId].every((id) => /^[\w-]+$/.test(id))) {
    throw new CommandError('来源页面目录无效', 409, SOURCE_INCOMPLETE);
  }
  const stored = readLegacyPageHtml(db, pageId, assetsRoot);
  const html = editedHtml ?? stored;
  const files = legacyPageFiles(db, assetsRoot, page.slug, pageId);
  if (!html?.trim()) {
    const left = leftoverContent(files);
    if (!left.length) return undefined;
    throw new CommandError(
      '来源页面的入口文件 ' + (page.entry_file || 'index.html') + ' 缺失或为空，但目录里还有其他内容（' + left.slice(0, 5).join('、') +
        (left.length > 5 ? ' 等 ' + left.length + ' 个文件' : '') + '），请修复后再创建改版',
      409,
      SOURCE_INCOMPLETE
    );
  }
  const screens = legacyScreens(files, page.entry_file || 'index.html', stored ?? html);
  if (screens.length > 1) {
    throw new CommandError(
      '来源页面是旧版多屏原型（' + screens.length + ' 个页面：' + screens.join('、') + '），需先迁移为原子原型 v2 后再创建改版',
      409,
      MULTI_SCREEN
    );
  }
  const assets: Record<string, Uint8Array> = Object.create(null);
  const selfPrefix = new RegExp('^(?:https?:)?(?://[^/]+)?/project-assets/' + page.slug + '/pages/' + pageId + '/', 'i');
  const claimed = new Map<string, string>();
  const map = (ref: string, link = false) => carryRef(ref, { files, selfPrefix, assets, claimed }, link);
  const doc = parseHtmlDoc(html);
  let changed = false;
  walkHtml(doc, (node) => {
    if (!isElement(node)) return;
    const tag = node.tagName.toLowerCase();
    for (const name of URL_ATTRS) {
      const link = name === 'href' && LINK_TAGS.has(tag);
      if (name === 'href' && NAV_TAGS.has(tag) && !link) continue;
      const value = getAttr(node, name);
      const next = value === undefined ? undefined : map(value, link);
      if (next) {
        setAttr(node, name, next);
        changed = true;
      }
    }
    const srcset = getAttr(node, 'srcset');
    if (srcset) {
      const next = srcset
        .split(',')
        .map((candidate) => {
          const [url = '', ...rest] = candidate.trim().split(/\s+/);
          const mapped = url ? map(url) : undefined;
          return mapped ? [mapped, ...rest].join(' ') : candidate.trim();
        })
        .join(', ');
      if (next !== srcset.split(',').map((c) => c.trim()).join(', ')) {
        setAttr(node, 'srcset', next);
        changed = true;
      }
    }
    const style = getAttr(node, 'style');
    if (style) {
      const next = rewriteCss(style, map);
      if (next !== style) {
        setAttr(node, 'style', next);
        changed = true;
      }
    }
    if (tag === 'style') {
      for (const child of node.childNodes) {
        if (child.nodeName !== '#text') continue;
        const text = child as { value: string };
        const next = rewriteCss(text.value, map);
        if (next !== text.value) {
          text.value = next;
          changed = true;
        }
      }
    }
  });
  return { html: changed ? serializeHtmlDoc(doc) : html, assets };
}
