import type { ReviewFlowCatalog } from '../flows/review-projection.js';
import type { FlowRuleRow } from '../page-graph/flow-rules.js';
import type { scanPageMarkupEdges } from '../page-graph/link-scan.js';
import type { PageLinkDbRow } from '../page-graph/page-graph-types.js';
import type { listProjectVersionsWithBindings } from '../versions/version-query.js';

import type { DatabaseSync } from 'node:sqlite';
import { BoundedCache } from '../../utils/bounded-cache.js';
import { isReviewAssetPath } from '../../utils/assets-root.js';
import { CommandError } from '../../utils/command.js';

export type Row = Record<string, unknown>;

/** Both developer and print handoffs accept a requirement ID or code, case-insensitively. */
export function matchRequirement(rows: Row[], idOrCode: string): Row | undefined {
  const key = idOrCode.toLowerCase();
  return rows.find(row => String(row.id).toLowerCase() === key || String(row.code).toLowerCase() === key);
}
export type SnapshotItem = {
  id: string;
  projectId?: string;
  project_id?: string;
  code: string;
  title: string;
  contentHash: string;
  acceptanceHash?: string;
  entryFile?: string;
  entry_file?: string;
  bundleHash?: string;
  packageId?: string | null;
  requirementId?: string;
  requirement_id?: string;
  endpointId?: string | null;
  endpoint_id?: string | null;
  status?: string;
  priority?: string;
  docMode?: 'prd' | 'quick_spec' | string;
  doc_mode?: string;
  summary?: string;
  prdScore?: number | null;
  prd_score?: number | null;
  baseCode?: string;
  base_code?: string;
  versionNum?: number;
  version_num?: number;
  legacyCode?: string;
  legacy_code?: string;
  changeRole?: string;
  change_role?: string;
  changeNote?: string;
  change_note?: string;
  specMd?: string;
  spec_md?: string;
  isReusable?: boolean | number;
  is_reusable?: boolean | number;
  menuPath?: string;
  menu_path?: string;
  canonicalKey?: string;
  canonical_key?: string;
  sourcePageId?: string | null;
  source_page_id?: string | null;
  entries?: Array<{ code: string; title: string; file: string }>;
  sortOrder?: number;
  sort_order?: number;
  confirmedVersion: number;
  confirmed_version?: number;
  confirmedAt?: string | null;
  confirmed_at?: string | null;
  reviewStatus: string;
  review_status?: string;
  updatedAt: string;
  updated_at?: string;
};

export interface RequirementPageRefRow {
  id: string;
  project_id: string;
  requirement_id: string;
  page_id: string;
  role: string;
  note: string;
  sort_order: number;
  created_at: string;
}

export type FrozenCatalog = {
  storyboard?: ReviewFlowCatalog;
  requirementPageRefs?: RequirementPageRefRow[];
  flowRules?: FlowRuleRow[];
  pageNotifications?: Row[];
  pageLinks?: PageLinkDbRow[];
  fallbackLinks?: ReturnType<typeof scanPageMarkupEdges>;
  pages: Row[];
  requirements: Row[];
  endpoints: Row[];
  versions: ReturnType<typeof listProjectVersionsWithBindings>;
  themes: Record<string, string>;
  /** v2.15: project name frozen for identity slots (endpoint name / logo come from `endpoints`). */
  projectName?: string;
  /** v2.15: library runtime per endpoint, frozen with the release. */
  runtimes?: Record<string, string>;
};

export interface Manifest {
  capturedAt: string;
  confirmedOnly?: boolean;
  sharedAssetHash?: string;
  sharedAssetPins?: Record<string, { version: number; hash?: string }>;
  /** Project-level files read from disk at publish time (listed once, not per page). */
  sharedPaths?: string[];
  pages: SnapshotItem[];
  requirements: SnapshotItem[];
  catalog?: FrozenCatalog;
}

export interface Snapshot {
  id: string;
  manifest: Manifest;
  versionLabel: string;
  activatedAt: string;
  note: string;
}

function mapManifestItemToRow(item: SnapshotItem, kind: 'pages' | 'requirements'): Row {
  if (kind === 'requirements') {
    const rawPrdScore = item.prdScore !== undefined ? item.prdScore : item.prd_score;
    return {
      id: item.id,
      project_id: item.projectId ?? item.project_id,
      endpoint_id: item.endpointId !== undefined ? item.endpointId : (item.endpoint_id ?? null),
      code: item.code,
      title: item.title,
      status: item.status ?? 'confirmed',
      priority: item.priority ?? 'p1',
      doc_mode:
        item.docMode === 'quick_spec' || item.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
      summary: item.summary ?? '',
      prd_score: rawPrdScore === null || rawPrdScore === undefined ? null : Number(rawPrdScore),
      confirmed_version: Number(item.confirmedVersion ?? item.confirmed_version ?? 0),
      confirmed_at: item.confirmedAt !== undefined ? item.confirmedAt : (item.confirmed_at ?? null),
      review_status: item.reviewStatus ?? item.review_status ?? 'ready',
      updated_at: item.updatedAt ?? item.updated_at ?? ''
    };
  }

  const rawReusable = item.isReusable !== undefined ? item.isReusable : item.is_reusable;
  return {
    id: item.id,
    project_id: item.projectId ?? item.project_id,
    requirement_id: item.requirementId ?? item.requirement_id ?? '',
    endpoint_id: item.endpointId !== undefined ? item.endpointId : (item.endpoint_id ?? null),
    code: item.code,
    base_code: item.baseCode ?? item.base_code ?? '',
    version_num: Number(item.versionNum ?? item.version_num ?? 1),
    legacy_code: item.legacyCode ?? item.legacy_code ?? '',
    change_role: item.changeRole ?? item.change_role ?? 'new',
    change_note: item.changeNote ?? item.change_note ?? '',
    spec_md: item.specMd ?? item.spec_md ?? '',
    is_reusable: rawReusable ? 1 : 0,
    title: item.title,
    entry_file: item.entryFile ?? item.entry_file ?? 'index.html',
    menu_path: item.menuPath ?? item.menu_path ?? '',
    canonical_key: item.canonicalKey ?? item.canonical_key ?? '',
    source_page_id:
      item.sourcePageId !== undefined ? item.sourcePageId : (item.source_page_id ?? null),
    entries: Array.isArray(item.entries) ? item.entries : [],
    sort_order: Number(item.sortOrder ?? item.sort_order ?? 0),
    confirmed_version: Number(item.confirmedVersion ?? item.confirmed_version ?? 0),
    confirmed_at: item.confirmedAt !== undefined ? item.confirmedAt : (item.confirmed_at ?? null),
    review_status: item.reviewStatus ?? item.review_status ?? 'ready',
    updated_at: item.updatedAt ?? item.updated_at ?? ''
  };
}

/**
 * Frozen rows of one kind. `onlyRequirementId` (pages only) keeps just that requirement's pages
 * and skips mapping/merging every other page (v2.17: single-requirement spec pack export).
 */
export function snapshotRows(
  snapshot: Pick<Snapshot, 'manifest'>,
  kind: 'pages' | 'requirements',
  onlyRequirementId?: string
): Row[] {
  const allItems = Array.isArray(snapshot.manifest[kind]) ? snapshot.manifest[kind] : [];
  const itemRequirementId = (item: SnapshotItem) => String(item.requirementId ?? item.requirement_id ?? '');
  const manifestItems = onlyRequirementId === undefined
    ? allItems
    : allItems.filter(item => itemRequirementId(item) === onlyRequirementId);
  const allCatalogRows = snapshot.manifest.catalog?.[kind];
  if (!allCatalogRows) {
    return manifestItems.map(item => mapManifestItemToRow(item, kind));
  }
  const itemById = new Map(manifestItems.map(item => [String(item.id), item]));
  const catalogRows = onlyRequirementId === undefined
    ? allCatalogRows
    : allCatalogRows.filter(row => row.requirement_id == null
        ? itemById.has(String(row.id))
        : String(row.requirement_id) === onlyRequirementId);
  return catalogRows.map(row => {
    const fallbackItem = itemById.get(String(row.id));
    if (!fallbackItem) return row;
    const mappedFallback = mapManifestItemToRow(fallbackItem, kind);
    const merged: Row = { ...mappedFallback, ...row };
    if (kind === 'pages' && !Array.isArray(merged.entries)) {
      merged.entries = Array.isArray(fallbackItem.entries) ? fallbackItem.entries : [];
    }
    return merged;
  });
}

/** Parsed manifests of active snapshots, per database connection and project. */
const activeManifests = new WeakMap<DatabaseSync, BoundedCache<string, Manifest>>();

/** The project's active review snapshot, or undefined when none is active. */
export function activeReviewSnapshot(db: DatabaseSync, projectId: string): Snapshot | undefined {
  let manifests = activeManifests.get(db);
  if (!manifests) activeManifests.set(db, (manifests = new BoundedCache({ maxEntries: 16 })));
  const row = db
    .prepare(
      "SELECT id,version_label,activated_at,note,manifest_rev FROM review_snapshots WHERE project_id=? AND status='active'"
    )
    .get(projectId);
  if (!row) {
    manifests.delete(projectId);
    return undefined;
  }
  const id = String(row.id);
  const manifest = manifests.getOrLoad(projectId, id + ':' + Number(row.manifest_rev), () => {
    const data = db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(id);
    return JSON.parse(String(data?.manifest_json)) as Manifest;
  });
  return {
    id, manifest,
    versionLabel: String(row.version_label),
    activatedAt: String(row.activated_at),
    note: String(row.note ?? '')
  };
}

export function liveRequirementPageRefs(db: DatabaseSync, projectId: string): RequirementPageRefRow[] {
  return db
    .prepare(
      `SELECT id, project_id, requirement_id, page_id, role, note, sort_order, created_at
       FROM requirement_page_refs ref
       WHERE project_id = ?
         AND EXISTS (SELECT 1 FROM requirements r WHERE r.id=ref.requirement_id AND r.project_id=ref.project_id AND r.deleted_at IS NULL)
         AND EXISTS (SELECT 1 FROM pages p WHERE p.id=ref.page_id AND p.project_id=ref.project_id AND p.deleted_at IS NULL)
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(projectId) as unknown as RequirementPageRefRow[];
}

// Each project's active release can serve hundreds of subrequests. Its catalog is immutable.
export function snapshotFile(db: DatabaseSync, id: string, path: string): Buffer | undefined {
  if (path.startsWith('assets/') && !isReviewAssetPath(path.slice('assets/'.length))) return undefined;
  const row = db
    .prepare(
      `SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash
    WHERE f.snapshot_id=? AND f.path=?`
    )
    .get(id, path);
  return row ? Buffer.from(row.bytes as Uint8Array) : undefined;
}

/** The confirmed PRD text frozen with the snapshot (snapshots from v2.18.2 on); null if not frozen. */
export function snapshotConfirmedPrd(db: DatabaseSync, snap: Snapshot, requirementId: string): string | null {
  if (!snap.manifest.catalog) return null;
  return snapshotFile(db, snap.id, `documents/requirements-confirmed/${requirementId}`)?.toString() ?? null;
}

export function snapshotDocument(
  db: DatabaseSync,
  projectId: string,
  snap: Snapshot,
  kind: 'pages' | 'requirements',
  id: string
): string {
  if (snap.manifest.catalog) return snapshotFile(db, snap.id, `documents/${kind}/${id}`)?.toString() ?? '';
  // Legacy manifests retained hashes, not bundles. Only return verifiable original text.
  const item = snap.manifest[kind].find((entry) => entry.id === id);
  if (!item?.contentHash) return '';
  const type = kind === 'pages' ? 'page_html' : 'requirement_prd';
  const args = [projectId, type, id, item.contentHash];
  const row = db
    .prepare(
      `SELECT content FROM milestones WHERE project_id=? AND entity_type=? AND entity_id=? AND content_hash=?
    UNION ALL SELECT content FROM working_drafts WHERE project_id=? AND entity_type=? AND entity_id=? AND content_hash=? LIMIT 1`
    )
    .get(...args, ...args);
  if (!row)
    throw new CommandError('旧快照的原始内容已不可验证，请重新发布完整快照', 409);
  return String(row.content);
}

// Leave fragment-only and application navigation links under the existing review bridge.
export function pinAssetUrls(text: string, slug: string, id: string, htmlBase = false): string {
  const prefix = '/project-assets/' + slug + '/';
  const pinned = text.replaceAll(prefix, prefix + '__review/' + id + '/');
  if (!htmlBase) return pinned;
  const base = '<base href="./__review/' + encodeURIComponent(id) + '/">';
  return /<head[^>]*>/i.test(pinned) ? pinned.replace(/<head[^>]*>/i, (tag) => tag + base) : base + pinned;
}
