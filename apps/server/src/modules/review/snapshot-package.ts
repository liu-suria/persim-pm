import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../../utils/ids.js';
import { isSealedV2Package, recordedFrozenPackage, standInPackages } from '../prototype-v2/frozen-identity.js';

export interface SnapshotPageRef {
  id: string;
  packageId?: string | null;
  confirmedVersion?: number | null;
}

export interface SnapshotPackage {
  /** The package the page renders from; null renders the snapshot's frozen files. */
  packageId: string | null;
  /** The snapshot item named a package other than the one its confirmed version froze. */
  recordedRejected: boolean;
}

/**
 * The package a snapshot page renders from: only the package its confirmed version froze, never another.
 *
 * - The confirmed version recorded its package when it was finalized (recordedFrozenPackage: milestones.package_id,
 *   a package that already existed then): that sealed v2 package is what the version froze, and sealed packages
 *   are immutable, so it is trusted as is. A package written onto the version only afterwards is not trusted;
 *   the version is treated as one that recorded none. The snapshot's frozen files come
 *   from the version's legacy file list and need not hold the package's own assets, so they are not consulted.
 * - The confirmed version recorded no package: the candidate is the sealed v2 package that can stand in for it
 *   (standInPackages) and was the newest when the snapshot was published (else the oldest), never the head, and it stands in only when it is exactly what the
 *   snapshot froze: its index.html has the frozen main document's hash and every other file of it is frozen
 *   with the same hash.
 * - Otherwise (no confirmed version, or no candidate passes) none: the frozen files render.
 *
 * No other package of the page is ever searched, so a later draft, even one with the same HTML, is never
 * selected. A package the snapshot item names (an earlier build could record a draft head) is used only when it
 * is that same package; naming any other one sets recordedRejected. Shared by rendering and activation so both
 * accept the same package. Reads only.
 */
export function resolveSnapshotPackage(
  db: DatabaseSync,
  input: { projectId: string; snapshotId: string; page: SnapshotPageRef; mainHtml: string }
): SnapshotPackage {
  const { projectId, snapshotId, page, mainHtml } = input;
  const pageId = String(page.id);
  const recorded = page.packageId || null;
  const version = page.confirmedVersion
    ? (db
        .prepare(
          `SELECT package_id, content_hash, content, confirmed_at FROM milestones
           WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND version = ? LIMIT 1`
        )
        .get(projectId, pageId, page.confirmedVersion) as
        | { package_id: string | null; content_hash: string | null; content: string | null; confirmed_at: string | null }
        | undefined)
    : undefined;
  const settle = (packageId: string | null): SnapshotPackage => ({
    packageId,
    recordedRejected: Boolean(recorded) && recorded !== packageId,
  });
  if (!version) return settle(null);

  const ref = {
    package_id: version.package_id,
    content_hash: version.content_hash || sha256(String(version.content ?? '')),
    confirmed_at: version.confirmed_at,
  };
  const recordedAtFinalize = recordedFrozenPackage(db, ref);
  if (recordedAtFinalize) {
    return settle(isSealedV2Package(db, recordedAtFinalize, pageId) ? recordedAtFinalize : null);
  }

  // No package recorded at finalize (none, or one written onto the version afterwards): the stand-in the
  // snapshot showed when it was published, i.e. the newest one that existed then (an earlier build preferred
  // the head, which was the newest), fixed by the snapshot's own time so a later package never changes it. A
  // snapshot published before any stand-in existed keeps the oldest one, as it has rendered since.
  const standIns = standInPackages(db, ref.content_hash, pageId);
  const published = (db.prepare('SELECT created_at FROM review_snapshots WHERE id = ?').get(snapshotId) as { created_at?: string } | undefined)
    ?.created_at;
  const publishedAt = published ? Date.parse(published) : NaN;
  const before = Number.isFinite(publishedAt) ? standIns.filter(p => Date.parse(p.created_at) <= publishedAt) : [];
  const candidate = (before.length ? before[before.length - 1] : standIns[0])?.id ?? null;
  if (!candidate) return settle(null);
  const consistent = db
    .prepare(
      `SELECT 1 FROM page_packages p
       JOIN page_package_files f ON f.package_id = p.id AND f.path = 'index.html'
       WHERE p.id = ? AND p.project_id = ? AND p.page_id = ? AND f.blob_hash = ?
         AND NOT EXISTS (
           SELECT 1 FROM page_package_files o WHERE o.package_id = p.id AND o.path <> 'index.html'
             AND NOT EXISTS (
               SELECT 1 FROM review_snapshot_files s
               WHERE s.snapshot_id = ? AND s.path = 'assets/pages/' || p.page_id || '/' || o.path AND s.hash = o.blob_hash))`
    )
    .get(candidate, projectId, pageId, sha256(mainHtml), snapshotId);
  return settle(consistent ? candidate : null);
}
