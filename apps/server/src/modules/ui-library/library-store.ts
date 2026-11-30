import type { DatabaseSync } from 'node:sqlite';
import {
  UI_LIBRARY_FORMAT,
  UI_LIBRARY_FORMAT_VERSION,
  type UiLibraryComponentDoc,
  type UiLibraryDocument,
  type UiLibraryGapRecord,
  type UiLibraryGapSourcePage,
  type UiLibraryGapStatus,
  type UiLibraryItemKind,
  type UiLibraryItemRecord,
  type UiLibraryRecord,
  type UiLibrarySceneDoc,
  type UiLibraryVersionRecord,
  UI_DERIVED_KEYS,
  UI_TOKEN_SPECS,
  extractRootTokenDefaults
} from '@persim/shared';
import { safeJsonParse } from '../../utils/primitives.js';
import { runTransaction } from '../../db/connection.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { loadSingleEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { resolveStyleKitTokenPatch, type EndpointStyleKit } from '../templates/design-system.js';
import { UI_LIBRARY_LIMITS, type ValidatedDocument } from './document.js';

export interface EndpointRow {
  id: string;
  project_id: string;
  code: string;
  name: string;
  kind: string;
  brand_color: string;
}

interface LibraryRow {
  id: string;
  project_id: string;
  endpoint_id: string;
  name: string;
  base_css: string;
  base_js: string;
  meta_json: string;
  published_version: number;
  draft_dirty: number;
  source_template_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  id: string;
  library_id: string;
  kind: UiLibraryItemKind;
  code: string;
  name: string;
  category: string;
  purpose: string;
  html: string;
  css: string;
  states_json: string;
  slots_json: string;
  required_blocks_json: string;
  allowed_components_json: string;
  dev_notes: string;
  sort_order: number;
  updated_at: string;
}

export interface GapRow {
  id: string;
  project_id: string;
  endpoint_id: string;
  suggested_code: string;
  purpose: string;
  suggestion: string;
  source_pages_json: string;
  work_order_id: string | null;
  status: UiLibraryGapStatus;
  resolved_code: string;
  resolved_version: number;
  report_count: number;
  reported_by: string;
  created_at: string;
  updated_at: string;
}


export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  const value = safeJsonParse<unknown>(raw, null);
  const valid = Array.isArray(fallback) ? Array.isArray(value) : value && typeof value === 'object' && !Array.isArray(value);
  return valid ? value as T : fallback;
}

function mapLibrary(row: LibraryRow): UiLibraryRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    endpointId: row.endpoint_id,
    name: row.name,
    baseCss: row.base_css,
    baseJs: row.base_js ?? '',
    rules: parseJson<{ rules?: string[] }>(row.meta_json, {}).rules ?? [],
    glossary: parseJson<{ glossary?: Record<string, unknown> }>(row.meta_json, {}).glossary ?? {},
    publishedVersion: row.published_version,
    draftDirty: Boolean(row.draft_dirty),
    sourceTemplateId: row.source_template_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapItem(row: ItemRow): UiLibraryItemRecord {
  return {
    id: row.id,
    kind: row.kind,
    code: row.code,
    name: row.name,
    category: row.category,
    purpose: row.purpose,
    html: row.html,
    css: row.css,
    slots: parseJson(row.slots_json, []),
    states: parseJson(row.states_json, {}),
    requiredBlocks: parseJson(row.required_blocks_json, []),
    allowedComponents: parseJson(row.allowed_components_json, []),
    devNotes: row.dev_notes,
    sortOrder: row.sort_order,
    updatedAt: row.updated_at
  };
}

export function mapGap(row: GapRow): UiLibraryGapRecord {
  return {
    id: row.id,
    endpointId: row.endpoint_id,
    suggestedCode: row.suggested_code,
    purpose: row.purpose,
    suggestion: row.suggestion,
    sourcePages: parseJson<UiLibraryGapSourcePage[]>(row.source_pages_json, []),
    workOrderId: row.work_order_id,
    status: row.status,
    resolvedCode: row.resolved_code,
    resolvedVersion: row.resolved_version,
    reportCount: row.report_count,
    reportedBy: row.reported_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function loadEndpoint(db: DatabaseSync, projectId: string, endpointIdOrCode: string): EndpointRow | null {
  return (
    (db
      .prepare(
        `SELECT id, project_id, code, name, kind, brand_color FROM endpoints
         WHERE project_id = ? AND (id = ? OR code = ?) ORDER BY id = ? DESC LIMIT 1`
      )
      .get(projectId, endpointIdOrCode, endpointIdOrCode, endpointIdOrCode) as EndpointRow | undefined) ?? null
  );
}

/** Resolves by ID / exact code first, then unambiguous case-insensitive code match within the project. */
export function resolveProjectEndpoint(db: DatabaseSync, projectId: string, endpointIdOrCode: string): EndpointRow | null {
  const exact = loadEndpoint(db, projectId, endpointIdOrCode);
  if (exact) return exact;
  const matches = db
    .prepare(
      `SELECT id, project_id, code, name, kind, brand_color FROM endpoints
       WHERE project_id = ? AND LOWER(code) = LOWER(?) LIMIT 2`
    )
    .all(projectId, endpointIdOrCode) as unknown as EndpointRow[];
  return matches.length === 1 ? matches[0]! : null;
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  return db.isTransaction ? fn() : runTransaction(db, fn);
}

export function getLibrary(db: DatabaseSync, endpointId: string): UiLibraryRecord | null {
  const row = db.prepare('SELECT * FROM ui_libraries WHERE endpoint_id = ?').get(endpointId) as LibraryRow | undefined;
  return row ? mapLibrary(row) : null;
}

export function listItems(db: DatabaseSync, libraryId: string): UiLibraryItemRecord[] {
  return (
    db
      .prepare(`SELECT * FROM ui_library_items WHERE library_id = ? ORDER BY kind DESC, sort_order ASC, code ASC`)
      .all(libraryId) as unknown as ItemRow[]
  ).map(mapItem);
}

export function listVersions(db: DatabaseSync, libraryId: string): UiLibraryVersionRecord[] {
  return (
    db
      .prepare(
        `SELECT version, note, item_count, published_by, published_at FROM ui_library_versions
         WHERE library_id = ? ORDER BY version DESC`
      )
      .all(libraryId) as Array<{ version: number; note: string; item_count: number; published_by: string; published_at: string }>
  ).map(r => ({
    version: r.version,
    note: r.note,
    itemCount: r.item_count,
    publishedBy: r.published_by,
    publishedAt: r.published_at
  }));
}

export function listGaps(db: DatabaseSync, endpointId: string, status?: UiLibraryGapStatus): UiLibraryGapRecord[] {
  const rows = (
    status
      ? db.prepare(`SELECT * FROM ui_library_gaps WHERE endpoint_id = ? AND status = ? ORDER BY updated_at DESC`).all(endpointId, status)
      : db.prepare(`SELECT * FROM ui_library_gaps WHERE endpoint_id = ? ORDER BY status = 'open' DESC, updated_at DESC`).all(endpointId)
  ) as unknown as GapRow[];
  return rows.map(mapGap);
}

export function countOpenGaps(db: DatabaseSync, endpointId: string): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM ui_library_gaps WHERE endpoint_id = ? AND status = 'open'`).get(endpointId) as { n: number }
  ).n;
}

export function touchLibrary(db: DatabaseSync, libraryId: string): void {
  db.prepare('UPDATE ui_libraries SET draft_dirty = 1, updated_at = ? WHERE id = ?').run(nowIso(), libraryId);
}

export function itemToDoc(item: UiLibraryItemRecord): UiLibraryComponentDoc | UiLibrarySceneDoc {
  if (item.kind === 'component') {
    return {
      code: item.code,
      name: item.name,
      category: item.category,
      purpose: item.purpose,
      html: item.html,
      css: item.css,
      slots: item.slots,
      states: item.states,
      devNotes: item.devNotes
    };
  }
  return {
    code: item.code,
    name: item.name,
    category: item.category,
    purpose: item.purpose,
    html: item.html,
    css: item.css,
    requiredBlocks: item.requiredBlocks,
    allowedComponents: item.allowedComponents,
    devNotes: item.devNotes
  };
}

/**
 * Exportable tokens: the endpoint's base values, its hand-set derived values and the scales.
 * Auto-derived values are left out so they keep following the bases after an import.
 */
function exportableTokens(kit?: Pick<EndpointStyleKit, 'tokens' | 'manualKeys'>): Record<string, unknown> | undefined {
  if (!kit) return undefined;
  const out: Record<string, unknown> = {};
  const manual = new Set(kit.manualKeys);
  for (const spec of UI_TOKEN_SPECS) {
    const derived = UI_DERIVED_KEYS.includes(spec.key);
    if ((spec.base && !derived) || manual.has(spec.key)) out[spec.key] = kit.tokens[spec.key];
  }
  out.fontSizes = kit.tokens.fontSizes;
  out.spacing = kit.tokens.spacing;
  return out;
}

export function currentTokens(db: DatabaseSync, projectId: string, endpointId: string) {
  return exportableTokens(loadSingleEndpointStyleKit(db, projectId, endpointId)?.styleKit);
}

/** Preview the exact exported palette, including stored scale entries and contrast adjustments. */
export function importPalette(db: DatabaseSync, endpoint: EndpointRow, source: ValidatedDocument, applyTokens?: boolean) {
  const stored = loadSingleEndpointStyleKit(db, endpoint.project_id, endpoint.id)?.styleKit;
  const before = exportableTokens(stored);
  const tokens: Record<string, unknown> = {};
  if (applyTokens) {
    const baseKeys = new Set(UI_TOKEN_SPECS.filter(spec => spec.base).map(spec => spec.key));
    for (const [key, value] of Object.entries(source.rootDefaults ?? {})) {
      if (baseKeys.has(key) || key === 'fontSizes' || key === 'spacing') tokens[key] = value;
    }
    Object.assign(tokens, source.doc.tokens);
  }
  const manual = Object.keys(tokens).filter(key => UI_DERIVED_KEYS.includes(key) && (key in (source.doc.tokens ?? {}) || key === 'navBg'));
  const patch = { tokens, manualKeys: [...new Set([...(stored?.manualKeys ?? []), ...manual])] };
  const after = Object.keys(tokens).length ? exportableTokens(resolveStyleKitTokenPatch(endpoint, stored, tokens, patch.manualKeys)) : before;
  return { before, after, patch, tokensChanged: JSON.stringify(before) !== JSON.stringify(after) };
}

type DraftSettings = Pick<UiLibraryRecord, 'name' | 'baseCss' | 'baseJs' | 'rules' | 'glossary'>;
export type DraftEntry = { kind: UiLibraryItemKind; doc: UiLibraryComponentDoc | UiLibrarySceneDoc };

export function assembleDraftDocument(endpoint: EndpointRow, settings: DraftSettings, entries: DraftEntry[], tokens?: Record<string, unknown>): UiLibraryDocument {
  return {
    format: UI_LIBRARY_FORMAT,
    formatVersion: UI_LIBRARY_FORMAT_VERSION,
    endpointKind: endpoint.kind,
    name: settings.name,
    ...(tokens ? { tokens } : {}),
    baseCss: extractRootTokenDefaults(settings.baseCss).css,
    ...(settings.baseJs ? { baseJs: settings.baseJs } : {}),
    ...(settings.rules.length ? { rules: settings.rules } : {}),
    ...(Object.keys(settings.glossary).length ? { glossary: settings.glossary } : {}),
    components: entries.filter(i => i.kind === 'component').map(i => i.doc as UiLibraryComponentDoc),
    scenes: entries.filter(i => i.kind === 'scene').map(i => i.doc as UiLibrarySceneDoc)
  };
}

export function buildDraftDocument(db: DatabaseSync, endpoint: EndpointRow, library: UiLibraryRecord): UiLibraryDocument {
  const entries = listItems(db, library.id).map(item => ({ kind: item.kind, doc: itemToDoc(item) }));
  return assembleDraftDocument(endpoint, library, entries, currentTokens(db, endpoint.project_id, endpoint.id));
}

// Include export metadata so the published version can be downloaded and imported again.
export function exceedsDocumentLimit(doc: UiLibraryDocument, version: number): boolean {
  return Buffer.byteLength(JSON.stringify({ ...doc, version, exportedAt: nowIso() }), 'utf8') > UI_LIBRARY_LIMITS.docBytes;
}

export const DOCUMENT_SIZE_ERROR = '界面库序列化文档超过 5 MiB';

/** Colours are live endpoint settings, not library content: a colour change alone is no new version. */
export function contentHash(doc: UiLibraryDocument): string {
  const { version: _v, exportedAt: _e, tokens: _t, ...rest } = doc;
  return sha256(JSON.stringify(rest));
}

// ── Published snapshot cache (read on every prototype render / lint) ─────────

// Restores replay rows on the existing SQLite connection and may reuse every version identifier.
// Compare the stored JSON, including published tokens omitted from the publication content hash.
// Keep only the last parsed document per live connection to bound retained large documents.
const snapshotCache = new WeakMap<DatabaseSync, { json: string; doc: UiLibraryDocument }>();

export interface PublishedLibrary {
  library: UiLibraryRecord;
  version: number;
  doc: UiLibraryDocument;
}

export function getPublishedSnapshot(db: DatabaseSync, endpointId: string, version?: number): PublishedLibrary | null {
  let library: UiLibraryRecord | null;
  try {
    library = getLibrary(db, endpointId);
  } catch {
    return null; // table missing on a very old DB during boot
  }
  if (!library || library.publishedVersion < 1) return null;
  const wanted = version ?? library.publishedVersion;
  const row = db
    .prepare('SELECT snapshot_json FROM ui_library_versions WHERE library_id = ? AND version = ?')
    .get(library.id, wanted) as { snapshot_json: string } | undefined;
  if (!row) return null;
  const cached = snapshotCache.get(db);
  if (cached?.json === row.snapshot_json) return { library, version: wanted, doc: cached.doc };
  const doc = parseJson<UiLibraryDocument | null>(row.snapshot_json, null);
  if (!doc) return null;
  snapshotCache.set(db, { json: row.snapshot_json, doc });
  return { library, version: wanted, doc };
}

// ── Mutations ────────────────────────────────────────────────────────────────


export function insertItems(db: DatabaseSync, libraryId: string, kind: UiLibraryItemKind, docs: Array<UiLibraryComponentDoc | UiLibrarySceneDoc>, startOrder = 0): void {
  const stmt = db.prepare(
    `INSERT INTO ui_library_items (
       id, library_id, kind, code, name, category, purpose, html, css, states_json, slots_json,
       required_blocks_json, allowed_components_json, dev_notes, sort_order, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(library_id, code) DO UPDATE SET
       kind = excluded.kind, name = excluded.name, category = excluded.category, purpose = excluded.purpose,
       html = excluded.html, css = excluded.css, states_json = excluded.states_json, slots_json = excluded.slots_json,
       required_blocks_json = excluded.required_blocks_json, allowed_components_json = excluded.allowed_components_json,
       dev_notes = excluded.dev_notes, updated_at = excluded.updated_at`
  );
  const ts = nowIso();
  docs.forEach((d, i) => {
    const comp = kind === 'component' ? (d as UiLibraryComponentDoc) : null;
    const scene = kind === 'scene' ? (d as UiLibrarySceneDoc) : null;
    stmt.run(
      createId('uli'),
      libraryId,
      kind,
      d.code,
      d.name,
      d.category,
      d.purpose,
      d.html,
      d.css,
      JSON.stringify(comp?.states ?? {}),
      JSON.stringify(comp?.slots ?? []),
      JSON.stringify(scene?.requiredBlocks ?? []),
      JSON.stringify(scene?.allowedComponents ?? []),
      d.devNotes,
      startOrder + i,
      ts
    );
  });
}

/** Identify draft state for optimistic concurrency checks during import. */
export function draftFingerprint(library: UiLibraryRecord | null, items: UiLibraryItemRecord[]): string {
  if (!library) return 'empty';
  return sha256(JSON.stringify([library.name, library.baseCss, library.baseJs, library.rules, library.glossary, items.map(i => [i.kind, itemToDoc(i)])])).slice(0, 24);
}

/** The publication precondition describes the current endpoint draft, including its exported colours. */
export function publicationDraftToken(
  db: DatabaseSync, endpoint: EndpointRow, library: UiLibraryRecord, items: UiLibraryItemRecord[],
  colors = currentTokens(db, endpoint.project_id, endpoint.id)
): string {
  return sha256(JSON.stringify([endpoint.id, endpoint.kind, draftFingerprint(library, items), colors]));
}
