import type { DatabaseSync } from 'node:sqlite';
import type { Snapshot } from '../review-access/snapshot-store.js';
import { readHead } from './heads.js';
import { localAssetReferences } from './gate.js';
import { listPackageViews, readPackage, readPackageFile } from './package-store.js';

export type SharedAssetPins = Record<string, { version: number; hash?: string }>;

/** Which sealed package a reader sees for a page, or why there is none. The only answer render, assets and releases use. */
export type PagePackageSource =
  | { ok: true; packageId: string; mode: 'snapshot' | 'milestone' | 'draft'; pins?: SharedAssetPins }
  | { ok: false; status: 404 | 410; error: string };

/** A release from before pages were frozen as packages: kept as a read-only record, never rendered. */
export const ARCHIVED_RELEASE_ERROR = '该评审版本是旧格式存档，原型画面不再提供，请查看当前评审版本';
/** A page whose latest finalized version predates packages. */
const UNPACKAGED_VERSION_ERROR = '该页面的已定稿版本是旧格式，请重新定稿';

export interface LatestPageMilestone {
  id: string;
  version: number;
  package_id: string | null;
  content_hash: string;
  confirmed_at: string;
}

export function latestPageMilestone(db: DatabaseSync, projectId: string, pageId: string): LatestPageMilestone | undefined {
  return db
    .prepare(
      `SELECT id, version, package_id, content_hash, confirmed_at FROM milestones
       WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ?
       ORDER BY version DESC LIMIT 1`
    )
    .get(projectId, pageId) as LatestPageMilestone | undefined;
}

/** A sealed atomic package that belongs to this page of this project. */
export function isPagePackage(db: DatabaseSync, packageId: string, projectId: string, pageId: string): boolean {
  const pkg = readPackage(db, packageId);
  return Boolean(pkg && pkg.format_version === 2 && pkg.sealed_at && pkg.page_id === pageId && pkg.project_id === projectId);
}

/**
 * A release page shows exactly the package its finalized version froze: the milestone of that page and
 * version must record this package. Anything else (no package, a draft, another version's) is an archive.
 */
export function isReleasedPagePackage(
  db: DatabaseSync,
  projectId: string,
  item: { id: string; packageId?: string | null; confirmedVersion: number }
): boolean {
  if (!item.packageId || !isPagePackage(db, item.packageId, projectId, item.id)) return false;
  return Boolean(db.prepare(
    "SELECT 1 FROM milestones WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND version = ? AND package_id = ?"
  ).get(projectId, item.id, item.confirmedVersion, item.packageId));
}

/**
 * The package a reader sees: the snapshot's frozen package, the latest finalized package, or (for
 * readers allowed to see drafts) the head. Nothing else is ever inferred or rendered.
 */
export function resolvePagePackage(
  db: DatabaseSync,
  input: { projectId: string; pageId: string; snapshot?: Snapshot; draftsAllowed: boolean }
): PagePackageSource {
  const { projectId, pageId, snapshot } = input;
  if (snapshot) {
    const item = snapshot.manifest.pages.find(p => p.id === pageId);
    if (!item) return { ok: false, status: 404, error: '页面不在当前评审版本中' };
    if (!item.packageId || !isReleasedPagePackage(db, projectId, item)) {
      return { ok: false, status: 410, error: ARCHIVED_RELEASE_ERROR };
    }
    return { ok: true, packageId: item.packageId, mode: 'snapshot', pins: snapshot.manifest.sharedAssetPins };
  }
  if (input.draftsAllowed) {
    const head = readHead(db, pageId);
    if (!head || head.project_id !== projectId) return { ok: false, status: 404, error: '页面还没有原型' };
    return { ok: true, packageId: head.draft_package_id, mode: 'draft' };
  }
  const latest = latestPageMilestone(db, projectId, pageId);
  if (!latest) return { ok: false, status: 404, error: '页面尚未定稿' };
  if (!latest.package_id || !isPagePackage(db, latest.package_id, projectId, pageId)) {
    return { ok: false, status: 410, error: UNPACKAGED_VERSION_ERROR };
  }
  return { ok: true, packageId: latest.package_id, mode: 'milestone' };
}

/**
 * A page's screens are its package's views, in order. `file` and `code` both carry the view key: the
 * stage and `?entry=` address a screen by it.
 */
export type PageScreen = { code: string; title: string; file: string };

export function packageScreens(db: DatabaseSync, packageId: string): PageScreen[] {
  // The default view first (what the page opens on), then the package's own order.
  return listPackageViews(db, packageId)
    .sort((a, b) => b.is_default - a.is_default || a.sort_order - b.sort_order)
    .map(v => ({ code: v.view_key, title: v.title, file: v.view_key }));
}

/** The screens of a page's head (what workbench readers see live), or none for a page without a prototype. */
export function headScreens(db: DatabaseSync, pageId: string): PageScreen[] {
  const head = readHead(db, pageId);
  return head ? packageScreens(db, head.draft_package_id) : [];
}

/** The screens of a page's latest finalized package (what finalized-only readers see live). */
export function finalizedScreens(db: DatabaseSync, projectId: string, pageId: string): PageScreen[] {
  const latest = latestPageMilestone(db, projectId, pageId);
  return latest?.package_id && isPagePackage(db, latest.package_id, projectId, pageId) ? packageScreens(db, latest.package_id) : [];
}

/** SQL expression for a page head's index.html as text (NULL for a page without a head); `pageIdSql` names the page id. */
/**
 * The package-local files a package's index.html references (the gate's P2_ASSET_CLOSURE walk,
 * localAssetReferences, query and fragment cut off) that the package does not hold. The save-stage gate
 * does not check them, so a head may carry such a dangling link; it is never finalized or published.
 */
export function missingLocalReferences(db: DatabaseSync, packageId: string): string[] {
  const index = readPackageFile(db, packageId, 'index.html');
  if (!index) return [];
  const held = new Set(
    (db.prepare('SELECT path FROM page_package_files WHERE package_id = ?').all(packageId) as Array<{ path: string }>).map(f => f.path)
  );
  const decoded = (path: string) => {
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  };
  const refs = localAssetReferences(Buffer.from(index.bytes).toString('utf8')).map(ref => ref.split(/[?#]/)[0]!);
  return [...new Set(refs)].filter(path => !held.has(path) && !held.has(decoded(path)));
}
