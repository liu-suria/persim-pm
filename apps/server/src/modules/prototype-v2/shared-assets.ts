import type { DatabaseSync } from 'node:sqlite';
import {
  ATOMIC_RULE_BY_ID,
  SHARED_LOGICAL_PATH_RE,
  type GateIssue,
  type KnownEndpointKind,
  type SharedAssetKind,
} from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { createId, nowIso } from '../../utils/ids.js';
import { inspectCss } from './ast-helpers.js';
import { mimeTypeForPath, putBlob, readBlob } from './package-store.js';

export interface SharedAssetRow {
  id: string;
  project_id: string;
  logical_path: string;
  endpoint_kind: KnownEndpointKind | null;
  kind: SharedAssetKind;
  title: string;
  draft_blob_hash: string | null;
  latest_version: number;
  status: 'active' | 'deprecated';
  created_at: string;
  updated_at: string;
}

export interface SharedAssetVersionRow {
  asset_id: string;
  version: number;
  blob_hash: string;
  deps_json: string;
  impact_json: string;
  note: string;
  published_by: string;
  published_at: string;
}

export interface SharedAssetDep {
  logicalPath: string;
  version: number;
}

export interface SharedAssetImpact {
  affectedDraftPageIds: string[];
  affectedDraftCount: number;
  affectedPackageCount: number;
}

export interface ResolvedSharedAsset {
  asset: SharedAssetRow;
  version: number;
  blobHash: string;
  bytes: Uint8Array;
  mime: string;
  deps: SharedAssetDep[];
}

export class SharedAssetError extends CommandError {
  readonly issues?: GateIssue[];

  constructor(message: string, statusCode = 400, code = 'SHARED_ASSET_ERROR', issues?: GateIssue[]) {
    super(message, statusCode, code);
    this.name = 'SharedAssetError';
    this.issues = issues;
  }
}

export interface CreateSharedAssetInput {
  projectId: string;
  logicalPath: string;
  endpointKind?: KnownEndpointKind | null;
  kind: SharedAssetKind;
  title?: string;
  content?: Uint8Array | string;
}

const VALID_ENDPOINT_KINDS = new Set(['desktop', 'mobile', 'miniprogram', 'h5', 'tablet']);
const FORBIDDEN_SHARED_EXT_RE = /\.html?$/i;

function toBytes(content: Uint8Array | string): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content;
}

const FALLBACK_MIME: Record<SharedAssetKind, string> = {
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  json: 'application/json; charset=utf-8',
  font: 'font/woff2',
  image: 'application/octet-stream',
};

function mimeForSharedAsset(logicalPath: string, kind: SharedAssetKind): string {
  const byExt = mimeTypeForPath(logicalPath);
  return byExt !== 'application/octet-stream' ? byExt : FALLBACK_MIME[kind];
}

/** Creates a new shared asset identity (and optional initial draft blob). */
export function createSharedAsset(db: DatabaseSync, input: CreateSharedAssetInput): SharedAssetRow {
  const logicalPath = input.logicalPath.trim().toLowerCase();
  if (!SHARED_LOGICAL_PATH_RE.test(logicalPath) || logicalPath.includes('..')) {
    throw new SharedAssetError(`无效的共享资源路径："${input.logicalPath}"`, 400, 'INVALID_LOGICAL_PATH');
  }
  if (FORBIDDEN_SHARED_EXT_RE.test(logicalPath)) {
    throw new SharedAssetError(`共享资源不允许使用 HTML 文件路径："${input.logicalPath}"`, 400, 'FORBIDDEN_LOGICAL_PATH');
  }
  const epKind = input.endpointKind ?? null;
  if (epKind !== null && !VALID_ENDPOINT_KINDS.has(epKind)) {
    throw new SharedAssetError(`无效的共享资源端类型："${epKind}"`, 400, 'INVALID_ENDPOINT_KIND');
  }

  const id = createId('sa');
  const now = nowIso();
  const draftBlobHash = input.content !== undefined ? putBlob(db, toBytes(input.content)) : null;

  db.prepare(
    `INSERT INTO shared_assets (
       id, project_id, logical_path, endpoint_kind, kind, title,
       draft_blob_hash, latest_version, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?)`
  ).run(id, input.projectId, logicalPath, epKind, input.kind, input.title ?? '', draftBlobHash, now, now);

  return db.prepare('SELECT * FROM shared_assets WHERE id = ?').get(id) as unknown as SharedAssetRow;
}

/** Saves draft bytes for an existing shared asset without altering its published `latest_version`. */
export function saveSharedDraft(
  db: DatabaseSync,
  assetId: string,
  content: Uint8Array | string
): { assetId: string; draftBlobHash: string; sizeBytes: number } {
  const existing = db.prepare('SELECT id FROM shared_assets WHERE id = ?').get(assetId) as { id: string } | undefined;
  if (!existing) {
    throw new SharedAssetError(`共享资源 "${assetId}" 不存在`, 404, 'SHARED_ASSET_NOT_FOUND');
  }
  const bytes = toBytes(content);
  const hash = putBlob(db, bytes);
  db.prepare('UPDATE shared_assets SET draft_blob_hash = ?, updated_at = ? WHERE id = ?').run(hash, nowIso(), assetId);
  return { assetId, draftBlobHash: hash, sizeBytes: bytes.byteLength };
}

function pushCssIssue(
  issues: GateIssue[],
  ruleId: 'P2_NO_IMPORTANT' | 'P2_NO_ABS_PROJECT_PATH' | 'P2_ASSET_CLOSURE',
  message: string,
  location: string
): void {
  const rule = ATOMIC_RULE_BY_ID.get(ruleId)!;
  issues.push({ ruleId, severity: 'error', stage: 'publish', message, fixHint: rule.fixHint, location });
}

function validateSharedCss(
  db: DatabaseSync,
  asset: SharedAssetRow,
  cssText: string
): { issues: GateIssue[]; deps: SharedAssetDep[] } {
  const issues: GateIssue[] = [];
  const deps: SharedAssetDep[] = [];
  const seenDeps = new Set<string>();
  const inspected = inspectCss(cssText);
  const loc = (line?: number) => (line ? `${asset.logical_path}:${line}` : asset.logical_path);

  if (inspected.parseError) {
    pushCssIssue(issues, 'P2_ASSET_CLOSURE', `CSS syntax error in "${asset.logical_path}": ${inspected.parseError}`, asset.logical_path);
    return { issues, deps };
  }
  for (const decl of inspected.importantDecls) {
    pushCssIssue(issues, 'P2_NO_IMPORTANT', `Shared CSS "${asset.logical_path}" uses forbidden !important on "${decl.prop}"`, loc(decl.line));
  }
  for (const ref of inspected.assetRefs) {
    const target = ref.ref.trim();
    if (!target || /^https?:\/\//i.test(target) || target.startsWith('data:')) continue;
    if (target.startsWith('/project-assets/') || /[?&]v=/.test(target) || target.includes('..')) {
      pushCssIssue(issues, 'P2_NO_ABS_PROJECT_PATH', `Shared CSS "${asset.logical_path}" contains forbidden path "${target}"`, loc(ref.line));
    } else if (target.startsWith('persim:shared/')) {
      const depPath = target.slice('persim:shared/'.length).toLowerCase();
      const depRow = db
        .prepare(`SELECT latest_version FROM shared_assets WHERE project_id = ? AND logical_path = ? AND status = 'active' AND latest_version >= 1`)
        .get(asset.project_id, depPath) as { latest_version: number } | undefined;
      if (!depRow) {
        pushCssIssue(issues, 'P2_ASSET_CLOSURE', `Shared CSS "${asset.logical_path}" references missing or unpublished "${target}"`, loc(ref.line));
      } else if (!seenDeps.has(depPath)) {
        seenDeps.add(depPath);
        deps.push({ logicalPath: depPath, version: depRow.latest_version });
      }
    } else {
      pushCssIssue(issues, 'P2_ASSET_CLOSURE', `Shared CSS "${asset.logical_path}" references unresolvable relative asset "${target}"`, loc(ref.line));
    }
  }
  return { issues, deps };
}

function computeSharedAssetImpact(db: DatabaseSync, projectId: string, logicalPath: string): SharedAssetImpact {
  const draftRows = db
    .prepare(
      `SELECT DISTINCT h.page_id
       FROM page_heads h
       JOIN page_shared_refs r ON r.package_id = h.draft_package_id
       WHERE h.project_id = ? AND r.logical_path = ?
       ORDER BY h.page_id ASC`
    )
    .all(projectId, logicalPath) as Array<{ page_id: string }>;

  const pkgCountRow = db
    .prepare(
      `SELECT COUNT(DISTINCT r.package_id) AS cnt
       FROM page_shared_refs r
       JOIN page_packages p ON p.id = r.package_id
       WHERE p.project_id = ? AND r.logical_path = ?`
    )
    .get(projectId, logicalPath) as { cnt: number } | undefined;

  const affectedDraftPageIds = draftRows.map((r) => r.page_id);
  return {
    affectedDraftPageIds,
    affectedDraftCount: affectedDraftPageIds.length,
    affectedPackageCount: Number(pkgCountRow?.cnt ?? 0),
  };
}

/**
 * Publishes the current draft of a shared asset as the next sequential immutable version.
 * Enforces CSS `!important` and asset closure gates, records `deps_json` and `impact_json`.
 */
export function publishSharedAsset(
  db: DatabaseSync,
  assetId: string,
  actor: string,
  opts?: { note?: string }
): { version: number; blobHash: string; deps: SharedAssetDep[]; impact: SharedAssetImpact } {
  if (!db.isTransaction) {
    return runTransaction(db, () => publishSharedAsset(db, assetId, actor, opts));
  }

  const asset = db.prepare('SELECT * FROM shared_assets WHERE id = ?').get(assetId) as SharedAssetRow | undefined;
  if (!asset) {
    throw new SharedAssetError(`共享资源 "${assetId}" 不存在`, 404, 'SHARED_ASSET_NOT_FOUND');
  }
  if (FORBIDDEN_SHARED_EXT_RE.test(asset.logical_path)) {
    throw new SharedAssetError(`共享资源不允许发布 HTML 文件路径："${asset.logical_path}"`, 400, 'FORBIDDEN_LOGICAL_PATH');
  }
  if (!asset.draft_blob_hash) {
    throw new SharedAssetError(`共享资源 "${asset.logical_path}" 暂无可发布的草稿`, 400, 'NO_DRAFT');
  }

  const bytes = readBlob(db, asset.draft_blob_hash);
  if (!bytes) {
    throw new SharedAssetError(`草稿内容块 "${asset.draft_blob_hash}" 缺失`, 500, 'BLOB_MISSING');
  }

  let deps: SharedAssetDep[] = [];
  if (asset.kind === 'css') {
    const cssText = new TextDecoder().decode(bytes);
    const check = validateSharedCss(db, asset, cssText);
    if (check.issues.length > 0) {
      throw new SharedAssetError(
        check.issues[0]!.message,
        422,
        'SHARED_ASSET_GATE_FAILED',
        check.issues
      );
    }
    deps = check.deps;
  }

  const impact = computeSharedAssetImpact(db, asset.project_id, asset.logical_path);
  const nextVersion = asset.latest_version + 1;
  const now = nowIso();

  db.prepare(
    `INSERT INTO shared_asset_versions (
       asset_id, version, blob_hash, deps_json, impact_json, note, published_by, published_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    asset.id,
    nextVersion,
    asset.draft_blob_hash,
    JSON.stringify(deps),
    JSON.stringify(impact),
    opts?.note ?? '',
    actor,
    now
  );

  db.prepare('UPDATE shared_assets SET latest_version = ?, updated_at = ? WHERE id = ?').run(
    nextVersion,
    now,
    asset.id
  );

  return {
    version: nextVersion,
    blobHash: asset.draft_blob_hash,
    deps,
    impact,
  };
}

/** Resolves a published shared asset by project, logical path, and version ('latest' or positive integer). */
export function resolveSharedAsset(
  db: DatabaseSync,
  projectId: string,
  logicalPath: string,
  version: number | 'latest' = 'latest'
): ResolvedSharedAsset | null {
  const normalized = logicalPath.trim().toLowerCase();
  const asset = db
    .prepare('SELECT * FROM shared_assets WHERE project_id = ? AND logical_path = ?')
    .get(projectId, normalized) as SharedAssetRow | undefined;
  if (!asset) return null;

  const targetVersion = version === 'latest' ? asset.latest_version : version;
  if (!Number.isInteger(targetVersion) || targetVersion < 1) return null;
  if (version === 'latest' && asset.status !== 'active') return null;

  const verRow = db
    .prepare('SELECT * FROM shared_asset_versions WHERE asset_id = ? AND version = ?')
    .get(asset.id, targetVersion) as SharedAssetVersionRow | undefined;
  if (!verRow) return null;

  const bytes = readBlob(db, verRow.blob_hash);
  if (!bytes) return null;

  let deps: SharedAssetDep[] = [];
  try {
    const parsed = JSON.parse(verRow.deps_json);
    if (Array.isArray(parsed)) deps = parsed as SharedAssetDep[];
  } catch {
    deps = [];
  }

  return {
    asset,
    version: verRow.version,
    blobHash: verRow.blob_hash,
    bytes,
    mime: mimeForSharedAsset(asset.logical_path, asset.kind),
    deps,
  };
}

export interface PublishedSharedSummary {
  logicalPath: string;
  kind: SharedAssetKind;
  latestVersion: number;
  blobHash: string;
}

/** Lists all active, published shared assets for a project (used by gate & prepare). */
export function listPublishedSharedAssets(db: DatabaseSync, projectId: string): PublishedSharedSummary[] {
  const rows = db
    .prepare(
      `SELECT a.logical_path, a.kind, a.latest_version, v.blob_hash
       FROM shared_assets a
       JOIN shared_asset_versions v
         ON v.asset_id = a.id AND v.version = a.latest_version
       WHERE a.project_id = ? AND a.status = 'active' AND a.latest_version >= 1
       ORDER BY a.logical_path ASC`
    )
    .all(projectId) as Array<{
    logical_path: string;
    kind: SharedAssetKind;
    latest_version: number;
    blob_hash: string;
  }>;

  return rows.map((r) => ({
    logicalPath: r.logical_path,
    kind: r.kind,
    latestVersion: r.latest_version,
    blobHash: r.blob_hash,
  }));
}
