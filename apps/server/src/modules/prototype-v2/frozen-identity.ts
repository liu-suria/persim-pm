import type { DatabaseSync } from 'node:sqlite';
import { localAssetReferences } from './gate.js';
import { readHead } from './heads.js';
import { readPackageFile } from './package-store.js';

/** Only sealed atomic v2 packages can be what a version froze; a legacy archive (format_version 1) never is. */
const SEALED_V2 = 'p.format_version = 2 AND p.sealed_at IS NOT NULL';

/** Whether a package is a sealed atomic v2 package of the page. */
export function isSealedV2Package(db: DatabaseSync, packageId: string, pageId: string): boolean {
  return Boolean(
    db.prepare(`SELECT 1 FROM page_packages p WHERE p.id = ? AND p.page_id = ? AND ${SEALED_V2}`).get(packageId, pageId)
  );
}

/**
 * Whether a finalized version froze exactly the head's current package.
 *
 * A version that recorded its package matches only that package (packages are deduplicated per page by
 * content hash, so the same content is the same id). A version finalized before packages were recorded
 * (package_id NULL, the legacy migration case) matches only a sealed v2 head package that is nothing but
 * index.html with the frozen HTML's hash AND whose index.html references no package-local resource
 * (`./assets/...`, found by the gate's own P2_ASSET_CLOSURE reference walk, localAssetReferences). With no other
 * file and no local reference, the HTML is the whole renderable content, so no asset change can hide behind an
 * unchanged HTML. The second condition matters because the save-stage gate does not check that `./assets/*`
 * references resolve (P2_ASSET_CLOSURE is a confirm/publish-stage rule and nothing runs those stages): an
 * index-only head may still link `./assets/manual.pdf`, which the version froze among its files but the head
 * lacks; rendered from the head that link would 404. Such a version is not equivalent: the release precheck
 * reports draft_changed and renders use the version's frozen files. Shared refs (`persim:shared/...`) and
 * external URLs are not package-local and do not count, so index-only pages that use only shared assets match.
 *
 * Such a version's frozen file list (summary_json.packageFiles) may still name leftover legacy screens the
 * index-only head lacks; it matches all the same, on purpose. The head's index.html is byte-identical to the
 * version's frozen main document and passed the v2 gate with no other package file; the gate refuses
 * navigation to a screen file (P2_NO_FILE_NAV: `href="*.html"`, inline handlers, the v1 bridge), so that
 * document cannot reach a leftover screen. A v2 page renders only its own views (a render `?entry=` is a view
 * key, never a frozen file), so the leftover files are unreachable and the frozen version's renderable content
 * is exactly the head package.
 */
export function headMatchesFrozenVersion(
  db: DatabaseSync,
  frozen: { package_id: string | null; content_hash: string },
  headPackageId: string
): boolean {
  if (frozen.package_id) return frozen.package_id === headPackageId;
  const files = db
    .prepare(
      `SELECT f.path, f.blob_hash FROM page_package_files f JOIN page_packages p ON p.id = f.package_id
       WHERE f.package_id = ? AND ${SEALED_V2} LIMIT 2`
    )
    .all(headPackageId) as Array<{ path: string; blob_hash: string }>;
  if (files.length !== 1 || files[0]!.path !== 'index.html' || files[0]!.blob_hash !== frozen.content_hash) return false;
  const index = readPackageFile(db, headPackageId, 'index.html');
  return Boolean(index) && localAssetReferences(Buffer.from(index!.bytes).toString('utf8')).length === 0;
}

/**
 * The package a finalized version froze: its recorded package_id, or, for a version finalized before packages
 * were recorded, the page's sealed v2 package that headMatchesFrozenVersion accepts for it (the current head
 * first, then any earlier sealed v2 package of the page, so a later draft does not hide it). Null when the
 * version froze only legacy files (or files an index-only package cannot stand in for); those render from the
 * frozen files.
 */
export function resolveFrozenPackage(
  db: DatabaseSync,
  version: { package_id: string | null; content_hash: string },
  pageId: string
): string | null {
  if (version.package_id) return version.package_id;
  const head = readHead(db, pageId)?.draft_package_id;
  const candidates = (
    db
      .prepare(
        `SELECT p.id FROM page_packages p
         JOIN page_package_files f ON f.package_id = p.id AND f.path = 'index.html'
         WHERE p.page_id = ? AND f.blob_hash = ? AND ${SEALED_V2}
         ORDER BY p.created_at DESC`
      )
      .all(pageId, version.content_hash) as Array<{ id: string }>
  ).map(row => row.id);
  const ordered = head && candidates.includes(head) ? [head, ...candidates.filter(id => id !== head)] : candidates;
  return ordered.find(id => headMatchesFrozenVersion(db, version, id)) ?? null;
}
