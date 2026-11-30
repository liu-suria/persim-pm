import { resolveActiveProject } from '../../utils/primitives.js';
/** Review snapshot manifests: build the current manifest, diff two manifests, list-item mapping. */
import type { UnconfirmedReleaseItem } from '@persim/shared';
import { parseJsonOr } from '../../utils/json.js';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso, sha256 } from '../../utils/ids.js';

export interface SnapshotRow {
  id: string;
  project_id: string;
  version_label: string;
  note: string;
  status: 'candidate' | 'active' | 'archived';
  requirement_count: number | null;
  page_count: number | null;
  list_diff_json: string | null;
  manifest_json: string;
  diff_summary_json: string;
  created_by: string;
  created_at: string;
  activated_at: string | null;
}

export interface SnapshotRequirementItem {
  id: string;
  projectId?: string;
  endpointId?: string | null;
  endpointIds?: string[];
  code: string;
  title: string;
  status: string;
  reviewStatus: string;
  priority?: string;
  docMode?: 'prd' | 'quick_spec';
  summary?: string;
  prdScore?: number | null;
  confirmedVersion: number;
  confirmedAt?: string | null;
  contentHash: string;
  acceptanceHash?: string;
  updatedAt: string;
}

export interface SnapshotPageItem {
  id: string;
  projectId?: string;
  requirementId: string;
  endpointId: string | null;
  code: string;
  endpointName?: string;
  baseCode?: string;
  versionNum?: number;
  legacyCode?: string;
  changeRole?: string;
  changeNote?: string;
  specMd?: string;
  isReusable?: boolean;
  title: string;
  entryFile?: string;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  entries?: Array<{ code: string; title: string; file: string }>;
  sortOrder?: number;
  reviewStatus: string;
  confirmedVersion: number;
  confirmedAt?: string | null;
  contentHash: string;
  bundleHash?: string;
  /** v2.13.3: hash of the page's own flow rules, outgoing links and notifications (absent in older releases). */
  relationsHash?: string;
  /** v2.13.4: normalised structured 改版要点 (also compared against older releases' frozen catalog). */
  changeItemsJson?: string;
  updatedAt: string;
}

export interface SnapshotManifest {
  capturedAt: string;
  sharedAssetHash?: string;
  endpointStyleHashes?: Record<string, string>;
  requirements: SnapshotRequirementItem[];
  pages: SnapshotPageItem[];
}

export interface DiffRequirementEntry {
  id: string;
  code: string;
  title: string;
  confirmedVersion: number;
  previousVersion?: number;
  previousTitle?: string;
}

export interface DiffPageEntry {
  id: string;
  requirementId: string;
  code: string;
  title: string;
  confirmedVersion: number;
  previousVersion?: number;
  previousTitle?: string;
  /** Only the page's jump rules / links / notifications changed (content and version unchanged). */
  relationsOnly?: boolean;
  placementChanges?: string[];
}

export interface SnapshotDiffSummary {
  incomparablePages?: Array<{ id: string; fields: string[] }>;
  sharedAssetsChanged?: boolean;
  changedEndpointStyles?: string[];
  baseSnapshotId: string | null;
  baseVersionLabel: string | null;
  addedRequirements: DiffRequirementEntry[];
  changedRequirements: DiffRequirementEntry[];
  removedRequirements: DiffRequirementEntry[];
  addedPages: DiffPageEntry[];
  changedPages: DiffPageEntry[];
  removedPages: DiffPageEntry[];
}

export interface VerdictRow {
  id: string;
  project_id: string;
  snapshot_id: string | null;
  target_type: string;
  target_id: string | null;
  verdict: 'approved' | 'changes_requested';
  note: string;
  reviewer_id: string | null;
  handling_status: 'unhandled' | 'handled' | 'converted' | 'superseded';
  work_order_id: string | null;
  author_name: string;
  author_role: string;
  created_at: string;
}

export const safeParseJson = parseJsonOr;

export function resolveProject(db: DatabaseSync, idOrSlug: string): { id: string; slug: string; name: string; review_rev: number } | undefined {
  const project = resolveActiveProject(db, idOrSlug);
  return project ? { id: project.id, slug: project.slug, name: project.name, review_rev: project.review_rev } : undefined;
}

/**
 * Per-page fingerprint of what the formal site shows around a page besides its content: the rules it owns,
 * its outgoing links and its notifications. Timestamps are left out so only real edits count.
 */
function normaliseChangeItems(raw: unknown): string {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw ?? [];
    return JSON.stringify(Array.isArray(parsed) ? parsed : []);
  } catch {
    return '[]';
  }
}

/** Change items as a release saw them: from its manifest, else from its frozen catalog page row. */
function previousChangeItems(previous: SnapshotManifest, page: SnapshotPageItem): string | undefined {
  if (page.changeItemsJson !== undefined) return page.changeItemsJson;
  const catalog = (previous as unknown as { catalog?: { pages?: Array<Record<string, unknown>> } }).catalog;
  const row = catalog?.pages?.find(r => String(r.id) === page.id);
  return row && 'change_items_json' in row ? normaliseChangeItems(row.change_items_json) : undefined;
}

function pageRelationHashes(db: DatabaseSync, projectId: string): Map<string, string> {
  const buckets = new Map<string, unknown[]>();
  const add = (pageId: unknown, kind: string, row: Record<string, unknown>) => {
    if (!pageId) return;
    const { created_at: _c, updated_at: _u, ...rest } = row;
    const list = buckets.get(String(pageId)) ?? [];
    list.push([kind, rest]);
    buckets.set(String(pageId), list);
  };
  const safeAll = (sql: string) => {
    try {
      return db.prepare(sql).all(projectId) as Array<Record<string, unknown>>;
    } catch {
      return [];
    }
  };
  for (const r of safeAll('SELECT * FROM page_flow_rules WHERE project_id=? ORDER BY id')) add(r.page_id, 'rule', r);
  // Links are rebuilt by the HTML scanner on every save and get new ids; fingerprint them by what they say,
  // in a stable order, so re-saving unchanged HTML is not reported as a change.
  const links = safeAll("SELECT * FROM page_links WHERE project_id=? AND origin!='auto_scan'")
    .map(({ id: _id, ...rest }) => rest)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  for (const l of links) add(l.source_page_id, 'link', l);
  for (const n of safeAll('SELECT * FROM page_notifications WHERE project_id=? ORDER BY id')) add(n.page_id, 'notice', n);
  // v2.13.4: structured 改版要点 count too (only when present, so pages without them keep their old hash).
  for (const p of safeAll("SELECT id, change_items_json FROM pages WHERE project_id=? AND change_items_json IS NOT NULL AND change_items_json NOT IN ('', '[]') ORDER BY id")) {
    add(p.id, 'items', { items: p.change_items_json });
  }
  const out = new Map<string, string>();
  for (const [pageId, list] of buckets) out.set(pageId, sha256(JSON.stringify(list)));
  return out;
}

export function buildCurrentManifest(
  db: DatabaseSync,
  projectId: string
): SnapshotManifest {
  const relationHashes = pageRelationHashes(db, projectId);
  const reqRows = db
    .prepare(
      `SELECT id, project_id, endpoint_id, endpoint_ids_json, code, title, status, review_status,
              priority, doc_mode, summary, prd_score, confirmed_version, confirmed_at, updated_at
       FROM requirements
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY code ASC, created_at ASC`
    )
    .all(projectId) as Array<{
    id: string;
    project_id: string;
    endpoint_id: string | null;
    endpoint_ids_json: string;
    code: string;
    title: string;
    status: string;
    review_status: string;
    priority: string | null;
    doc_mode: string | null;
    summary: string | null;
    prd_score: number | null;
    confirmed_version: number;
    confirmed_at: string | null;
    updated_at: string;
  }>;

  const pageRows = db
    .prepare(
      `SELECT id, project_id, requirement_id, endpoint_id, code,
              base_code, version_num, legacy_code, change_role, change_note, change_items_json, spec_md,
              is_reusable, title, entry_file, menu_path, canonical_key, source_page_id,
              sort_order, review_status, confirmed_version, confirmed_at, updated_at
       FROM pages
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, code ASC, created_at ASC`
    )
    .all(projectId) as Array<{
    id: string;
    project_id: string;
    requirement_id: string;
    endpoint_id: string | null;
    code: string;
    base_code: string | null;
    version_num: number | null;
    legacy_code: string | null;
    change_role: string | null;
    change_note: string | null;
    change_items_json?: string | null;
    spec_md: string | null;
    is_reusable: number | null;
    title: string;
    entry_file: string;
    menu_path: string | null;
    canonical_key: string | null;
    source_page_id: string | null;
    sort_order: number | null;
    review_status: string;
    confirmed_version: number;
    confirmed_at: string | null;
    updated_at: string;
  }>;

  const requirements: SnapshotRequirementItem[] = reqRows.map(r => {
    return {
      id: r.id,
      projectId: r.project_id,
      endpointId: r.endpoint_id,
      endpointIds: safeParseJson<string[]>(r.endpoint_ids_json, []),
      code: r.code,
      title: r.title,
      status: r.status,
      reviewStatus: r.review_status || 'ready',
      priority: r.priority || 'p1',
      docMode: r.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
      summary: r.summary ?? '',
      prdScore: r.prd_score === null || r.prd_score === undefined ? null : Number(r.prd_score),
      confirmedVersion: Number(r.confirmed_version ?? 0),
      confirmedAt: r.confirmed_at ?? null,
      contentHash: '',
      updatedAt: r.updated_at
    };
  });

  const endpointNames = new Map(db.prepare('SELECT id, name FROM endpoints WHERE project_id=?').all(projectId)
    .map(row => [String(row.id), String(row.name)]));
  const pages: SnapshotPageItem[] = pageRows.map(p => {
    return {
      id: p.id,
      projectId: p.project_id,
      requirementId: p.requirement_id,
      endpointId: p.endpoint_id,
      endpointName: endpointNames.get(p.endpoint_id ?? ''),
      code: p.code,
      baseCode: String(p.base_code ?? '').trim(),
      versionNum: Number(p.version_num ?? 1),
      legacyCode: String(p.legacy_code ?? '').trim(),
      changeRole:
        p.change_role === 'modified' || p.change_role === 'context'
          ? String(p.change_role)
          : 'new',
      changeNote: String(p.change_note ?? '').trim(),
      specMd: String(p.spec_md ?? '').trim(),
      isReusable: Boolean(p.is_reusable),
      title: p.title,
      entryFile: p.entry_file || 'index.html',
      menuPath: String(p.menu_path ?? '').trim(),
      canonicalKey: String(p.canonical_key ?? '').trim(),
      sourcePageId: p.source_page_id ? String(p.source_page_id) : null,
      entries: [],
      sortOrder: Number(p.sort_order ?? 0),
      reviewStatus: p.review_status || 'ready',
      confirmedVersion: Number(p.confirmed_version ?? 0),
      confirmedAt: p.confirmed_at ?? null,
      contentHash: '',
      relationsHash: relationHashes.get(String(p.id)) ?? sha256('[]'),
      changeItemsJson: normaliseChangeItems(p.change_items_json),
      updatedAt: p.updated_at
    };
  });

  return {
    capturedAt: nowIso(),
    requirements,
    pages
  };
}

export function endpointStyleHashes(styles: {themes: Record<string, string>; runtimes?: Record<string, string>}) {
  return Object.fromEntries(Object.entries(styles.themes).map(([id, css]) =>
    [id, sha256(JSON.stringify([css, styles.runtimes?.[id] ?? '']))]));
}

export function diffManifests(
  current: SnapshotManifest,
  previous: SnapshotManifest | null,
  baseSnapshot: { id: string; versionLabel: string } | null
): SnapshotDiffSummary {
  if (!previous) {
    return {
      baseSnapshotId: null,
      baseVersionLabel: null,
      addedRequirements: current.requirements.map(r => ({
        id: r.id,
        code: r.code,
        title: r.title,
        confirmedVersion: r.confirmedVersion
      })),
      changedRequirements: [],
      removedRequirements: [],
      addedPages: current.pages.map(p => ({
        id: p.id,
        requirementId: p.requirementId,
        code: p.code,
        title: p.title,
        confirmedVersion: p.confirmedVersion
      })),
      changedPages: [],
      removedPages: []
    };
  }

  // Older releases already froze endpoint_ids_json in their catalog before the manifest compared it.
  const catalog = (previous as SnapshotManifest & {catalog?: {
    requirements?: Array<Record<string, unknown>>;
    themes?: Record<string, string>; runtimes?: Record<string, string>;
  }}).catalog;
  const frozenBindings = new Map(catalog?.requirements?.map(row => [String(row.id),
    typeof row.endpoint_ids_json === 'string' ? safeParseJson<string[]>(row.endpoint_ids_json, []) : undefined]));
  const prevReqMap = new Map(previous.requirements.map(r => [r.id, r]));
  const currReqMap = new Map(current.requirements.map(r => [r.id, r]));

  const addedRequirements: DiffRequirementEntry[] = [];
  const changedRequirements: DiffRequirementEntry[] = [];
  const removedRequirements: DiffRequirementEntry[] = [];

  for (const r of current.requirements) {
    const prev = prevReqMap.get(r.id);
    const previousEndpoints = prev?.endpointIds ?? frozenBindings.get(r.id);
    if (!prev) {
      addedRequirements.push({
        id: r.id,
        code: r.code,
        title: r.title,
        confirmedVersion: r.confirmedVersion
      });
    } else if (
      prev.confirmedVersion !== r.confirmedVersion ||
      prev.contentHash !== r.contentHash ||
      (prev.acceptanceHash !== undefined && prev.acceptanceHash !== r.acceptanceHash) ||
      (prev.endpointId !== undefined && prev.endpointId !== r.endpointId) ||
      (previousEndpoints !== undefined && r.endpointIds !== undefined && JSON.stringify(previousEndpoints) !== JSON.stringify(r.endpointIds)) ||
      prev.title !== r.title ||
      prev.code !== r.code ||
      (prev.docMode !== undefined && prev.docMode !== r.docMode) ||
      (prev.priority !== undefined && prev.priority !== r.priority) ||
      (prev.summary !== undefined && prev.summary !== r.summary)
    ) {
      changedRequirements.push({
        id: r.id,
        code: r.code,
        title: r.title,
        confirmedVersion: r.confirmedVersion,
        previousVersion: prev.confirmedVersion,
        previousTitle: prev.title
      });
    }
  }
  for (const prev of previous.requirements) {
    if (!currReqMap.has(prev.id)) {
      removedRequirements.push({
        id: prev.id,
        code: prev.code,
        title: prev.title,
        confirmedVersion: prev.confirmedVersion
      });
    }
  }

  const prevPageMap = new Map(previous.pages.map(p => [p.id, p]));
  const currPageMap = new Map(current.pages.map(p => [p.id, p]));

  const addedPages: DiffPageEntry[] = [];
  const changedPages: DiffPageEntry[] = [];
  const removedPages: DiffPageEntry[] = [];

  const itemsChangedSince = (prev: SnapshotPageItem) => {
    const before = previousChangeItems(previous, prev);
    const now = currPageMap.get(prev.id)?.changeItemsJson;
    return before !== undefined && now !== undefined && before !== now;
  };
  const incomparablePages: NonNullable<SnapshotDiffSummary['incomparablePages']> = [];
  for (const p of current.pages) {
    const prev = prevPageMap.get(p.id);
    const item = { id: p.id, requirementId: p.requirementId, code: p.code, title: p.title, confirmedVersion: p.confirmedVersion };
    if (!prev) {
      addedPages.push(item);
      continue;
    }
    const unknown: string[] = [];
    const placementChanges: string[] = [];
    const describe = {
      endpointId: p.endpointId ? '移动到' + (p.endpointName || p.endpointId) : '移至未分配端',
      entryFile: '入口文件调整为 ' + p.entryFile,
      entries: '分屏入口调整',
      menuPath: '菜单入口调整为 ' + (p.menuPath || '未设置'),
      sortOrder: '顺序调整',
      requirementId: '所属需求调整为 ' + (currReqMap.get(p.requirementId)?.title || p.requirementId)
    };
    const changed = (field: keyof SnapshotPageItem) => {
      if (prev[field] === undefined || p[field] === undefined) {
        if (prev[field] !== p[field]) unknown.push(field);
        return false;
      }
      if (field === 'entries') {
        const screens = (page: SnapshotPageItem) => page.entries?.map(e => [e.file, e.code, e.title]);
        return JSON.stringify(screens(prev)) !== JSON.stringify(screens(p));
      }
      return prev[field] !== p[field];
    };
    for (const field of Object.keys(describe) as Array<keyof typeof describe>) {
      if (changed(field)) placementChanges.push(describe[field]);
    }
    const contentFields = ['confirmedVersion', 'contentHash', 'bundleHash', 'title', 'code', 'specMd', 'changeRole', 'changeNote'] as const;
    const contentChanged = contentFields.filter(changed).length > 0;
    const relationsChanged = prev.relationsHash === undefined ? itemsChangedSince(prev) : changed('relationsHash');
    if (unknown.length) incomparablePages.push({ id: p.id, fields: unknown });
    if (contentChanged || relationsChanged || placementChanges.length) {
      changedPages.push({
        ...item,
        ...(placementChanges.length ? { placementChanges } : {}),
        ...(!contentChanged && !placementChanges.length ? { relationsOnly: true } : {}),
        previousVersion: prev.confirmedVersion,
        previousTitle: prev.title
      });
    }
  }
  for (const prev of previous.pages) {
    if (!currPageMap.has(prev.id)) {
      removedPages.push({
        id: prev.id,
        requirementId: prev.requirementId,
        code: prev.code,
        title: prev.title,
        confirmedVersion: prev.confirmedVersion
      });
    }
  }

  const beforeStyles = previous.endpointStyleHashes ?? (catalog?.themes
    ? endpointStyleHashes({ themes: catalog.themes, runtimes: catalog.runtimes }) : undefined);
  const currentStyles = current.endpointStyleHashes;
  const changedEndpointStyles = beforeStyles && currentStyles
    ? [...new Set([...Object.keys(beforeStyles), ...Object.keys(currentStyles)])].filter(id => beforeStyles[id] !== currentStyles[id])
    : [];
  return {
    changedEndpointStyles,
    baseSnapshotId: baseSnapshot?.id ?? null,
    baseVersionLabel: baseSnapshot?.versionLabel ?? null,
    incomparablePages,
    sharedAssetsChanged: previous.sharedAssetHash !== undefined && previous.sharedAssetHash !== current.sharedAssetHash,
    addedRequirements,
    changedRequirements,
    removedRequirements,
    addedPages,
    changedPages,
    removedPages
  };
}

export const snapshotListColumns = 'id, project_id, version_label, note, status, requirement_count, page_count, list_diff_json, created_by, created_at, activated_at';
export type SnapshotListRow = Omit<SnapshotRow, 'manifest_json' | 'diff_summary_json'>;

export function mapSnapshotListItem(row: SnapshotListRow, fullDiff?: Record<string, unknown>) {
  const requirementCount = row.requirement_count ?? 0;
  const pageCount = row.page_count ?? 0;
  const {excludedUnconfirmed, ...listDiff} = safeParseJson<Record<string, unknown>>(row.list_diff_json ?? '{}', {});
  return {
    id: row.id,
    projectId: row.project_id,
    versionLabel: row.version_label,
    note: row.note,
    status: row.status,
    diffSummary: fullDiff ?? listDiff,
    ...(Array.isArray(excludedUnconfirmed) ? {excludedUnconfirmed: excludedUnconfirmed as UnconfirmedReleaseItem[]} : {}),
    requirementCount,
    pageCount,
    createdBy: row.created_by,
    createdAt: row.created_at,
    activatedAt: row.activated_at
  };
}
