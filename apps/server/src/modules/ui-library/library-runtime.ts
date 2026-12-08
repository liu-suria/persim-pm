import type { DatabaseSync } from 'node:sqlite';
import {
  type UiLibraryDocument,
  type UiLibraryGapRecord,
  type UiLibraryGapSourcePage,
  UI_LIBRARY_CODE_RE,
  extractRootTokenDefaults
} from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { UiLibraryError } from '../templates/template-validation.js';
import {
  type EndpointRow,
  type GapRow,
  parseJson,
  mapGap,
  getLibrary,
  listVersions,
  listGaps,
  buildDraftDocument,
  getPublishedSnapshot
} from './library-store.js';

export function exportLibraryDocument(
  db: DatabaseSync,
  endpoint: EndpointRow,
  version: number | 'draft' | 'latest'
): UiLibraryDocument {
  const library = getLibrary(db, endpoint.id);
  if (!library) throw new UiLibraryError('该端还没有界面库', 404);
  if (version === 'draft' || (version === 'latest' && library.publishedVersion < 1)) {
    return { ...buildDraftDocument(db, endpoint, library), version: 0, exportedAt: nowIso() };
  }
  const v = version === 'latest' ? library.publishedVersion : version;
  const snap = getPublishedSnapshot(db, endpoint.id, v);
  if (!snap) throw new UiLibraryError(`版本 v${v} 不存在`, 404);
  return { ...snap.doc, version: v, exportedAt: nowIso() };
}

// ── Gaps ─────────────────────────────────────────────────────────────────────

export function setGapStatus(db: DatabaseSync, endpointId: string, gapId: string, status: 'open' | 'dismissed'): UiLibraryGapRecord {
  const row = db.prepare('SELECT * FROM ui_library_gaps WHERE id = ? AND endpoint_id = ?').get(gapId, endpointId) as GapRow | undefined;
  if (!row) throw new UiLibraryError('待补项不存在', 404);
  const ts = nowIso();
  db.prepare('UPDATE ui_library_gaps SET status = ?, updated_at = ?, resolved_at = ? WHERE id = ?').run(
    status,
    ts,
    status === 'dismissed' ? ts : null,
    gapId
  );
  return mapGap(db.prepare('SELECT * FROM ui_library_gaps WHERE id = ?').get(gapId) as unknown as GapRow);
}

/**
 * Records a component the AI needed but the library lacks. Open reports for the same endpoint
 * and suggested code merge into one row (source pages accumulate).
 */
export function reportGap(
  db: DatabaseSync,
  endpoint: EndpointRow,
  input: { suggestedCode?: string; purpose: string; suggestion?: string; pageId?: string | null; workOrderId?: string | null; actor: string }
): { gap: UiLibraryGapRecord; merged: boolean } {
  const purpose = String(input.purpose ?? '').trim().slice(0, 500);
  if (!purpose) throw new UiLibraryError('请写明这个控件的用途');
  const rawCode = String(input.suggestedCode ?? '').trim().toLowerCase();
  // Only a well-formed code is kept: it later lands in an HTML attribute of the component draft.
  const suggestedCode = UI_LIBRARY_CODE_RE.test(rawCode) && !rawCode.endsWith('.missing') ? rawCode : '';
  const suggestion = String(input.suggestion ?? '').trim().slice(0, 2000);
  let page: UiLibraryGapSourcePage | null = null;
  if (input.pageId) {
    const p = db
      .prepare('SELECT id, code, title, endpoint_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(input.pageId, endpoint.project_id) as { id: string; code: string; title: string; endpoint_id: string | null } | undefined;
    if (!p) throw new UiLibraryError('页面不存在', 404);
    if (p.endpoint_id !== endpoint.id) throw new UiLibraryError('这个页面不属于该端，请向页面所在的端上报');
    page = { pageId: p.id, code: p.code, title: p.title };
  }
  const ts = nowIso();
  const existing = suggestedCode
    ? (db
        .prepare(`SELECT * FROM ui_library_gaps WHERE endpoint_id = ? AND suggested_code = ? AND status = 'open'`)
        .get(endpoint.id, suggestedCode) as GapRow | undefined)
    : undefined;
  if (existing) {
    const pages = parseJson<UiLibraryGapSourcePage[]>(existing.source_pages_json, []);
    if (page && !pages.some(p => p.pageId === page!.pageId)) pages.push(page);
    db.prepare(
      `UPDATE ui_library_gaps SET source_pages_json = ?, report_count = report_count + 1,
         suggestion = CASE WHEN ? <> '' THEN ? ELSE suggestion END, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(pages.slice(-50)), suggestion, suggestion, ts, existing.id);
    return { gap: mapGap(db.prepare('SELECT * FROM ui_library_gaps WHERE id = ?').get(existing.id) as unknown as GapRow), merged: true };
  }
  const id = createId('ulg');
  db.prepare(
    `INSERT INTO ui_library_gaps (id, project_id, endpoint_id, suggested_code, purpose, suggestion, source_pages_json, work_order_id, status, reported_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
  ).run(id, endpoint.project_id, endpoint.id, suggestedCode, purpose, suggestion, JSON.stringify(page ? [page] : []), input.workOrderId ?? null, input.actor, ts, ts);
  return { gap: mapGap(db.prepare('SELECT * FROM ui_library_gaps WHERE id = ?').get(id) as unknown as GapRow), merged: false };
}

/** CSS a published library adds after the endpoint theme (base + every item's own css). */
export function compileLibraryCss(doc: Pick<UiLibraryDocument, 'baseCss' | 'components' | 'scenes'>): string {
  const parts: string[] = [];
  // Older drafts may still carry `:root { --ui-* }`; it must never override the endpoint colours.
  const base = extractRootTokenDefaults(doc.baseCss).css;
  if (base.trim()) parts.push(`/* UI library: base */\n${base.trim()}`);
  for (const item of [...doc.components, ...doc.scenes]) {
    if (item.css.trim()) parts.push(`/* UI library: ${item.code} */\n${item.css.trim()}`);
  }
  parts.push(UI_MISSING_PLACEHOLDER_CSS);
  return parts.join('\n\n');
}

export const UI_MISSING_PLACEHOLDER_CSS = `/* UI library: missing component placeholder */
[data-ui="missing"] { display: flex; align-items: center; justify-content: center; min-height: 48px; padding: 12px; border: 1.5px dashed var(--ui-warning, #D97706); border-radius: var(--ui-radius, 6px); background: rgba(217, 119, 6, 0.06); color: var(--ui-warning, #D97706); font-size: 12px; }
[data-ui="missing"]::before { content: "待补控件：" attr(data-ui-purpose); }`;

export interface PageUiLibraryStatus {
  hasLibrary: boolean;
  usedVersion: number;
  latestVersion: number;
  /** Gaps this page reported that a later version filled. */
  resolvedGaps: Array<{ purpose: string; resolvedCode: string; resolvedVersion: number }>;
  missingPlaceholders: number;
  /** Page already reviewed / in development: never changed automatically, update goes through a change. */
  locked: boolean;
  canUpdate: boolean;
}

/** Requirement stages after review: pages there change only through a change request. */
const LOCKED_REQUIREMENT_STATUSES = new Set(['confirmed', 'in_dev', 'shipped', 'archived']);

export function pageUiLibraryStatus(db: DatabaseSync, projectId: string, pageId: string): PageUiLibraryStatus | null {
  const page = db
    .prepare(
      `SELECT p.endpoint_id, p.ui_library_version, r.status AS requirement_status,
              COALESCE((SELECT CAST(b.bytes AS TEXT) FROM page_heads h JOIN page_package_files f ON f.package_id = h.draft_package_id AND f.path = 'index.html'
                        JOIN content_blobs b ON b.hash = f.blob_hash WHERE h.page_id = p.id),
                       (SELECT content FROM working_drafts d WHERE d.entity_type = 'page_html' AND d.entity_id = p.id AND d.slot = 'current')) AS html
       FROM pages p LEFT JOIN requirements r ON r.id = p.requirement_id
       WHERE p.id = ? AND p.project_id = ? AND p.deleted_at IS NULL`
    )
    .get(pageId, projectId) as { endpoint_id: string | null; ui_library_version: number; requirement_status: string | null; html: string | null } | undefined;
  if (!page) return null;
  const snap = page.endpoint_id ? getPublishedSnapshot(db, page.endpoint_id) : null;
  const usedVersion = Number(page.ui_library_version ?? 0);
  const latestVersion = snap?.version ?? 0;
  const gaps = page.endpoint_id
    ? (db
        .prepare(
          `SELECT g.purpose, g.resolved_code, g.resolved_version, g.source_pages_json FROM ui_library_gaps g
           WHERE g.endpoint_id = ? AND g.status = 'resolved'
             AND EXISTS (SELECT 1 FROM json_each(g.source_pages_json) j WHERE json_extract(j.value, '$.pageId') = ?)`
        )
        .all(page.endpoint_id, pageId) as Array<{ purpose: string; resolved_code: string; resolved_version: number; source_pages_json: string }>)
    : [];
  const missingPlaceholders = ((page.html ?? '').match(/\bdata-ui\s*=\s*["']missing["']/gi) ?? []).length;
  // A filled gap matters while the page still shows the placeholder, whatever version it was saved under.
  const resolvedGaps = missingPlaceholders
    ? gaps.map(g => ({ purpose: g.purpose, resolvedCode: g.resolved_code, resolvedVersion: g.resolved_version }))
    : [];
  return {
    hasLibrary: latestVersion > 0,
    usedVersion,
    latestVersion,
    resolvedGaps,
    missingPlaceholders,
    locked: LOCKED_REQUIREMENT_STATUSES.has(String(page.requirement_status ?? '')),
    canUpdate: latestVersion > 0 && (resolvedGaps.length > 0 || (usedVersion > 0 && usedVersion < latestVersion))
  };
}

/** Runtime script a published library adds to every prototype page of its endpoint. */
export function libraryRuntimeJs(doc: Pick<UiLibraryDocument, 'baseJs'>): string {
  return (doc.baseJs ?? '').trim();
}

/** Everything an endpoint delete would destroy: draft, every published version, gap records. */
export function backupEndpointLibrary(db: DatabaseSync, endpoint: EndpointRow): Record<string, unknown> {
  const library = getLibrary(db, endpoint.id);
  const versions = library
    ? listVersions(db, library.id)
        .map(v => getPublishedSnapshot(db, endpoint.id, v.version)?.doc)
        .filter(Boolean)
    : [];
  return {
    format: 'suria-ui-library-backup',
    formatVersion: 1,
    endpoint: { id: endpoint.id, code: endpoint.code, name: endpoint.name, kind: endpoint.kind },
    exportedAt: nowIso(),
    draft: library ? { ...buildDraftDocument(db, endpoint, library), version: 0 } : null,
    versions,
    gaps: listGaps(db, endpoint.id)
  };
}
