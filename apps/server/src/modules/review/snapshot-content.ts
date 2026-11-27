import { isReviewAssetPath } from '../../utils/assets-root.js';
import { reviewFlowRows, reviewLinkRows, reviewNotificationRows } from '../page-graph/review-relations.js';
import { scanPageMarkupEdges } from '../page-graph/link-scan.js';
import type { PageDbRow } from '../page-graph/page-graph-types.js';
import { pageResourceValidator } from '../drafts/page-resources.js';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readRootFile } from '../../utils/safe-file.js';
import type { ReleaseMilestone } from './confirmed-release.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { listProjectVersionsWithBindings } from '../versions/routes.js';
import { endpointRenderCss, endpointRuntimeJs } from '../ui-library/render.js';

export type Row = Record<string, unknown>;
export type SnapshotItem = {
  id: string;
  projectId?: string;
  project_id?: string;
  code: string;
  title: string;
  contentHash: string;
  entryFile?: string;
  entry_file?: string;
  bundleHash?: string;
  requirementId?: string;
  requirement_id?: string;
  endpointId?: string | null;
  endpoint_id?: string | null;
  status?: string;
  priority?: string;
  docMode?: 'prd' | 'quick_spec' | string;
  doc_mode?: string;
  summary?: string;
  prdScore?: number | null;
  prd_score?: number | null;
  baseCode?: string;
  base_code?: string;
  versionNum?: number;
  version_num?: number;
  legacyCode?: string;
  legacy_code?: string;
  changeRole?: string;
  change_role?: string;
  changeNote?: string;
  change_note?: string;
  specMd?: string;
  spec_md?: string;
  isReusable?: boolean | number;
  is_reusable?: boolean | number;
  menuPath?: string;
  menu_path?: string;
  canonicalKey?: string;
  canonical_key?: string;
  sourcePageId?: string | null;
  source_page_id?: string | null;
  entries?: Array<{ code: string; title: string; file: string }>;
  sortOrder?: number;
  sort_order?: number;
  confirmedVersion: number;
  confirmed_version?: number;
  confirmedAt?: string | null;
  confirmed_at?: string | null;
  reviewStatus: string;
  review_status?: string;
  updatedAt: string;
  updated_at?: string;
};
export function liveRequirementPageRefs(db: DatabaseSync, projectId: string) {
  return db
    .prepare(
      `SELECT id, project_id, requirement_id, page_id, role, note, sort_order, created_at
       FROM requirement_page_refs ref
       WHERE project_id = ?
         AND EXISTS (SELECT 1 FROM requirements r WHERE r.id=ref.requirement_id AND r.project_id=ref.project_id AND r.deleted_at IS NULL)
         AND EXISTS (SELECT 1 FROM pages p WHERE p.id=ref.page_id AND p.project_id=ref.project_id AND p.deleted_at IS NULL)
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(projectId) as Array<{
    id: string;
    project_id: string;
    requirement_id: string;
    page_id: string;
    role: string;
    note: string;
    sort_order: number;
    created_at: string;
  }>;
}

export type FrozenCatalog = {
  requirementPageRefs?: ReturnType<typeof liveRequirementPageRefs>;
  flowRules?: ReturnType<typeof reviewFlowRows>;
  pageNotifications?: Row[];
  pageLinks?: ReturnType<typeof reviewLinkRows>;
  fallbackLinks?: ReturnType<typeof scanPageMarkupEdges>;
  pages: Row[];
  requirements: Row[];
  endpoints: Row[];
  versions: ReturnType<typeof listProjectVersionsWithBindings>;
  themes: Record<string, string>;
  /** v2.15: project name frozen for identity slots (endpoint name / logo come from `endpoints`). */
  projectName?: string;
  /** v2.15: library runtime per endpoint, frozen with the release. */
  runtimes?: Record<string, string>;
};
export interface Manifest {
  capturedAt: string;
  confirmedOnly?: boolean;
  sharedAssetHash?: string;
  /** Project-level files read from disk at publish time (listed once, not per page). */
  sharedPaths?: string[];
  pages: SnapshotItem[];
  requirements: SnapshotItem[];
  catalog?: FrozenCatalog;
}
export interface Snapshot {
  id: string;
  manifest: Manifest;
  versionLabel: string;
  activatedAt: string;
  note: string;
}

// Each project's active release can serve hundreds of subrequests. Its catalog is immutable.
const cachedManifest = new WeakMap<DatabaseSync, Map<string, { id: string; revision: number; manifest: Manifest }>>();
export function activeReviewSnapshot(db: DatabaseSync, projectId: string): Snapshot | undefined {
  const row = db
    .prepare(
      "SELECT id,version_label,activated_at,note,manifest_rev FROM review_snapshots WHERE project_id=? AND status='active'"
    )
    .get(projectId);
  if (!row) {
    cachedManifest.get(db)?.delete(projectId);
    return undefined;
  }
  const id = String(row.id);
  let byProject = cachedManifest.get(db);
  if (!byProject) {
    byProject = new Map();
    cachedManifest.set(db, byProject);
  }
  let cached = byProject.get(projectId);
  if (cached?.id !== id || cached.revision !== Number(row.manifest_rev)) {
    const data = db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(id);
    cached = { id, revision: Number(row.manifest_rev), manifest: JSON.parse(String(data?.manifest_json)) as Manifest };
  }
  byProject.delete(projectId);
  byProject.set(projectId, cached);
  if (byProject.size > 16) byProject.delete(byProject.keys().next().value!);
  return {
    id, manifest: cached.manifest,
    versionLabel: String(row.version_label),
    activatedAt: String(row.activated_at),
    note: String(row.note ?? '')
  };
}

function mapManifestItemToRow(item: SnapshotItem, kind: 'pages' | 'requirements'): Row {
  if (kind === 'requirements') {
    const rawPrdScore = item.prdScore !== undefined ? item.prdScore : item.prd_score;
    return {
      id: item.id,
      project_id: item.projectId ?? item.project_id,
      endpoint_id: item.endpointId !== undefined ? item.endpointId : (item.endpoint_id ?? null),
      code: item.code,
      title: item.title,
      status: item.status ?? 'confirmed',
      priority: item.priority ?? 'p1',
      doc_mode:
        item.docMode === 'quick_spec' || item.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
      summary: item.summary ?? '',
      prd_score: rawPrdScore === null || rawPrdScore === undefined ? null : Number(rawPrdScore),
      confirmed_version: Number(item.confirmedVersion ?? item.confirmed_version ?? 0),
      confirmed_at: item.confirmedAt !== undefined ? item.confirmedAt : (item.confirmed_at ?? null),
      review_status: item.reviewStatus ?? item.review_status ?? 'ready',
      updated_at: item.updatedAt ?? item.updated_at ?? ''
    };
  }

  const rawReusable = item.isReusable !== undefined ? item.isReusable : item.is_reusable;
  return {
    id: item.id,
    project_id: item.projectId ?? item.project_id,
    requirement_id: item.requirementId ?? item.requirement_id ?? '',
    endpoint_id: item.endpointId !== undefined ? item.endpointId : (item.endpoint_id ?? null),
    code: item.code,
    base_code: item.baseCode ?? item.base_code ?? '',
    version_num: Number(item.versionNum ?? item.version_num ?? 1),
    legacy_code: item.legacyCode ?? item.legacy_code ?? '',
    change_role: item.changeRole ?? item.change_role ?? 'new',
    change_note: item.changeNote ?? item.change_note ?? '',
    spec_md: item.specMd ?? item.spec_md ?? '',
    is_reusable: rawReusable ? 1 : 0,
    title: item.title,
    entry_file: item.entryFile ?? item.entry_file ?? 'index.html',
    menu_path: item.menuPath ?? item.menu_path ?? '',
    canonical_key: item.canonicalKey ?? item.canonical_key ?? '',
    source_page_id:
      item.sourcePageId !== undefined ? item.sourcePageId : (item.source_page_id ?? null),
    entries: Array.isArray(item.entries) ? item.entries : [],
    sort_order: Number(item.sortOrder ?? item.sort_order ?? 0),
    confirmed_version: Number(item.confirmedVersion ?? item.confirmed_version ?? 0),
    confirmed_at: item.confirmedAt !== undefined ? item.confirmedAt : (item.confirmed_at ?? null),
    review_status: item.reviewStatus ?? item.review_status ?? 'ready',
    updated_at: item.updatedAt ?? item.updated_at ?? ''
  };
}

/**
 * Frozen rows of one kind. `onlyRequirementId` (pages only) keeps just that requirement's pages
 * and skips mapping/merging every other page (v2.17: single-requirement spec pack export).
 */
export function snapshotRows(
  snapshot: Pick<Snapshot, 'manifest'>,
  kind: 'pages' | 'requirements',
  onlyRequirementId?: string
): Row[] {
  const allItems = Array.isArray(snapshot.manifest[kind]) ? snapshot.manifest[kind] : [];
  const itemRequirementId = (item: SnapshotItem) => String(item.requirementId ?? item.requirement_id ?? '');
  const manifestItems = onlyRequirementId === undefined
    ? allItems
    : allItems.filter(item => itemRequirementId(item) === onlyRequirementId);
  const allCatalogRows = snapshot.manifest.catalog?.[kind];
  if (!allCatalogRows) {
    return manifestItems.map(item => mapManifestItemToRow(item, kind));
  }
  const itemById = new Map(manifestItems.map(item => [String(item.id), item]));
  const catalogRows = onlyRequirementId === undefined
    ? allCatalogRows
    : allCatalogRows.filter(row => row.requirement_id == null
        ? itemById.has(String(row.id))
        : String(row.requirement_id) === onlyRequirementId);
  return catalogRows.map(row => {
    const fallbackItem = itemById.get(String(row.id));
    if (!fallbackItem) return row;
    const mappedFallback = mapManifestItemToRow(fallbackItem, kind);
    const merged: Row = { ...mappedFallback, ...row };
    if (kind === 'pages' && !Array.isArray(merged.entries)) {
      merged.entries = Array.isArray(fallbackItem.entries) ? fallbackItem.entries : [];
    }
    return merged;
  });
}

export function snapshotFile(db: DatabaseSync, id: string, path: string): Buffer | undefined {
  if (path.startsWith('assets/') && !isReviewAssetPath(path.slice('assets/'.length))) return undefined;
  const row = db
    .prepare(
      `SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash
    WHERE f.snapshot_id=? AND f.path=?`
    )
    .get(id, path);
  return row ? Buffer.from(row.bytes as Uint8Array) : undefined;
}

/** The confirmed PRD text frozen with the snapshot (snapshots from v2.18.2 on); null if not frozen. */
export function snapshotConfirmedPrd(db: DatabaseSync, snap: Snapshot, requirementId: string): string | null {
  if (!snap.manifest.catalog) return null;
  return snapshotFile(db, snap.id, `documents/requirements-confirmed/${requirementId}`)?.toString() ?? null;
}

export function snapshotDocument(
  db: DatabaseSync,
  projectId: string,
  snap: Snapshot,
  kind: 'pages' | 'requirements',
  id: string
): string {
  if (snap.manifest.catalog) return snapshotFile(db, snap.id, `documents/${kind}/${id}`)?.toString() ?? '';
  // Legacy manifests retained hashes, not bundles. Only return verifiable original text.
  const item = snap.manifest[kind].find((entry) => entry.id === id);
  if (!item?.contentHash) return '';
  const type = kind === 'pages' ? 'page_html' : 'requirement_prd';
  const args = [projectId, type, id, item.contentHash];
  const row = db
    .prepare(
      `SELECT content FROM milestones WHERE project_id=? AND entity_type=? AND entity_id=? AND content_hash=?
    UNION ALL SELECT content FROM working_drafts WHERE project_id=? AND entity_type=? AND entity_id=? AND content_hash=? LIMIT 1`
    )
    .get(...args, ...args);
  if (!row)
    throw Object.assign(new Error('旧快照的原始内容已不可验证，请重新发布完整快照'), { statusCode: 409 });
  return String(row.content);
}

function captureConflict() {
  return Object.assign(new Error('冻结期间资源已变更，请重新生成快照'), { statusCode: 409 });
}

export class RetiredPageDependency extends Error {
  readonly statusCode = 409;
  constructor(path: string) {
    super('冻结失败：资源所属页面已删除或不在发布范围，请先将依赖迁入存活页面或项目共享目录：' + path);
  }
}

export function reviewEndpointStyles(db: DatabaseSync, projectId: string, endpoints: Row[]) {
  const themes: Record<string, string> = {};
  for (const ep of endpoints)
    themes[String(ep.id)] = endpointRenderCss(db, projectId, String(ep.id)) ?? '';
  const runtimes: Record<string, string> = {};
  for (const ep of endpoints) {
    const js = endpointRuntimeJs(db, String(ep.id));
    if (js) runtimes[String(ep.id)] = js;
  }
  return { themes, runtimes };
}

export function prepareReviewContent(
  app: Pick<FastifyInstance, 'db'>,
  project: { id: string; slug: string },
  manifest: Manifest,
  milestones: Map<string, ReleaseMilestone>,
  assetsRootDir: string,
  inserted?: Set<string>,
  collectNewBlobs?: Map<string, Buffer>
) {
  const db = app.db;
  const hasBlob = db.prepare('SELECT 1 FROM review_content_blobs WHERE hash=?');
  const addBlob = collectNewBlobs
    ? null
    : db.prepare('INSERT OR IGNORE INTO review_content_blobs(hash,bytes) VALUES(?,?)');
  const readBlob = db.prepare(inserted || collectNewBlobs
    ? 'SELECT bytes FROM review_content_blobs WHERE hash=?'
    : 'SELECT bytes FROM milestone_asset_blobs WHERE hash=?');
  const capturedFiles = new Map<string, string>();
  const localBytes = new Map<string, Buffer>();
  function capture(path: string, bytes: Buffer, hash = createHash('sha256').update(bytes).digest('hex')) {
    const prior = capturedFiles.get(path);
    localBytes.set(hash, bytes);
    if (prior && prior !== hash) throw Object.assign(new Error('同一资源路径存在不同定稿内容，请统一依赖后重新定稿：' + path), {statusCode:409});
    if (collectNewBlobs) {
      if (!collectNewBlobs.has(hash) && !hasBlob.get(hash)) {
        collectNewBlobs.set(hash, bytes);
      }
    } else if (inserted && addBlob && !hasBlob.get(hash) && addBlob.run(hash, bytes).changes) {
      inserted.add(hash);
    }
    capturedFiles.set(path, hash);
    return hash;
  }
  function readCaptured(path: string) {
    const hash = capturedFiles.get(path);
    if (!hash) return undefined;
    const local = localBytes.get(hash);
    if (local) return local;
    const row = readBlob.get(hash);
    if (!row) throw captureConflict(); // A concurrent purge collected this as-yet unreferenced blob.
    return Buffer.from(row.bytes as Uint8Array);
  }

  const activePageIds = new Set(manifest.pages.map(p => p.id));
  function readDependency(path: string, packageFiles: ReadonlySet<string>) {
    const owner = /^pages\/([^/]+)\//.exec(path)?.[1];
    if (owner && !activePageIds.has(owner)) {
      throw new RetiredPageDependency(path);
    }
    // Project-level files come from the publish-time copy; a page's own files from its confirmed package.
    return !owner || packageFiles.has(path) ? readCaptured('assets/' + path) : undefined;
  }
  const reqIds = new Set(manifest.requirements.map(r => r.id));
  const requirements: Row[] = db
    .prepare('SELECT * FROM requirements WHERE project_id=? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC')
    .all(project.id).filter(row => reqIds.has(String(row.id)));
  const pages: Row[] = db
    .prepare('SELECT * FROM pages WHERE project_id=? AND deleted_at IS NULL ORDER BY sort_order,created_at')
    .all(project.id).filter(row => activePageIds.has(String(row.id)));
  const endpoints = db
    .prepare('SELECT * FROM endpoints WHERE project_id=? ORDER BY created_at')
    .all(project.id);
  const { themes, runtimes } = reviewEndpointStyles(db, project.id, endpoints);
  const emptyPageCodes: string[] = [];
  const pageFiles = db.prepare(`SELECT f.path,f.hash,b.bytes FROM milestone_asset_files f
    JOIN milestone_asset_blobs b ON b.hash=f.hash WHERE f.milestone_id=? ORDER BY f.path`);
  const packagePaths = new Map<string, string[]>();
  const pageItems = new Map(manifest.pages.map(page => [page.id, page]));
  for (const page of manifest.pages) {
    const ms = milestones.get(page.id)!;
    if (!ms.entry_file) throw Object.assign(new Error('无法还原旧版定稿页面包，请核对并重新定稿：' + page.code), {statusCode:409});
    page.entryFile = ms.entry_file;
    page.bundleHash = ms.package_hash ?? ms.content_hash;
    const main = 'pages/' + page.id + '/' + ms.entry_file;
    const paths = [main];
    packagePaths.set(page.id, paths);
    for (const file of pageFiles.iterate(ms.id)) {
      const path = String(file.path);
      const owner = /^pages\/([^/]+)\//.exec(path)?.[1];
      if (owner && !activePageIds.has(owner)) throw new RetiredPageDependency(path);
      // The milestone text is the canonical main document, including for DB-only drafts.
      if (path === main) continue;
      // Project-level files (shared scripts, data) are read from disk at publish time below.
      if (!owner) continue;
      paths.push(path);
      capture('assets/' + path, Buffer.from(file.bytes as Uint8Array), String(file.hash));
    }
  }
  const sharedFiles = captureSharedProjectFiles(assetsRootDir, project.slug, capture);
  const existsOnDisk = (path: string) => {
    try { return readRootFile(join(assetsRootDir, project.slug), path) !== undefined; } catch { return true; }
  };
  /** Re-read the shared files right before commit: a release must not mix two batches on disk. */
  const verifySharedFiles = () => {
    if (JSON.stringify(captureSharedProjectFiles(assetsRootDir, project.slug, () => {})) !== JSON.stringify(sharedFiles)) {
      throw Object.assign(new Error('发布期间项目共享文件发生变化，请重新发布'), { statusCode: 409 });
    }
  };
  const shared = [...capturedFiles].filter(([path]) => !path.startsWith('assets/pages/')).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
  manifest.sharedAssetHash = createHash('sha256').update(JSON.stringify(shared)).digest('hex');
  const readContent = db.prepare('SELECT content FROM milestones WHERE id=?');
  for (const kind of ['requirements', 'pages'] as const) {
    for (const row of kind === 'pages' ? pages : requirements) {
      const id = String(row.id);
      const ms = milestones.get(id)!;
      const bytes = Buffer.from(String(readContent.get(ms.id)!.content));
      row.confirmed_version = ms.version;
      row.confirmed_at = ms.confirmed_at;
      row.releaseMilestone = {id:ms.id, version:ms.version, label:ms.label, note:ms.note,
        confirmed_by:ms.confirmed_by, confirmed_at:ms.confirmed_at, content_hash:ms.content_hash};
      capture(`documents/${kind}/${id}`, bytes);
      if (kind === 'requirements') {
        capture('documents/requirements-confirmed/' + id, bytes);
        continue;
      }
      const entry = ms.entry_file!;
      row.entry_file = entry;
      row.packagePaths = packagePaths.get(id);
      capture(`assets/pages/${id}/${entry}`, bytes);
      if (!bytes.toString().trim()) emptyPageCodes.push(String(row.code));
    }
  }
  for (const row of pages) {
    const id = String(row.id);
    const page = pageItems.get(id)!;
    const list = readCaptured(`assets/pages/${id}/entries.json`);
    const entries = list ? JSON.parse(list.toString()) : [];
    if (!Array.isArray(entries)) throw new Error('无效的分屏清单：' + row.code);
    page.entries = row.entries = entries;
    const allowedFiles = new Set(packagePaths.get(id));
    // A reference missing from the release is an error only when the file exists on disk (it was left
    // out of the confirmed package). A file that does not exist anywhere was already broken at the
    // source and is published as it is, instead of blocking the whole project's release.
    const validate = pageResourceValidator(project.slug, id, path => {
      const bytes = readDependency(path, allowedFiles);
      if (bytes || !existsOnDisk(path)) return bytes;
      throw Object.assign(new Error('页面引用的文件不在定稿包里，请重新定稿：' + row.code + ' → ' + path), { statusCode: 409 });
    }, { strictProjectReferences:true, allowMissingAssets:true });
    validate(page.entryFile!, String(readContent.get(milestones.get(id)!.id)!.content));
    for (const entry of entries) {
      if (!entry || typeof entry.file !== 'string' || entry.file.includes('..')) throw new Error('无效分屏路径：' + row.code);
      if (entry.file === page.entryFile) continue;
      const sub = readCaptured(`assets/pages/${id}/${entry.file}`);
      if (!sub?.toString().trim()) throw new Error('分屏文件缺失或为空：' + row.code + ' ' + entry.file);
      validate(entry.file, sub.toString());
    }
  }
  const pageLinks = reviewLinkRows(db, project.id).filter(link => link.origin !== 'auto_scan' &&
    activePageIds.has(link.source_page_id) && (!link.target_page_id || activePageIds.has(link.target_page_id)));
  const graphPages = pages as unknown as PageDbRow[];
  const catalog: FrozenCatalog = {
    requirementPageRefs: liveRequirementPageRefs(db, project.id).filter(ref => reqIds.has(ref.requirement_id) && activePageIds.has(ref.page_id)),
    flowRules: reviewFlowRows(db, project.id).filter(rule =>
      (!rule.requirement_id || reqIds.has(rule.requirement_id)) &&
      [rule.page_id, rule.source_page_id, rule.target_page_id].every(id => !id || activePageIds.has(id))),
    pageNotifications: reviewNotificationRows(db, project.id).filter(note => activePageIds.has(String(note.page_id))),
    pageLinks,
    fallbackLinks: graphPages.flatMap(page => scanPageMarkupEdges(project.id, page,
      String(readContent.get(milestones.get(page.id)!.id)!.content), graphPages, 'auto_' + page.id + '_', page.updated_at)),
    requirements,
    pages,
    endpoints,
    themes,
    runtimes,
    projectName: String((db.prepare('SELECT name FROM projects WHERE id = ?').get(project.id) as { name?: string } | undefined)?.name ?? ''),
    // A version keeps requirements whose PRD or at least one prototype is in the release.
    versions: listProjectVersionsWithBindings(app as FastifyInstance, project.id).map(v => ({ ...v, requirementIds: v.requirementIds.filter(id =>
      reqIds.has(id) || pages.some(page => String(page.requirement_id) === id)) }))
  };
  return { catalog, files: capturedFiles, emptyPageCodes, sharedPaths: sharedFiles.map(([path]) => path), verifySharedFiles };
}

/**
 * Project-level files (shared scripts, styles, data) are taken from disk when a release is published:
 * which of them a page loads at runtime cannot be known reliably at confirmation time. Each page's own
 * folder comes from its confirmed package instead, so other pages' folders, hidden files and reserved
 * upload folders are skipped here.
 */
export function captureSharedProjectFiles(assetsRootDir: string, slug: string, capture: (path: string, bytes: Buffer) => void) {
  if (!/^[\w-]+$/.test(slug)) return [];
  const root = join(assetsRootDir, slug);
  for (const dir of [assetsRootDir, root]) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw Object.assign(new Error('项目资源目录不能重定向'), { statusCode: 409 });
    }
  }
  const found: Array<[string, string]> = [];
  const walk = (dir: string) => {
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const path = dir + entry.name;
      if (entry.name.startsWith('.') || (!dir && entry.name.toLowerCase() === 'pages') || !isReviewAssetPath(path)) continue;
      if (entry.isDirectory()) walk(path + '/');
      else if (entry.isFile()) {
        const bytes = readRootFile(root, path);
        if (bytes) { capture('assets/' + path, bytes); found.push([path, createHash('sha256').update(bytes).digest('hex')]); }
      }
    }
  };
  walk('');
  return found;
}

// A release-specific base also pins relative CSS imports, scripts and images.
// Leave fragment-only and application navigation links under the existing review bridge.
export function pinAssetUrls(text: string, slug: string, id: string, htmlBase = false): string {
  const prefix = '/project-assets/' + slug + '/';
  const pinned = text.replaceAll(prefix, prefix + '__review/' + id + '/');
  if (!htmlBase) return pinned;
  const base = '<base href="./__review/' + encodeURIComponent(id) + '/">';
  return /<head[^>]*>/i.test(pinned) ? pinned.replace(/<head[^>]*>/i, (tag) => tag + base) : base + pinned;
}
