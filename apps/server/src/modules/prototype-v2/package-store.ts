import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { MountMode, PackageOrigin, SharedAssetKind } from '@persim/shared';
import { createId, nowIso, sha256 } from '../../utils/ids.js';

export interface PagePackageRow {
  id: string;
  project_id: string;
  page_id: string;
  format_version: 1 | 2;
  package_hash: string;
  index_hash: string | null;
  default_view: string;
  manifest_json: string;
  compiler_version: string;
  rules_version: string;
  origin: PackageOrigin;
  origin_ref: string;
  parent_package_id: string | null;
  created_by: string;
  created_at: string;
  sealed_at: string | null;
}

export interface PageViewRow {
  package_id: string;
  view_key: string;
  title: string;
  sort_order: number;
  mount_mode: MountMode;
  scenario_json: string | null;
  is_default: 0 | 1;
  review_only: 0 | 1;
  legacy_file: string;
}

export interface PageNavRefRow {
  package_id: string;
  project_id: string;
  ordinal: number;
  source_view: string;
  kind: 'page' | 'view' | 'back' | 'external';
  target_page_key: string;
  target_view: string;
  params_json: string;
  trigger_label: string;
  anchor: string;
}

export interface PageSharedRefRow {
  package_id: string;
  logical_path: string;
  kind: SharedAssetKind;
  load_order: number;
}

export interface NewPackageFileInput {
  path: string;
  bytes: Uint8Array;
  mime?: string;
  blobHash?: string;
}

export interface NewPackageViewInput {
  viewKey: string;
  title: string;
  sortOrder: number;
  mountMode: MountMode;
  scenarioJson?: string | null;
  isDefault: boolean;
  reviewOnly?: boolean;
  legacyFile?: string;
}

export interface NewPackageNavRefInput {
  ordinal: number;
  sourceView: string;
  kind: 'page' | 'view' | 'back' | 'external';
  targetPageKey: string;
  targetView: string;
  paramsJson: string;
  triggerLabel: string;
  anchor: string;
}

export interface NewPackageSharedRefInput {
  logicalPath: string;
  kind: SharedAssetKind;
  loadOrder: number;
}

export interface NewPackageInput {
  id?: string;
  projectId: string;
  pageId: string;
  formatVersion: 1 | 2;
  defaultView: string;
  manifestJson: string;
  compilerVersion: string;
  rulesVersion: string;
  origin: PackageOrigin;
  originRef?: string;
  parentPackageId?: string | null;
  createdBy: string;
  files: readonly NewPackageFileInput[];
  views?: readonly NewPackageViewInput[];
  navRefs?: readonly NewPackageNavRefInput[];
  sharedRefs?: readonly NewPackageSharedRefInput[];
  packageHash?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  mp4: 'video/mp4',
  ico: 'image/x-icon',
};

export function mimeTypeForPath(path: string): string {
  const dot = path.lastIndexOf('.');
  if (dot === -1 || dot === path.length - 1) return 'application/octet-stream';
  const ext = path.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** Content-addressed write to `content_blobs`; returns the lowercase 64-char SHA-256 hex digest. */
export function putBlob(db: DatabaseSync, bytes: Uint8Array): string {
  const hash = sha256(bytes);
  db.prepare(
    `INSERT OR IGNORE INTO content_blobs (hash, bytes, size_bytes, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(hash, bytes, bytes.byteLength, nowIso());
  return hash;
}

/** Reads raw bytes from `content_blobs` by SHA-256 hash. */
export function readBlob(db: DatabaseSync, hash: string): Uint8Array | null {
  const row = db
    .prepare('SELECT bytes FROM content_blobs WHERE hash = ?')
    .get(hash) as { bytes: Uint8Array } | undefined;
  if (!row) return null;
  return row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes);
}

/** Deterministic SHA-256 over package metadata and sorted file hashes (§8.2 S12). */
export function computePackageHash(input: {
  formatVersion: 1 | 2;
  defaultView: string;
  files: ReadonlyArray<{ path: string; blobHash: string }>;
  manifestJson?: string;
}): string {
  const h = createHash('sha256');
  h.update(`format:${input.formatVersion}\n`);
  h.update(`defaultView:${input.defaultView}\n`);
  const sorted = [...input.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const file of sorted) {
    h.update(`file:${file.path}:${file.blobHash}\n`);
  }
  if (input.manifestJson !== undefined) {
    h.update(`manifest:${input.manifestJson}\n`);
  }
  return h.digest('hex');
}

/** Inserts an unsealed `page_packages` row together with its files, views, nav refs, and shared refs. */
export function createPackage(db: DatabaseSync, input: NewPackageInput): string {
  const packageId = input.id ?? createId('pkg');
  const createdAt = nowIso();

  const storedFiles = input.files.map((file) => {
    const blobHash = putBlob(db, file.bytes);
    return {
      path: file.path,
      blobHash,
      mime: file.mime ?? mimeTypeForPath(file.path),
    };
  });

  const indexFile = storedFiles.find((f) => f.path === 'index.html');
  const indexHash = indexFile?.blobHash ?? null;
  const packageHash =
    input.packageHash ??
    computePackageHash({
      formatVersion: input.formatVersion,
      defaultView: input.defaultView,
      files: storedFiles,
      manifestJson: input.manifestJson,
    });

  db.prepare(
    `INSERT INTO page_packages (
       id, project_id, page_id, format_version, package_hash, index_hash,
       default_view, manifest_json, compiler_version, rules_version,
       origin, origin_ref, parent_package_id, created_by, created_at, sealed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    packageId,
    input.projectId,
    input.pageId,
    input.formatVersion,
    packageHash,
    indexHash,
    input.defaultView,
    input.manifestJson,
    input.compilerVersion,
    input.rulesVersion,
    input.origin,
    input.originRef ?? '',
    input.parentPackageId ?? null,
    input.createdBy,
    createdAt
  );

  const insertFile = db.prepare(
    `INSERT INTO page_package_files (package_id, path, blob_hash, mime_type)
     VALUES (?, ?, ?, ?)`
  );
  for (const file of storedFiles) {
    insertFile.run(packageId, file.path, file.blobHash, file.mime);
  }

  if (input.views && input.views.length > 0) {
    const insertView = db.prepare(
      `INSERT INTO page_views (
         package_id, view_key, title, sort_order, mount_mode,
         scenario_json, is_default, review_only, legacy_file
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const v of input.views) {
      insertView.run(
        packageId,
        v.viewKey,
        v.title,
        v.sortOrder,
        v.mountMode,
        v.scenarioJson ?? null,
        v.isDefault ? 1 : 0,
        v.reviewOnly ? 1 : 0,
        v.legacyFile ?? ''
      );
    }
  }

  if (input.navRefs && input.navRefs.length > 0) {
    const insertNav = db.prepare(
      `INSERT INTO page_nav_refs (
         package_id, project_id, ordinal, source_view, kind,
         target_page_key, target_view, params_json, trigger_label, anchor
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const nav of input.navRefs) {
      insertNav.run(
        packageId,
        input.projectId,
        nav.ordinal,
        nav.sourceView,
        nav.kind,
        nav.targetPageKey,
        nav.targetView,
        nav.paramsJson,
        nav.triggerLabel,
        nav.anchor
      );
    }
  }

  if (input.sharedRefs && input.sharedRefs.length > 0) {
    const insertShared = db.prepare(
      `INSERT INTO page_shared_refs (package_id, logical_path, kind, load_order)
       VALUES (?, ?, ?, ?)`
    );
    for (const ref of input.sharedRefs) {
      insertShared.run(packageId, ref.logicalPath, ref.kind, ref.loadOrder);
    }
  }

  return packageId;
}

/** Seals an unsealed package, enforcing database seal invariants (index.html + default view for v2). */
export function sealPackage(db: DatabaseSync, packageId: string): void {
  const res = db
    .prepare('UPDATE page_packages SET sealed_at = ? WHERE id = ? AND sealed_at IS NULL')
    .run(nowIso(), packageId);
  if (Number(res.changes) !== 1) {
    throw new Error(`Package "${packageId}" does not exist or is already sealed`);
  }
}

export function readPackage(db: DatabaseSync, packageId: string): PagePackageRow | null {
  const row = db
    .prepare('SELECT * FROM page_packages WHERE id = ?')
    .get(packageId) as PagePackageRow | undefined;
  return row ?? null;
}

export function readPackageFile(
  db: DatabaseSync,
  packageId: string,
  path: string
): { bytes: Uint8Array; mime: string; blobHash: string } | null {
  const row = db
    .prepare(
      `SELECT f.blob_hash, f.mime_type, b.bytes
       FROM page_package_files f
       JOIN content_blobs b ON b.hash = f.blob_hash
       WHERE f.package_id = ? AND f.path = ?`
    )
    .get(packageId, path) as { blob_hash: string; mime_type: string; bytes: Uint8Array } | undefined;
  if (!row) return null;
  const bytes = row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes);
  return { bytes, mime: row.mime_type, blobHash: row.blob_hash };
}

export function listPackageViews(db: DatabaseSync, packageId: string): PageViewRow[] {
  return db
    .prepare('SELECT * FROM page_views WHERE package_id = ? ORDER BY sort_order ASC')
    .all(packageId) as unknown as PageViewRow[];
}

export function listPackageNavRefs(db: DatabaseSync, packageId: string): PageNavRefRow[] {
  return db
    .prepare('SELECT * FROM page_nav_refs WHERE package_id = ? ORDER BY ordinal ASC')
    .all(packageId) as unknown as PageNavRefRow[];
}

export function listPackageSharedRefs(db: DatabaseSync, packageId: string): PageSharedRefRow[] {
  return db
    .prepare('SELECT * FROM page_shared_refs WHERE package_id = ? ORDER BY load_order ASC')
    .all(packageId) as unknown as PageSharedRefRow[];
}
