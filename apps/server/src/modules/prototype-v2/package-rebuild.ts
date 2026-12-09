import type { DatabaseSync } from 'node:sqlite';
import type { EndpointKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { listPackageViews, readPackageFile } from './package-store.js';
import { prepareAtomicPage, type PreparedAtomicPage, type ViewAttributes } from './prepare.js';

/**
 * View metadata a package records that its HTML may not spell out (title / review-only / default). A package
 * rebuilt from another one (a copy edit, a revised copy, an imported head) carries it over by view key.
 */
function readViewAttributes(db: DatabaseSync, packageId: string): Map<string, ViewAttributes> {
  const viewAttributes = new Map<string, ViewAttributes>();
  for (const v of listPackageViews(db, packageId)) {
    viewAttributes.set(v.view_key, { title: v.title, reviewOnly: v.review_only === 1, isDefault: v.is_default === 1 });
  }
  return viewAttributes;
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
 * every other file of the source package and its views' title / review-only / default applied before the gate.
 * The single way a package is rebuilt from another, so none of them drops
 * view metadata the HTML does not express.
 */
export function prepareFromPackage(
  db: DatabaseSync,
  input: { projectId: string; pageId: string; html: string; endpointKind: EndpointKind; sourcePackageId: string }
): PreparedAtomicPage {
  return prepareAtomicPage(db, {
    projectId: input.projectId,
    pageId: input.pageId,
    html: input.html,
    assets: readPackageAssets(db, input.sourcePackageId),
    endpointKind: input.endpointKind,
    viewAttributes: readViewAttributes(db, input.sourcePackageId),
  });
}
