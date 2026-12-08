import type { DatabaseSync } from 'node:sqlite';
import { SHARED_ASSET_KINDS, type SharedAssetKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { readHead } from '../prototype-v2/heads.js';
import { commitNewPageContent } from '../prototype-v2/new-page-content.js';
import { listPackageSharedRefs, listPackageViews, readPackageFile } from '../prototype-v2/package-store.js';
import { createSharedAsset, publishSharedAsset, resolveSharedAsset, type SharedAssetDep } from '../prototype-v2/shared-assets.js';

/**
 * Page prototype content in a portable bundle (format v2).
 *
 * A page's content is its v2 head: the current package's files (index.html, every other file, assets) and the
 * old entry-file name each view key was mapped to. Import re-runs that content through the atomic gate as the
 * imported page's first head (origin 'import'); it never writes legacy page HTML.
 *
 * History is not carried: neither a head's previous package nor a legacy draft's `previous` slot is exported
 * or imported, so every imported page starts at revision 1 with no "restore previous". Legacy `working_drafts`
 * page HTML is exported only for a page that has no head (an unmigrated legacy page, whose current draft is
 * still its content); on a page with a head it is stale pre-migration data and stays behind.
 */
export interface PortablePageContent {
  pageId: string;
  /** Package files with base64 bytes; exactly one is index.html. */
  files: Array<{ path: string; base64: string }>;
  views: Array<{ viewKey: string; legacyFile: string }>;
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

export function exportPageContents(
  db: DatabaseSync,
  projectId: string,
  pageIds: ReadonlySet<string>
): { pageContents: PortablePageContent[]; sharedAssets: PortableSharedAsset[]; headPageIds: Set<string> } {
  const pageContents: PortablePageContent[] = [];
  const headPageIds = new Set<string>();
  const sharedPaths: string[] = [];
  for (const pageId of pageIds) {
    const head = readHead(db, pageId);
    if (!head || head.project_id !== projectId) continue;
    headPageIds.add(pageId);
    const paths = db
      .prepare('SELECT path FROM page_package_files WHERE package_id = ? ORDER BY path')
      .all(head.draft_package_id) as Array<{ path: string }>;
    const files = paths.map(({ path }) => {
      const file = readPackageFile(db, head.draft_package_id, path);
      if (!file) throw new CommandError(`页面原型包文件缺失：${path}，无法完整导出`, 409, 'ATOMIC_SOURCE_INCOMPLETE');
      return { path, base64: Buffer.from(file.bytes).toString('base64') };
    });
    const views = listPackageViews(db, head.draft_package_id).map((v) => ({ viewKey: v.view_key, legacyFile: v.legacy_file }));
    pageContents.push({ pageId, files, views });
    for (const ref of listPackageSharedRefs(db, head.draft_package_id)) sharedPaths.push(ref.logical_path);
  }

  // A referenced shared asset and every shared CSS it depends on, so the imported pages pass the gate.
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
  return { pageContents, sharedAssets, headPageIds };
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

/**
 * Gives each imported page its content as a first v2 head: the bundle's page head when it has one, otherwise
 * (older bundles, unmigrated legacy pages) its legacy `current` draft converted through the gate. The `previous`
 * slot is history and is dropped. A gate refusal fails the whole import with 422.
 * Returns how many pages received content.
 */
export function importPageContents(
  db: DatabaseSync,
  input: {
    projectId: string;
    pageMap: ReadonlyMap<string, string>;
    pageContents: unknown;
    legacyPageDrafts: Array<Record<string, unknown>>;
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
    const legacyViewFiles = new Map<string, string>();
    for (const v of Array.isArray(c.views) ? (c.views as Array<Record<string, unknown>>) : []) {
      if (typeof v?.viewKey === 'string' && typeof v.legacyFile === 'string' && v.legacyFile) legacyViewFiles.set(v.viewKey, v.legacyFile);
    }
    commitNewPageContent(db, {
      projectId, pageId, html, assets, actor, origin: 'import', legacyViewFiles,
      rejectedPrefix: '迁移包中的页面原型未通过原子原型 v2 门禁，导入已取消：',
    });
    done.add(pageId);
  }
  for (const d of input.legacyPageDrafts) {
    const pageId = pageMap.get(String(d.entity_id ?? ''));
    const content = String(d.content ?? '');
    if (!pageId || done.has(pageId) || String(d.slot ?? 'current') !== 'current' || !content.trim()) continue;
    commitNewPageContent(db, {
      projectId, pageId, html: content, actor, origin: 'import',
      rejectedPrefix: '迁移包中的旧版页面原型转换为原子原型 v2 时未通过门禁，导入已取消：',
    });
    done.add(pageId);
  }
  return done.size;
}

/** Number of exported page heads that had history (a previous package) the bundle does not carry. */
export function countDroppedPageHistory(db: DatabaseSync, pageIds: ReadonlySet<string>): number {
  let n = 0;
  for (const pageId of pageIds) if (readHead(db, pageId)?.previous_package_id) n++;
  return n;
}
