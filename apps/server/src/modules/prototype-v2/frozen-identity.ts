import type { DatabaseSync } from 'node:sqlite';
import { localAssetReferences } from './gate.js';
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
 * The package-local files a package's index.html references (the gate's own P2_ASSET_CLOSURE walk,
 * localAssetReferences, with the query or fragment cut off as that rule does) that the package does not hold.
 * The save-stage gate does not check them, so a head may carry such a dangling link; it is never finalized.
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
  // A percent-encoded reference (`logo%2Ddark.png`) names the same file the browser asks for once decoded.
  const refs = localAssetReferences(Buffer.from(index.bytes).toString('utf8')).map(ref => ref.split(/[?#]/)[0]!);
  return [...new Set(refs)].filter(path => !held.has(path) && !held.has(decoded(path)));
}

/** What identifies a finalized version's frozen package; confirmed_at tells a recorded package from a backfilled one. */
export interface FrozenVersionRef {
  package_id: string | null;
  content_hash: string;
  confirmed_at: string | null;
}

/**
 * The package a version recorded when it was finalized, or null. A finalize records the head it froze, which
 * already existed then; a package created after the version was confirmed can only have been written onto it
 * later (an older build recorded the head on a reused version), so it is not what the version froze and the
 * version is treated as one that recorded none.
 */
export function recordedFrozenPackage(db: DatabaseSync, version: FrozenVersionRef): string | null {
  if (!version.package_id) return null;
  if (!version.confirmed_at) return version.package_id;
  const row = db.prepare('SELECT created_at FROM page_packages WHERE id = ?').get(version.package_id) as { created_at: string } | undefined;
  if (!row) return version.package_id;
  // Compared as instants (a stored time may be spelled differently); an unparsable time keeps the record.
  const created = Date.parse(row.created_at);
  const confirmed = Date.parse(version.confirmed_at);
  return Number.isFinite(created) && Number.isFinite(confirmed) && created > confirmed ? null : version.package_id;
}

/**
 * Whether a sealed v2 package can stand in for a version that recorded no package: nothing but index.html with
 * the frozen HTML's hash, and an index.html that references no package-local resource (`./assets/...`, found by
 * the gate's own P2_ASSET_CLOSURE reference walk, localAssetReferences). With no other file and no local
 * reference, the HTML is the whole renderable content, so no asset change can hide behind an unchanged HTML. The
 * second condition matters because the save-stage gate does not check that `./assets/*` references resolve: an
 * index-only head may still link `./assets/manual.pdf`, which the version froze among its files but the head
 * lacks. Shared refs (`persim:shared/...`) and external URLs are not package-local and do not count.
 *
 * Such a version's frozen file list (summary_json.packageFiles) may still name leftover legacy screens the
 * index-only package lacks; it stands in all the same, on purpose. Its index.html is byte-identical to the
 * version's frozen main document and passed the v2 gate with no other package file; the gate refuses
 * navigation to a screen file (P2_NO_FILE_NAV), so that document cannot reach a leftover screen, and a v2 page
 * renders only its own views (a render `?entry=` is a view key, never a frozen file).
 */
function standsInForUnrecorded(db: DatabaseSync, contentHash: string, packageId: string): boolean {
  const files = db
    .prepare(
      `SELECT f.path, f.blob_hash FROM page_package_files f JOIN page_packages p ON p.id = f.package_id
       WHERE f.package_id = ? AND ${SEALED_V2} LIMIT 2`
    )
    .all(packageId) as Array<{ path: string; blob_hash: string }>;
  if (files.length !== 1 || files[0]!.path !== 'index.html' || files[0]!.blob_hash !== contentHash) return false;
  const index = readPackageFile(db, packageId, 'index.html');
  return Boolean(index) && localAssetReferences(Buffer.from(index!.bytes).toString('utf8')).length === 0;
}

/**
 * What a package records beyond its files that decides how it renders: its default view and its view rows
 * (title, order, mount, scenario, default, review-only, legacy file). Two packages with the same index.html can
 * differ here (a view-attribute change), and then they open on a different first screen.
 */
function renderSignature(db: DatabaseSync, packageId: string): string {
  const pkg = db.prepare('SELECT default_view FROM page_packages WHERE id = ?').get(packageId) as { default_view: string } | undefined;
  const views = db
    .prepare(
      `SELECT view_key, title, sort_order, mount_mode, scenario_json, is_default, review_only, legacy_file
       FROM page_views WHERE package_id = ? ORDER BY sort_order, view_key`
    )
    .all(packageId);
  return JSON.stringify([pkg?.default_view ?? null, views]);
}

/**
 * Whether the head renders exactly what a finalized version froze.
 *
 * A version that recorded its package at finalize (recordedFrozenPackage) matches only that package (packages
 * are deduplicated per page by content hash, so the same content is the same id). A version that recorded none
 * matches a head that can stand in for it (standsInForUnrecorded) AND renders like the package that does stand
 * in for it (resolveFrozenPackage): a head with the same HTML but other view attributes opens differently, so it
 * is a change to finalize (draft_changed), not the version.
 */
export function headMatchesFrozenVersion(db: DatabaseSync, frozen: FrozenVersionRef, headPackageId: string): boolean {
  const recorded = recordedFrozenPackage(db, frozen);
  if (recorded) return recorded === headPackageId;
  if (!standsInForUnrecorded(db, frozen.content_hash, headPackageId)) return false;
  const pageId = (db.prepare('SELECT page_id FROM page_packages WHERE id = ?').get(headPackageId) as { page_id: string } | undefined)?.page_id;
  const standIn = pageId ? resolveFrozenPackage(db, frozen, pageId) : null;
  return standIn !== null && (standIn === headPackageId || renderSignature(db, standIn) === renderSignature(db, headPackageId));
}

/**
 * The package a finalized version froze: the package it recorded at finalize, or, for a version that recorded
 * none, the page's OLDEST sealed v2 package that can stand in for it (standsInForUnrecorded), its first v2 form.
 * The current head never decides: packages with the same HTML may differ in view attributes, and a historical
 * version or snapshot must not change its first screen because a later package became head. The oldest one
 * never changes once it exists (packages are immutable and only ever added). Null when the version froze only
 * legacy files (or files an index-only package cannot stand in for); those render from the frozen files.
 */
export function resolveFrozenPackage(db: DatabaseSync, version: FrozenVersionRef, pageId: string): string | null {
  const recorded = recordedFrozenPackage(db, version);
  if (recorded) return recorded;
  return standInPackages(db, version.content_hash, pageId)[0]?.id ?? null;
}

/** Every sealed v2 package of the page that can stand in for an unrecorded version (standsInForUnrecorded), oldest first. */
export function standInPackages(db: DatabaseSync, contentHash: string, pageId: string): Array<{ id: string; created_at: string }> {
  return (
    db
      .prepare(
        `SELECT p.id, p.created_at FROM page_packages p
         JOIN page_package_files f ON f.package_id = p.id AND f.path = 'index.html'
         WHERE p.page_id = ? AND f.blob_hash = ? AND ${SEALED_V2}
         ORDER BY p.created_at ASC, p.id ASC`
      )
      .all(pageId, contentHash) as Array<{ id: string; created_at: string }>
  ).filter(row => standsInForUnrecorded(db, contentHash, row.id));
}
