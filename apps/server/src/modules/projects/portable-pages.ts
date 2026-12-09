import type { DatabaseSync } from 'node:sqlite';
import { SHARED_ASSET_KINDS, type SharedAssetKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { readHead } from '../prototype-v2/heads.js';
import { commitNewPageContent } from '../prototype-v2/new-page-content.js';
import type { ViewAttributes } from '../prototype-v2/prepare.js';
import { listPackageSharedRefs, listPackageViews, readPackageFile } from '../prototype-v2/package-store.js';
import { createSharedAsset, publishSharedAsset, resolveSharedAsset, type SharedAssetDep } from '../prototype-v2/shared-assets.js';

/**
 * Page prototype content in a portable bundle (format v2).
 *
 * A page's content is its v2 head: the current package's files (index.html, every other file, assets) and the
 * old entry-file name each view key was mapped to. Import re-runs that content through the atomic gate as the
 * imported page's first head (origin 'import'); it never writes legacy page HTML.
 *
 * Views carry every attribute the HTML may not spell out (a migrated package records titles and review-only
 * views in its view rows); import hands them to the gate with the HTML. Mount mode, order and scenario JSON
 * are derived from the HTML itself.
 */
export interface PortablePageContent {
  pageId: string;
  /** Package files with base64 bytes; exactly one is index.html. */
  files: Array<{ path: string; base64: string }>;
  views: PortablePageView[];
}

/** title / reviewOnly / isDefault are absent in bundles written before they were carried. */
export interface PortablePageView {
  viewKey: string;
  legacyFile: string;
  title?: string;
  reviewOnly?: boolean;
  isDefault?: boolean;
}

/** The published (latest) version of a shared asset a page head references, plus its CSS dependencies. */
export interface PortableSharedAsset {
  logicalPath: string;
  kind: SharedAssetKind;
  endpointKind: string | null;
  title: string;
  note: string;
  base64: string;
  deps: string[];
}

/**
 * Every `persim:shared/...` path an HTML document names anywhere, not only in href/src (a `<style>` `@import`,
 * a CSS url()), spelled as the renderer resolves them. Collecting one too many only exports an extra asset.
 */
function sharedPathsIn(html: string): string[] {
  return [...html.matchAll(/persim:shared\/([a-z0-9./_-]+)/gi)].map((m) => m[1]!.toLowerCase());
}

export function exportPageContents(
  db: DatabaseSync,
  projectId: string,
  pages: ReadonlyArray<Record<string, unknown>>
): { pageContents: PortablePageContent[]; sharedPaths: string[] } {
  const pageContents: PortablePageContent[] = [];
  const sharedPaths: string[] = [];
  for (const page of pages) {
    const pageId = String(page.id);
    const head = readHead(db, pageId);
    if (!head || head.project_id !== projectId) {
      throw new CommandError(`页面「${page.code} ${page.title}」缺少 v2 head，无法导出页面原型`, 409, 'PORTABLE_PAGE_HEAD_REQUIRED');
    }
    const paths = db
      .prepare('SELECT path FROM page_package_files WHERE package_id = ? ORDER BY path')
      .all(head.draft_package_id) as Array<{ path: string }>;
    const files = paths.map(({ path }) => {
      const file = readPackageFile(db, head.draft_package_id, path);
      if (!file) throw new CommandError(`页面原型包文件缺失：${path}，无法完整导出`, 409, 'ATOMIC_SOURCE_INCOMPLETE');
      return { path, base64: Buffer.from(file.bytes).toString('base64') };
    });
    const views = listPackageViews(db, head.draft_package_id).map((v) => ({
      viewKey: v.view_key,
      legacyFile: v.legacy_file,
      title: v.title,
      reviewOnly: v.review_only === 1,
      isDefault: v.is_default === 1,
    }));
    pageContents.push({ pageId, files, views });
    for (const ref of listPackageSharedRefs(db, head.draft_package_id)) sharedPaths.push(ref.logical_path);
    const index = files.find((f) => f.path === 'index.html');
    if (index) sharedPaths.push(...sharedPathsIn(Buffer.from(index.base64, 'base64').toString('utf8')));
  }
  return { pageContents, sharedPaths };
}

/**
 * The published (latest) version of every shared asset the exported page heads reference and every shared CSS it depends on, so each imported page passes the gate.
 */
export function exportSharedAssets(db: DatabaseSync, projectId: string, referenced: readonly string[]): PortableSharedAsset[] {
  const sharedPaths = [...referenced];
  const sharedAssets: PortableSharedAsset[] = [];
  const seen = new Set<string>();
  while (sharedPaths.length) {
    const path = sharedPaths.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const resolved = resolveSharedAsset(db, projectId, path);
    if (!resolved) continue;
    const note = db
      .prepare('SELECT note FROM shared_asset_versions WHERE asset_id = ? AND version = ?')
      .get(resolved.asset.id, resolved.version) as { note: string } | undefined;
    const deps = resolved.deps.map((d: SharedAssetDep) => d.logicalPath);
    sharedPaths.push(...deps);
    sharedAssets.push({
      logicalPath: resolved.asset.logical_path,
      kind: resolved.asset.kind,
      endpointKind: resolved.asset.endpoint_kind,
      title: resolved.asset.title,
      note: note?.note ?? '',
      base64: Buffer.from(resolved.bytes).toString('base64'),
      deps,
    });
  }
  return sharedAssets;
}

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function decode(value: unknown, what: string): Uint8Array {
  if (typeof value !== 'string' || !BASE64_RE.test(value)) throw new CommandError(`迁移包中的${what}内容无效`, 400);
  return new Uint8Array(Buffer.from(value, 'base64'));
}

function validPackagePath(path: unknown): path is string {
  return (
    typeof path === 'string' && path.length > 0 && path.length <= 300 && !path.startsWith('/')
    && !path.includes('..') && !/[\\?#]/.test(path)
  );
}

/**
 * Publishes the bundle's shared assets in the new project before any page is committed, dependencies first.
 * A path the project already has is left alone. Returns how many were published.
 */
export function importSharedAssets(db: DatabaseSync, projectId: string, raw: unknown, actor: string): number {
  if (raw === undefined) return 0;
  if (!Array.isArray(raw)) throw new CommandError('迁移包中的共享资源列表无效', 400);
  const pending = raw.map((item) => {
    const a = (item ?? {}) as Record<string, unknown>;
    if (typeof a.logicalPath !== 'string' || !SHARED_ASSET_KINDS.includes(a.kind as SharedAssetKind)) {
      throw new CommandError('迁移包中的共享资源无效', 400);
    }
    return {
      logicalPath: a.logicalPath.trim().toLowerCase(),
      kind: a.kind as SharedAssetKind,
      endpointKind: typeof a.endpointKind === 'string' ? a.endpointKind : null,
      title: typeof a.title === 'string' ? a.title : '',
      note: typeof a.note === 'string' ? a.note : '',
      bytes: decode(a.base64, '共享资源'),
      deps: Array.isArray(a.deps) ? a.deps.filter((d): d is string => typeof d === 'string').map((d) => d.toLowerCase()) : [],
    };
  });
  const exists = (path: string) =>
    Boolean(db.prepare("SELECT 1 FROM shared_assets WHERE project_id = ? AND logical_path = ?").get(projectId, path));
  let published = 0;
  while (pending.length) {
    const index = pending.findIndex((a) => a.deps.every((d) => exists(d) || !pending.some((p) => p.logicalPath === d)));
    // A dependency cycle cannot be published in any order; publish the rest and let the gate report the cycle.
    const [asset] = pending.splice(index < 0 ? 0 : index, 1);
    if (exists(asset!.logicalPath)) continue;
    const row = createSharedAsset(db, {
      projectId,
      logicalPath: asset!.logicalPath,
      endpointKind: asset!.endpointKind as Parameters<typeof createSharedAsset>[1]['endpointKind'],
      kind: asset!.kind,
      title: asset!.title,
      content: asset!.bytes,
    });
    publishSharedAsset(db, row.id, actor, { note: asset!.note });
    published++;
  }
  return published;
}

export function importPageContents(
  db: DatabaseSync,
  input: {
    projectId: string;
    pageMap: ReadonlyMap<string, string>;
    pageContents: unknown;
    actor: string;
  }
): number {
  const { projectId, pageMap, actor } = input;
  if (input.pageContents !== undefined && !Array.isArray(input.pageContents)) {
    throw new CommandError('迁移包中的页面原型正文列表无效', 400);
  }
  const done = new Set<string>();
  for (const item of (input.pageContents ?? []) as unknown[]) {
    const c = (item ?? {}) as Record<string, unknown>;
    const pageId = pageMap.get(String(c.pageId ?? ''));
    if (!pageId || done.has(pageId)) continue;
    if (!Array.isArray(c.files)) throw new CommandError('迁移包中的页面原型文件列表无效', 400);
    let html: string | null = null;
    const assets: Record<string, Uint8Array> = Object.create(null);
    for (const file of c.files as Array<Record<string, unknown>>) {
      if (!validPackagePath(file?.path) || file.path in assets || (file.path === 'index.html' && html !== null)) {
        throw new CommandError('迁移包中的页面原型文件路径无效或重复', 400);
      }
      const bytes = decode(file.base64, '页面原型文件');
      if (file.path === 'index.html') html = Buffer.from(bytes).toString('utf8');
      else assets[file.path] = bytes;
    }
    if (html === null) throw new CommandError('迁移包中的页面原型缺少 index.html', 400);
    const { legacyViewFiles, viewAttributes } = readPortableViews(c.views);
    commitNewPageContent(db, {
      projectId, pageId, html, assets, actor, origin: 'import', legacyViewFiles, viewAttributes,
      rejectedPrefix: '迁移包中的页面原型未通过原子原型 v2 门禁，导入已取消：',
    });
    done.add(pageId);
  }
  return done.size;
}

/** Validates a bundle page's view list; a malformed attribute refuses the import (400) before anything is written. */
function readPortableViews(raw: unknown): { legacyViewFiles: Map<string, string>; viewAttributes: Map<string, ViewAttributes> } {
  const legacyViewFiles = new Map<string, string>();
  const viewAttributes = new Map<string, ViewAttributes>();
  if (raw !== undefined && !Array.isArray(raw)) throw new CommandError('迁移包中的页面视图列表无效', 400);
  let defaults = 0;
  let carriesDefault = false;
  for (const item of (raw ?? []) as unknown[]) {
    const v = (item ?? {}) as Record<string, unknown>;
    if (typeof v.viewKey !== 'string' || !v.viewKey || viewAttributes.has(v.viewKey)) {
      throw new CommandError('迁移包中的页面视图标识缺失或重复', 400);
    }
    if (v.legacyFile !== undefined && typeof v.legacyFile !== 'string') throw new CommandError(`迁移包中视图「${v.viewKey}」的旧入口文件无效`, 400);
    // Any string is a title a save would accept; the gate input normalizes it the way a save does
    // (normalizeViewTitle: blank becomes the view key, longer than MAX_VIEW_TITLE_LENGTH is cut).
    if (v.title !== undefined && typeof v.title !== 'string') {
      throw new CommandError(`迁移包中视图「${v.viewKey}」的标题无效（需为文字）`, 400);
    }
    for (const flag of ['reviewOnly', 'isDefault'] as const) {
      if (v[flag] !== undefined && typeof v[flag] !== 'boolean') throw new CommandError(`迁移包中视图「${v.viewKey}」的 ${flag} 无效`, 400);
    }
    if (v.isDefault !== undefined) carriesDefault = true;
    if (v.isDefault === true) defaults++;
    if (typeof v.legacyFile === 'string' && v.legacyFile) legacyViewFiles.set(v.viewKey, v.legacyFile);
    viewAttributes.set(v.viewKey, {
      ...(typeof v.title === 'string' ? { title: v.title } : {}),
      ...(typeof v.reviewOnly === 'boolean' ? { reviewOnly: v.reviewOnly } : {}),
      ...(typeof v.isDefault === 'boolean' ? { isDefault: v.isDefault } : {}),
    });
  }
  if (carriesDefault && defaults !== 1) throw new CommandError('迁移包中的页面视图必须恰好有一个默认视图', 400);
  return { legacyViewFiles, viewAttributes };
}

/** Number of exported page heads that had history (a previous package) the bundle does not carry. */
export function countDroppedPageHistory(db: DatabaseSync, pageIds: ReadonlySet<string>): number {
  let n = 0;
  for (const pageId of pageIds) if (readHead(db, pageId)?.previous_package_id) n++;
  return n;
}
