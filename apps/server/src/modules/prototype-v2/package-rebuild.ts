import type { DatabaseSync } from 'node:sqlite';
import type { EndpointKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { listPackageViews, readPackageFile, type NewPackageViewInput } from './package-store.js';
import { prepareAtomicPage, type PreparedAtomicPage, type ViewAttributes } from './prepare.js';

/**
 * View metadata a package records that its HTML may not spell out: the old *.html entry name a view was mapped
 * to, and each view's title / review-only / default. A package rebuilt from another one (a copy edit, a revised
 * copy, an imported head) carries both over by view key.
 */
interface PackageViewCarryover {
  legacyViewFiles: Map<string, string>;
  viewAttributes: Map<string, ViewAttributes>;
}

function readPackageViewCarryover(db: DatabaseSync, packageId: string): PackageViewCarryover {
  const legacyViewFiles = new Map<string, string>();
  const viewAttributes = new Map<string, ViewAttributes>();
  for (const v of listPackageViews(db, packageId)) {
    if (v.legacy_file) legacyViewFiles.set(v.view_key, v.legacy_file);
    viewAttributes.set(v.view_key, { title: v.title, reviewOnly: v.review_only === 1, isDefault: v.is_default === 1 });
  }
  return { legacyViewFiles, viewAttributes };
}

/** Sets each view's old entry-file name from the carried-over map (package metadata, not HTML). */
export function withLegacyViewFiles(views: NewPackageViewInput[], legacyViewFiles: ReadonlyMap<string, string> | undefined) {
  if (!legacyViewFiles?.size) return views;
  return views.map((v) => (legacyViewFiles.has(v.viewKey) ? { ...v, legacyFile: legacyViewFiles.get(v.viewKey) } : v));
}

/** Every file of a package other than index.html; a file the package lists but cannot read refuses (409). */
function readPackageAssets(db: DatabaseSync, packageId: string): Record<string, Uint8Array> {
  const assets: Record<string, Uint8Array> = Object.create(null);
  const paths = db
    .prepare("SELECT path FROM page_package_files WHERE package_id = ? AND path <> 'index.html' ORDER BY path")
    .all(packageId) as Array<{ path: string }>;
  for (const { path } of paths) {
    const file = readPackageFile(db, packageId, path);
    if (!file) throw new CommandError('来源页面的原子包文件缺失：' + path, 409, 'ATOMIC_SOURCE_INCOMPLETE');
    assets[path] = file.bytes;
  }
  return assets;
}

/**
 * Prepares a new package built from an existing one: `html` (the source's index.html, or an edit of it) with
 * every other file of the source package, its views' title / review-only / default applied before the gate,
 * and their old entry-file names. The single way a package is rebuilt from another, so none of them drops
 * view metadata the HTML does not express.
 */
export function prepareFromPackage(
  db: DatabaseSync,
  input: { projectId: string; pageId: string; html: string; endpointKind: EndpointKind; sourcePackageId: string }
): PreparedAtomicPage {
  const carry = readPackageViewCarryover(db, input.sourcePackageId);
  const prepared = prepareAtomicPage(db, {
    projectId: input.projectId,
    pageId: input.pageId,
    html: input.html,
    assets: readPackageAssets(db, input.sourcePackageId),
    endpointKind: input.endpointKind,
    viewAttributes: carry.viewAttributes,
  });
  if (prepared.ok) prepared.views = withLegacyViewFiles(prepared.views, carry.legacyViewFiles);
  return prepared;
}
