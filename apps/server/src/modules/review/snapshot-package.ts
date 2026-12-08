import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../../utils/ids.js';
import { readHead } from '../prototype-v2/heads.js';
import { resolveFrozenPackage } from '../prototype-v2/frozen-identity.js';

export interface SnapshotPageRef {
  id: string;
  packageId?: string | null;
  confirmedVersion?: number | null;
}

export interface SnapshotPackage {
  /** The package the page renders from; null renders the snapshot's frozen files. */
  packageId: string | null;
  /** The snapshot item named a package that disagrees with its own frozen files. */
  recordedRejected: boolean;
}

/**
 * The package a snapshot page renders from, checked against what the snapshot itself froze.
 *
 * A package stands in for the frozen files only when it is exactly what was frozen: its index.html has the
 * frozen main document's hash and every other file of it is frozen with the same hash. That holds for the
 * package the snapshot item names too: a snapshot made by an earlier build may name a draft head's package
 * while its frozen document is the finalized version, and such a package is never trusted. The candidate is
 * the named package, else the package the item's finalized version froze (resolveFrozenPackage); failing
 * that, any package of the page that matches the frozen files; failing that, none (the frozen files render).
 * Shared by rendering and activation so both accept the same package. Reads only.
 */
export function resolveSnapshotPackage(
  db: DatabaseSync,
  input: { projectId: string; snapshotId: string; page: SnapshotPageRef; mainHtml: string }
): SnapshotPackage {
  const { projectId, snapshotId, page, mainHtml } = input;
  const pageId = String(page.id);
  const matching = db.prepare(
    `SELECT p.id AS package_id FROM page_packages p
     JOIN page_package_files f ON f.package_id = p.id AND f.path = 'index.html'
     WHERE p.project_id = ? AND p.page_id = ? AND f.blob_hash = ? AND (? IS NULL OR p.id = ?)
       AND NOT EXISTS (
         SELECT 1 FROM page_package_files o WHERE o.package_id = p.id AND o.path <> 'index.html'
           AND NOT EXISTS (
             SELECT 1 FROM review_snapshot_files s
             WHERE s.snapshot_id = ? AND s.path = 'assets/pages/' || p.page_id || '/' || o.path AND s.hash = o.blob_hash))
     ORDER BY p.created_at DESC LIMIT 1`
  );
  const mainHash = sha256(mainHtml);
  const match = (packageId: string | null) =>
    ((matching.get(projectId, pageId, mainHash, packageId, packageId, snapshotId) as { package_id?: string } | undefined)
      ?.package_id ?? null);

  const recorded = page.packageId || null;
  let candidate = recorded;
  if (!candidate && page.confirmedVersion) {
    const version = db
      .prepare(
        `SELECT package_id, content_hash, content FROM milestones
         WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND version = ? LIMIT 1`
      )
      .get(projectId, pageId, page.confirmedVersion) as
      | { package_id: string | null; content_hash: string | null; content: string | null }
      | undefined;
    if (version) {
      candidate = resolveFrozenPackage(
        db,
        { package_id: version.package_id, content_hash: version.content_hash || sha256(String(version.content ?? '')) },
        pageId
      );
    }
  }
  if (candidate && match(candidate)) return { packageId: candidate, recordedRejected: false };
  // Pages that are v2 now may have a package matching what an older release froze without naming it.
  const fallback = readHead(db, pageId) ? match(null) : null;
  return { packageId: fallback, recordedRejected: Boolean(recorded) };
}
