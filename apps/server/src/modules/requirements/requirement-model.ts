import { loadPageEntries } from '../review/helpers.js';
import type { FastifyInstance } from 'fastify';
import type {
  PageChangeRole,
  PageItem,
  RequirementItem,
  RequirementStatus
} from '@persim/shared';

export const LIFECYCLE_TO_REVIEW_STATUS: Record<RequirementStatus, string> = {
  idea: 'draft',
  draft: 'organizing',
  in_review: 'organizing',
  confirmed: 'ready',
  in_dev: 'in_progress',
  shipped: 'done',
  archived: 'deprecated'
};

export interface RequirementRow {
  id: string;
  project_id: string;
  endpoint_id: string | null;
  endpoint_ids_json?: string;
  code: string;
  title: string;
  status: RequirementStatus;
  review_status?: string;
  priority: 'p0' | 'p1' | 'p2';
  doc_mode?: 'prd' | 'quick_spec';
  jtbd_json: string | null;
  summary: string;
  confirmed_version: number;
  confirmed_at: string | null;
  prd_score: number | null;
  pinned?: number;
  updated_at: string;
  has_current_draft: number;
  has_previous_draft: number;
  page_count: number;
}

export interface PageRow {
  id: string;
  project_id: string;
  requirement_id: string;
  endpoint_id: string | null;
  code: string;
  title: string;
  entry_file: string;
  sort_order?: number;
  is_reusable?: number;
  menu_path?: string;
  canonical_key?: string;
  source_page_id?: string | null;
  base_code?: string;
  version_num?: number;
  legacy_code?: string;
  change_role?: PageChangeRole;
  change_note?: string;
  change_items_json?: string;
  spec_md?: string;
  confirmed_version: number;
  confirmed_at: string | null;
  updated_at: string;
  has_current_draft: number;
  has_previous_draft: number;
}

export const VALID_STATUSES: RequirementStatus[] = [
  'idea',
  'draft',
  'in_review',
  'confirmed',
  'in_dev',
  'shipped',
  'archived'
];

function parseEndpointIdsJson(raw: unknown, fallbackId: string | null): string[] {
  const list: string[] = [];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const s = String(item ?? '').trim();
          if (s && !list.includes(s)) list.push(s);
        }
      }
    } catch {
      // ignore
    }
  }
  if (list.length === 0 && fallbackId) {
    list.push(fallbackId);
  }
  return list;
}

export function mapRequirementRow(row: RequirementRow): RequirementItem {
  const endpointIds = parseEndpointIdsJson(row.endpoint_ids_json, row.endpoint_id);
  return {
    id: row.id,
    projectId: row.project_id,
    endpointId: row.endpoint_id ?? endpointIds[0] ?? null,
    endpointIds,
    code: row.code,
    title: row.title,
    status: row.status,
    reviewStatus: row.review_status || undefined,
    priority: row.priority,
    docMode: row.doc_mode === 'quick_spec' ? 'quick_spec' : 'prd',
    jtbdJson: row.jtbd_json,
    summary: row.summary,
    confirmedVersion: Number(row.confirmed_version ?? 0),
    confirmedAt: row.confirmed_at,
    hasCurrentDraft: Number(row.has_current_draft ?? 0) > 0,
    hasPreviousDraft: Number(row.has_previous_draft ?? 0) > 0,
    pageCount: Number(row.page_count ?? 0),
    prdScore: row.prd_score === null || row.prd_score === undefined ? null : Number(row.prd_score),
    pinned: Boolean(row.pinned),
    updatedAt: row.updated_at
  };
}

export function mapPageRow(
  row: PageRow,
  entries: Array<{ code: string; title: string; file: string }> = []
): PageItem & {
  sortOrder: number;
  isReusable: boolean;
  menuPath: string;
  canonicalKey: string;
  sourcePageId: string | null;
  baseCode: string;
  versionNum: number;
  legacyCode: string;
  changeRole: PageChangeRole;
  changeNote: string;
  changeItems?: Array<{ tag: string; text: string }>;
  specMd: string;
  entries?: Array<{ code: string; title: string; file: string }>;
} {
  let changeItems: Array<{ tag: string; text: string }> = [];
  if (typeof row.change_items_json === 'string' && row.change_items_json.trim()) {
    try {
      const parsed = JSON.parse(row.change_items_json);
      if (Array.isArray(parsed)) {
        changeItems = parsed
          .filter((x): x is { tag?: string; text?: string } => Boolean(x && typeof x === 'object'))
          .map(x => ({ tag: String(x.tag ?? '变更').trim() || '变更', text: String(x.text ?? '').trim() }))
          .filter(x => x.text.length > 0);
      }
    } catch {
      changeItems = [];
    }
  }
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    endpointId: row.endpoint_id,
    code: row.code,
    baseCode: String(row.base_code ?? ''),
    versionNum: Number(row.version_num ?? 1),
    legacyCode: String(row.legacy_code ?? ''),
    changeRole: (typeof row.change_role === 'string' && row.change_role.trim()
      ? row.change_role.trim()
      : 'new') as PageChangeRole,
    changeNote: String(row.change_note ?? ''),
    changeItems,
    specMd: String(row.spec_md ?? ''),
    title: row.title,
    entryFile: row.entry_file,
    ...(entries.length > 0 ? { entries } : {}),
    sortOrder: Number(row.sort_order ?? 0),
    isReusable: Boolean(row.is_reusable),
    menuPath: String(row.menu_path ?? ''),
    canonicalKey: String(row.canonical_key ?? ''),
    sourcePageId: row.source_page_id ?? null,
    confirmedVersion: Number(row.confirmed_version ?? 0),
    confirmedAt: row.confirmed_at,
    hasCurrentDraft: Number(row.has_current_draft ?? 0) > 0,
    hasPreviousDraft: Number(row.has_previous_draft ?? 0) > 0,
    uiLibraryVersion: Number((row as { ui_library_version?: number }).ui_library_version ?? 0),
    updatedAt: row.updated_at
  };
}

/**
 * v2.7.14: both SELECTs read only live rows (soft-deleted requirements / pages sit in the
 * project trash), so every caller appending `WHERE ...` is trash-safe without repeating it.
 */
export const REQUIREMENT_SELECT = `
  SELECT
    r.id, r.project_id, r.endpoint_id, r.endpoint_ids_json, r.code, r.title, r.status, r.review_status, r.priority, r.doc_mode,
    r.jtbd_json, r.summary, r.confirmed_version, r.confirmed_at, r.prd_score, r.pinned, r.updated_at,
    (SELECT COUNT(*) FROM working_drafts d WHERE d.entity_type = 'requirement_prd' AND d.entity_id = r.id AND d.slot = 'current') AS has_current_draft,
    (SELECT COUNT(*) FROM working_drafts d WHERE d.entity_type = 'requirement_prd' AND d.entity_id = r.id AND d.slot = 'previous') AS has_previous_draft,
    (SELECT COUNT(*) FROM pages pg WHERE pg.requirement_id = r.id AND pg.deleted_at IS NULL) AS page_count
  FROM (SELECT * FROM requirements WHERE deleted_at IS NULL) r
`;

export const PAGE_SELECT = `
  SELECT
    pg.id, pg.project_id, pg.requirement_id, pg.endpoint_id, pg.code, pg.title,
    pg.entry_file, pg.sort_order, pg.is_reusable, pg.menu_path, pg.canonical_key, pg.source_page_id,
    pg.base_code, pg.version_num, pg.legacy_code, pg.change_role, pg.change_note, pg.change_items_json, pg.spec_md,
    pg.confirmed_version, pg.confirmed_at, pg.updated_at, pg.ui_library_version,
    (SELECT COUNT(*) FROM working_drafts d WHERE d.entity_type = 'page_html' AND d.entity_id = pg.id AND d.slot = 'current') AS has_current_draft,
    (SELECT COUNT(*) FROM working_drafts d WHERE d.entity_type = 'page_html' AND d.entity_id = pg.id AND d.slot = 'previous') AS has_previous_draft
  FROM (SELECT * FROM pages WHERE deleted_at IS NULL) pg
`;

/** Reads a page's multi-entry manifest (`entries.json`) from the project asset dir. */
export function createPageEntriesLoader(
  app: FastifyInstance,
  assetsRootDir: string
) {
  return (projectId: string) => {
    const project = app.db.prepare('SELECT slug FROM projects WHERE id = ?').get(projectId);
    const slug = String(project?.slug ?? projectId);
    return (pageId: string) => loadPageEntries(assetsRootDir, slug, pageId);
  };
}
