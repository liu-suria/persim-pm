import type { DatabaseSync } from 'node:sqlite';
import { readHead } from './heads.js';

/**
 * Whether a finalized version froze exactly the head's current package.
 *
 * A version that recorded its package matches only that package (packages are deduplicated per page by
 * content hash, so the same content is the same id). A version finalized before packages were recorded
 * (package_id NULL, the legacy migration case) matches only a head package that is nothing but index.html
 * with the frozen HTML's hash: with no other file, the HTML is the whole package, so no asset change can hide
 * behind an unchanged HTML. A head with assets never matches such a version and must be finalized anew.
 *
 * Such a version's frozen file list (summary_json.packageFiles) may still name leftover legacy screens or
 * files the index-only head lacks; it matches all the same, on purpose. The head's index.html is
 * byte-identical to the version's frozen main document and passed the v2 gate with no other package file;
 * the gate refuses navigation to a screen file (P2_NO_FILE_NAV: `href="*.html"`, inline handlers, the v1
 * bridge), so that document cannot reach a leftover screen. A v2 page renders only its own views (a render
 * `?entry=` is a view key, never a frozen file), so the leftover files are unreachable and the frozen
 * version's renderable content is exactly the head package.
 * Limit: the save-stage gate does not check that `./assets/*` references resolve (P2_ASSET_CLOSURE is a
 * confirm/publish-stage rule and nothing runs those stages), so this argument covers screen files only.
 */
export function headMatchesFrozenVersion(
  db: DatabaseSync,
  frozen: { package_id: string | null; content_hash: string },
  headPackageId: string
): boolean {
  if (frozen.package_id) return frozen.package_id === headPackageId;
  const files = db
    .prepare('SELECT path, blob_hash FROM page_package_files WHERE package_id = ? LIMIT 2')
    .all(headPackageId) as Array<{ path: string; blob_hash: string }>;
  return files.length === 1 && files[0]!.path === 'index.html' && files[0]!.blob_hash === frozen.content_hash;
}

/**
 * The package a finalized version froze: its recorded package_id, or, for a version finalized before packages
 * were recorded, the page's package that headMatchesFrozenVersion accepts for it (the current head first,
 * then any earlier package of the page, so a later draft does not hide it). Null when the version froze only
 * legacy files; those render from the frozen files.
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
         WHERE p.page_id = ? AND f.blob_hash = ?
         ORDER BY p.created_at DESC`
      )
      .all(pageId, version.content_hash) as Array<{ id: string }>
  ).map(row => row.id);
  const ordered = head && candidates.includes(head) ? [head, ...candidates.filter(id => id !== head)] : candidates;
  return ordered.find(id => headMatchesFrozenVersion(db, version, id)) ?? null;
}
