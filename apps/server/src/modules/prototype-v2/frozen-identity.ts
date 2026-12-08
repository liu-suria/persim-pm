import type { DatabaseSync } from 'node:sqlite';

/**
 * Whether a finalized version froze exactly the head's current package.
 *
 * A version that recorded its package matches only that package (packages are deduplicated per page by
 * content hash, so the same content is the same id). A version finalized before packages were recorded
 * (package_id NULL, the legacy migration case) matches only a head package that is nothing but index.html
 * with the frozen HTML's hash: with no other file, the HTML is the whole package, so no asset change can hide
 * behind an unchanged HTML. A head with assets never matches such a version and must be finalized anew.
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
