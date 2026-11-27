import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  UI_LIBRARY_FORMAT,
  UI_LIBRARY_FORMAT_VERSION,
  type UiLibraryComponentDoc,
  type UiLibraryDocument,
  type UiLibraryGapRecord,
  type UiLibraryGapSourcePage,
  type UiLibraryGapStatus,
  type UiLibraryImportMode,
  type UiLibraryImportReport,
  type UiLibraryItemKind,
  type UiLibraryItemRecord,
  type UiLibraryIssue,
  type UiLibraryRecord,
  type UiLibrarySceneDoc,
  type UiLibraryVersionRecord,
  UI_DERIVED_KEYS,
  UI_LIBRARY_CODE_RE,
  UI_TOKEN_SPECS,
  extractRootTokenDefaults
} from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { loadSingleEndpointStyleKit, persistEndpointStyleKit } from '../templates/routes.js';
import { resolveStyleKitTokenPatch, type EndpointStyleKit } from '../templates/design-system.js';
import { UI_LIBRARY_LIMITS, UiLibraryError, type ValidatedDocument, normalizeComponent, normalizeScene, validateUiLibraryDocument } from './document.js';
import { starterFamilyForKind, starterItems } from './starter-kit.js';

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

interface GapRow {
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

export { UiLibraryError } from './document.js';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw) as unknown;
    if (Array.isArray(fallback) ? Array.isArray(v) : v && typeof v === 'object' && !Array.isArray(v)) return v as T;
  } catch {
    // ignore
  }
  return fallback;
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

function mapGap(row: GapRow): UiLibraryGapRecord {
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

function tx<T>(db: DatabaseSync, fn: () => T): T {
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

function touchLibrary(db: DatabaseSync, libraryId: string): void {
  db.prepare('UPDATE ui_libraries SET draft_dirty = 1, updated_at = ? WHERE id = ?').run(nowIso(), libraryId);
}

function itemToDoc(item: UiLibraryItemRecord): UiLibraryComponentDoc | UiLibrarySceneDoc {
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

function currentTokens(db: DatabaseSync, projectId: string, endpointId: string) {
  return exportableTokens(loadSingleEndpointStyleKit(db, projectId, endpointId)?.styleKit);
}

/** Preview the exact exported palette, including stored scale entries and contrast adjustments. */
function importPalette(db: DatabaseSync, endpoint: EndpointRow, source: ValidatedDocument, applyTokens?: boolean) {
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
type DraftEntry = { kind: UiLibraryItemKind; doc: UiLibraryComponentDoc | UiLibrarySceneDoc };

function assembleDraftDocument(endpoint: EndpointRow, settings: DraftSettings, entries: DraftEntry[], tokens?: Record<string, unknown>): UiLibraryDocument {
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
function exceedsDocumentLimit(doc: UiLibraryDocument, version: number): boolean {
  return Buffer.byteLength(JSON.stringify({ ...doc, version, exportedAt: nowIso() }), 'utf8') > UI_LIBRARY_LIMITS.docBytes;
}

const DOCUMENT_SIZE_ERROR = '界面库序列化文档超过 5 MiB';

/** Colours are live endpoint settings, not library content: a colour change alone is no new version. */
function contentHash(doc: UiLibraryDocument): string {
  const { version: _v, exportedAt: _e, tokens: _t, ...rest } = doc;
  return sha256(JSON.stringify(rest));
}

// ── Published snapshot cache (read on every prototype render / lint) ─────────

const snapshotCache = new Map<string, { version: number; doc: UiLibraryDocument }>();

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
  const key = `${library.id}:${wanted}`;
  const cached = snapshotCache.get(key);
  if (cached) return { library, version: wanted, doc: cached.doc };
  const row = db
    .prepare('SELECT snapshot_json FROM ui_library_versions WHERE library_id = ? AND version = ?')
    .get(library.id, wanted) as { snapshot_json: string } | undefined;
  if (!row) return null;
  const doc = parseJson<UiLibraryDocument | null>(row.snapshot_json, null as unknown as UiLibraryDocument);
  if (!doc) return null;
  if (snapshotCache.size > 200) snapshotCache.clear();
  snapshotCache.set(key, { version: wanted, doc });
  return { library, version: wanted, doc };
}

// ── Mutations ────────────────────────────────────────────────────────────────

interface TemplateRow {
  id: string;
  slug: string;
  name: string;
  endpoint_kind: string;
  design_tokens_json: string;
  skeleton_html: string;
}

function hasStoredStyleKit(db: DatabaseSync, projectId: string, endpointId: string): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM project_standard_overrides WHERE project_id = ? AND kind = 'endpoint_theme' AND key = ?`)
      .get(projectId, endpointId)
  );
}

function insertItems(db: DatabaseSync, libraryId: string, kind: UiLibraryItemKind, docs: Array<UiLibraryComponentDoc | UiLibrarySceneDoc>, startOrder = 0): void {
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

/** Creates the endpoint's library from the built-in starter kit (optionally seeded by a global template). */
export function createLibraryFromStarter(
  db: DatabaseSync,
  endpoint: EndpointRow,
  options: { templateId?: string | null; name?: string; actor: string }
): { library: UiLibraryRecord; warnings: string[] } {
  if (getLibrary(db, endpoint.id)) throw new UiLibraryError('该端已有界面库', 409);
  const template = options.templateId
    ? ((db
        .prepare('SELECT id, slug, name, endpoint_kind, design_tokens_json, skeleton_html FROM prototype_templates WHERE id = ? OR slug = ?')
        .get(options.templateId, options.templateId) as TemplateRow | undefined) ?? null)
    : null;
  if (options.templateId && !template) throw new UiLibraryError('起步包不存在', 404);

  const family = starterFamilyForKind(endpoint.kind);
  const { components, scenes } = starterItems(family);
  const warnings: string[] = [];
  if (template?.skeleton_html.trim()) {
    const code = `${family}.tpl-${template.slug.replace(/[^a-z0-9-]/g, '-').slice(0, 40)}`;
    const html = /<body\b/i.test(template.skeleton_html)
      ? template.skeleton_html.replace(/<body\b/i, `<body data-ui-scene="${code}"`)
      : `<div data-ui-scene="${code}">${template.skeleton_html}</div>`;
    const sceneErrors: UiLibraryIssue[] = [];
    const scene = normalizeScene(
      { code, name: template.name, category: '起步包', purpose: `来自行业模板「${template.name}」的骨架页`, html },
      'template',
      sceneErrors,
      []
    );
    // A skeleton that breaks the library rules (e.g. hard-coded colours) would make the draft unpublishable.
    if (scene && sceneErrors.length === 0) scenes.push(scene);
    else warnings.push(`行业模板「${template.name}」的骨架页不符合界面库规则（${sceneErrors[0]?.message ?? '格式不对'}），没有加入`);
  }

  const id = createId('uil');
  const ts = nowIso();
  tx(db, () => {
    db.prepare(
      `INSERT INTO ui_libraries (id, project_id, endpoint_id, name, base_css, published_version, draft_dirty, source_template_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', 0, 1, ?, ?, ?)`
    ).run(id, endpoint.project_id, endpoint.id, options.name?.trim() || `${endpoint.name}界面库`, template?.id ?? null, ts, ts);
    insertItems(db, id, 'component', components);
    insertItems(db, id, 'scene', scenes);
    // Template tokens only seed an endpoint that has never had its style kit saved.
    if (template && !hasStoredStyleKit(db, endpoint.project_id, endpoint.id)) {
      const tokens = parseJson<Record<string, string>>(template.design_tokens_json, {});
      for (const [k, v] of Object.entries(tokens)) if (typeof v !== 'string' || v.includes('{{')) delete tokens[k];
      persistEndpointStyleKit(db, endpoint.project_id, endpoint, { tokens }, options.actor);
    }
    logAudit(db, {
      projectId: endpoint.project_id,
      actor: options.actor,
      action: 'ui_library.created',
      entityType: 'ui_library',
      entityId: id,
      payload: { endpointId: endpoint.id, templateId: template?.id ?? null, items: components.length + scenes.length }
    });
  });
  return { library: getLibrary(db, endpoint.id)!, warnings };
}

/** Non-destructively adds any missing built-in starter components/scenes into an existing library draft. */
export function syncStarterKitToLibrary(
  db: DatabaseSync,
  endpoint: EndpointRow,
  actor: string
): { addedComponents: string[]; addedScenes: string[]; totalAdded: number } {
  const library = getLibrary(db, endpoint.id);
  if (!library) throw new UiLibraryError('该端还没有界面库', 404);
  const existing = new Set(listItems(db, library.id).map(i => i.code));
  const family = starterFamilyForKind(endpoint.kind);
  const { components, scenes } = starterItems(family);
  const missingComponents = components.filter(c => !existing.has(c.code));
  const missingScenes = scenes.filter(s => !existing.has(s.code));
  if (missingComponents.length === 0 && missingScenes.length === 0) {
    return { addedComponents: [], addedScenes: [], totalAdded: 0 };
  }
  const maxOrder = (
    db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM ui_library_items WHERE library_id = ?').get(library.id) as { m: number }
  ).m;
  tx(db, () => {
    if (missingComponents.length > 0) insertItems(db, library.id, 'component', missingComponents, maxOrder + 1);
    if (missingScenes.length > 0) insertItems(db, library.id, 'scene', missingScenes, maxOrder + 1 + missingComponents.length);
    touchLibrary(db, library.id);
    logAudit(db, {
      projectId: endpoint.project_id,
      actor,
      action: 'ui_library.starter_synced',
      entityType: 'ui_library',
      entityId: library.id,
      payload: {
        endpointId: endpoint.id,
        addedComponents: missingComponents.map(c => c.code),
        addedScenes: missingScenes.map(s => s.code)
      }
    });
  });
  return {
    addedComponents: missingComponents.map(c => c.code),
    addedScenes: missingScenes.map(s => s.code),
    totalAdded: missingComponents.length + missingScenes.length
  };
}

export function updateLibraryMeta(
  db: DatabaseSync,
  library: UiLibraryRecord,
  input: { name?: unknown; baseCss?: unknown }
): UiLibraryRecord {
  const sets: string[] = [];
  const params: string[] = [];
  if (typeof input.name === 'string' && input.name.trim()) {
    sets.push('name = ?');
    params.push(input.name.trim().slice(0, 80));
  }
  if (typeof input.baseCss === 'string') {
    const { doc, errors } = validateUiLibraryDocument({
      format: UI_LIBRARY_FORMAT,
      formatVersion: UI_LIBRARY_FORMAT_VERSION,
      baseCss: input.baseCss
    });
    if (errors.length) throw new UiLibraryError(errors[0]!.message, 400, errors);
    // Store the cleaned CSS: `:root { --ui-* }` defaults never reach the library.
    sets.push('base_css = ?');
    params.push(doc.baseCss);
  }
  if (sets.length) {
    db.prepare(`UPDATE ui_libraries SET ${sets.join(', ')}, draft_dirty = 1, updated_at = ? WHERE id = ?`).run(...params, nowIso(), library.id);
  }
  return getLibrary(db, library.endpointId)!;
}

/** Creates or replaces one draft item. `previousCode` lets the editor rename an item. */
export function saveItem(
  db: DatabaseSync,
  library: UiLibraryRecord,
  kind: UiLibraryItemKind,
  raw: unknown,
  previousCode?: string,
  fromGapId?: string
): { item: UiLibraryItemRecord; warnings: UiLibraryIssue[] } {
  const errors: UiLibraryIssue[] = [];
  const warnings: UiLibraryIssue[] = [];
  const doc = kind === 'component' ? normalizeComponent(raw, kind, errors, warnings) : normalizeScene(raw, kind, errors, warnings);
  if (doc && kind === 'scene') {
    const known = new Set(listItems(db, library.id).filter(i => i.kind === 'component').map(i => i.code));
    for (const code of (doc as UiLibrarySceneDoc).allowedComponents) {
      if (!known.has(code)) errors.push({ path: 'scene.allowedComponents', message: `可用控件 ${code} 不在库里` });
    }
  }
  if (!doc || errors.length) throw new UiLibraryError(errors[0]?.message ?? '内容不合法', 400, errors);

  const existing = db
    .prepare('SELECT kind, code, sort_order FROM ui_library_items WHERE library_id = ? AND code = ?')
    .get(library.id, doc.code) as { kind: string; code: string; sort_order: number } | undefined;
  const renaming = previousCode && previousCode !== doc.code;
  if (existing && (renaming || !previousCode || existing.kind !== kind)) {
    throw new UiLibraryError(`编号 ${doc.code} 已被占用`, 409);
  }
  tx(db, () => {
    let order = existing?.sort_order;
    if (renaming) {
      const prev = db
        .prepare('SELECT sort_order FROM ui_library_items WHERE library_id = ? AND code = ?')
        .get(library.id, previousCode) as { sort_order: number } | undefined;
      order = prev?.sort_order;
      db.prepare('DELETE FROM ui_library_items WHERE library_id = ? AND code = ?').run(library.id, previousCode);
    }
    if (order === undefined) {
      order = (
        db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM ui_library_items WHERE library_id = ?').get(library.id) as { n: number }
      ).n;
    }
    insertItems(db, library.id, kind, [doc], order);
    touchLibrary(db, library.id);
    // Filling a reported gap: remember which component answers it, so publishing resolves it.
    if (fromGapId && kind === 'component') {
      db.prepare(`UPDATE ui_library_gaps SET suggested_code = ?, updated_at = ? WHERE id = ? AND endpoint_id = ? AND status = 'open'`).run(
        doc.code,
        nowIso(),
        fromGapId,
        library.endpointId
      );
    }
  });
  const item = listItems(db, library.id).find(i => i.code === doc.code)!;
  return { item, warnings };
}

export function deleteItem(db: DatabaseSync, library: UiLibraryRecord, code: string): boolean {
  const res = db.prepare('DELETE FROM ui_library_items WHERE library_id = ? AND code = ?').run(library.id, code);
  if (res.changes) touchLibrary(db, library.id);
  return res.changes > 0;
}

/** Freezes the draft into the next immutable version. */
export function publishLibrary(
  db: DatabaseSync,
  endpoint: EndpointRow,
  library: UiLibraryRecord,
  options: { note?: string; actor: string; expectedDraftToken?: string }
): { version: number; resolvedGaps: number } {
  if (!db.isTransaction) {
    return runTransaction(db, () => {
      const current = getLibrary(db, endpoint.id);
      if (current?.id !== library.id) throw new UiLibraryError('界面库已变化，请重新加载', 409);
      return publishLibrary(db, endpoint, current, options);
    });
  }
  // Checked under the write lock, against the draft that is about to be frozen: a change that lands
  // between the caller's read and this point is refused instead of published unseen.
  if (options.expectedDraftToken !== undefined &&
      options.expectedDraftToken !== publicationDraftToken(db, endpoint, library, listItems(db, library.id))) {
    throw new UiLibraryError('草稿在你查看之后被修改过，请刷新查看最新草稿后再发布', 409);
  }
  const doc = buildDraftDocument(db, endpoint, library);
  const version = library.publishedVersion + 1;
  if (exceedsDocumentLimit(doc, version)) throw new UiLibraryError(DOCUMENT_SIZE_ERROR, 413);
  if (doc.components.length + doc.scenes.length === 0) throw new UiLibraryError('库里还没有控件或场景页，不能发布');
  const { errors } = validateUiLibraryDocument(doc, { endpointKind: endpoint.kind });
  if (errors.length) throw new UiLibraryError(`草稿里有 ${errors.length} 处问题，修正后再发布`, 400, errors);
  const shellContractRow = db
    .prepare('SELECT shell_contract_json FROM ui_libraries WHERE id = ?')
    .get(library.id) as { shell_contract_json: string | null } | undefined;
  const shellContractJson = shellContractRow?.shell_contract_json ?? null;
  const hash = createHash('sha256')
    .update(contentHash(doc))
    .update('\0')
    .update(shellContractJson ?? '')
    .digest('hex');
  const last = db
    .prepare('SELECT content_hash FROM ui_library_versions WHERE library_id = ? ORDER BY version DESC LIMIT 1')
    .get(library.id) as { content_hash: string } | undefined;
  if (last && last.content_hash === hash) throw new UiLibraryError('和上一个已发布版本相比没有改动', 409);

  const ts = nowIso();
  let resolvedGaps = 0;
  tx(db, () => {
    db.prepare(
      `INSERT INTO ui_library_versions (id, library_id, version, note, snapshot_json, item_count, content_hash, published_by, published_at, shell_contract_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      createId('ulv'),
      library.id,
      version,
      String(options.note ?? '').trim().slice(0, 500),
      JSON.stringify({ ...doc, version }),
      doc.components.length + doc.scenes.length,
      hash,
      options.actor,
      ts,
      shellContractJson
    );
    db.prepare('UPDATE ui_libraries SET published_version = ?, draft_dirty = 0, updated_at = ? WHERE id = ?').run(version, ts, library.id);
    const codes = new Set(doc.components.map(c => c.code));
    for (const gap of listGaps(db, endpoint.id, 'open')) {
      if (gap.suggestedCode && codes.has(gap.suggestedCode)) {
        db.prepare(
          `UPDATE ui_library_gaps SET status = 'resolved', resolved_code = ?, resolved_version = ?, resolved_at = ?, updated_at = ? WHERE id = ?`
        ).run(gap.suggestedCode, version, ts, ts, gap.id);
        resolvedGaps += 1;
      }
    }
    logAudit(db, {
      projectId: endpoint.project_id,
      actor: options.actor,
      action: 'ui_library.published',
      entityType: 'ui_library',
      entityId: library.id,
      payload: { version, items: doc.components.length + doc.scenes.length, resolvedGaps }
    });
  });
  return { version, resolvedGaps };
}

/** Copies a published version back into the draft (tokens stay as they are). */
export function restoreVersionToDraft(db: DatabaseSync, endpoint: EndpointRow, library: UiLibraryRecord, version: number, actor: string): void {
  const snap = getPublishedSnapshot(db, endpoint.id, version);
  if (!snap) throw new UiLibraryError(`版本 v${version} 不存在`, 404);
  tx(db, () => {
    db.prepare('DELETE FROM ui_library_items WHERE library_id = ?').run(library.id);
    insertItems(db, library.id, 'component', snap.doc.components);
    insertItems(db, library.id, 'scene', snap.doc.scenes, snap.doc.components.length);
    db.prepare('UPDATE ui_libraries SET base_css = ?, base_js = ?, meta_json = ?, name = CASE WHEN ? <> \'\' THEN ? ELSE name END, draft_dirty = 1, updated_at = ? WHERE id = ?').run(
      snap.doc.baseCss,
      snap.doc.baseJs ?? '',
      JSON.stringify({ rules: snap.doc.rules ?? [], glossary: snap.doc.glossary ?? {} }),
      snap.doc.name,
      snap.doc.name,
      nowIso(),
      library.id
    );
    logAudit(db, {
      projectId: endpoint.project_id,
      actor,
      action: 'ui_library.restored_to_draft',
      entityType: 'ui_library',
      entityId: library.id,
      payload: { version }
    });
  });
}

// ── Import / export ──────────────────────────────────────────────────────────

/** Identifies the draft state a dry-run saw; the real import must see the same one. */
function draftFingerprint(library: UiLibraryRecord | null, items: UiLibraryItemRecord[]): string {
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

interface ImportPrecondition {
  dryRun?: boolean;
  expectedDraftToken?: string;
  applyTokens?: boolean;
}

function previewToken(
  endpoint: EndpointRow, library: UiLibraryRecord | null, items: UiLibraryItemRecord[],
  operation: unknown, options: ImportPrecondition, colors: Record<string, unknown> | undefined, errors: UiLibraryIssue[]
): { draftToken?: string } {
  const draftToken = sha256(JSON.stringify([
    endpoint.id, endpoint.kind, draftFingerprint(library, items), operation, options.applyTokens === true, options.applyTokens ? colors : null
  ]));
  if (options.dryRun) return errors.length ? {} : { draftToken };
  if (options.expectedDraftToken !== draftToken) {
    errors.push({ path: 'draftToken', message: options.expectedDraftToken
      ? '草稿、文件或导入方式在预检之后有变化，请重新预检再导入'
      : '请先预检（dryRun），再带上预检返回的 draftToken 导入' });
  }
  return {};
}

function sameItem(a: UiLibraryComponentDoc | UiLibrarySceneDoc, b: UiLibraryComponentDoc | UiLibrarySceneDoc): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function finishLibraryImport(
  db: DatabaseSync, endpoint: EndpointRow, input: { actor: string; note?: string },
  report: IncrementalLibraryReport | UiLibraryImportReport, beforeDraftToken: string | null
): void {
  const library = getLibrary(db, endpoint.id)!;
  const items = listItems(db, library.id);
  const colors = currentTokens(db, endpoint.project_id, endpoint.id);
  // Check the actual resolved theme and saved items before committing, including partial token-scale updates.
  const saved = assembleDraftDocument(endpoint, library, items.map(i => ({ kind: i.kind, doc: itemToDoc(i) })), colors);
  if (exceedsDocumentLimit(saved, library.publishedVersion + 1)) throw new UiLibraryError(DOCUMENT_SIZE_ERROR, 413);
  const note = input.note?.trim().slice(0, 500);
  logAudit(db, {
    projectId: endpoint.project_id,
    actor: input.actor,
    action: 'ui_library.imported',
    entityType: 'ui_library',
    entityId: library.id,
    payload: {
      mode: report.mode,
      added: report.added.length,
      updated: report.updated.length,
      removed: report.removed.length,
      changedCodes: { added: report.added, updated: report.updated, removed: report.removed },
      tokensChanged: report.tokensChanged,
      settingsChanged: report.settingsChanged,
      beforeDraftToken,
      afterDraftToken: publicationDraftToken(db, endpoint, library, items, colors),
      ...(note ? { note } : {})
    }
  });
}

/**
 * Validates and (unless dryRun) writes an import document into the draft. Creates the library
 * when the endpoint has none. Never publishes.
 */
export function importLibraryDocument(
  db: DatabaseSync,
  endpoint: EndpointRow,
  raw: unknown,
  /** applyTokens: write the file's colours into the endpoint style kit (off by default). */
  options: ImportPrecondition & {
    mode?: UiLibraryImportMode;
    note?: string;
    actor: string;
    /** Package import: conversion notes and controls the package marks as missing. */
    extraWarnings?: UiLibraryIssue[];
    extraErrors?: UiLibraryIssue[];
    missingControls?: Array<{ code: string; scene: string }>;
  }
): UiLibraryImportReport {
  if (!options.dryRun && !db.isTransaction) return tx(db, () => importLibraryDocument(db, endpoint, raw, options));
  const mode: UiLibraryImportMode = options.mode === 'replace' ? 'replace' : 'merge';
  const library = getLibrary(db, endpoint.id);
  const existing = library ? listItems(db, library.id) : [];
  const existingDocs = new Map(existing.map(i => [i.code, { kind: i.kind, doc: itemToDoc(i) }]));
  const validated = validateUiLibraryDocument(raw, {
    endpointKind: endpoint.kind,
    existingComponentCodes: mode === 'merge' ? existing.filter(i => i.kind === 'component').map(i => i.code) : []
  });
  const { doc } = validated;
  const errors = [...(options.extraErrors ?? []), ...validated.errors];
  const warnings = [...(options.extraWarnings ?? []), ...validated.warnings];

  const added: string[] = [];
  const updated: string[] = [];
  let unchanged = 0;
  const incoming: DraftEntry[] = [
    ...doc.components.map(d => ({ kind: 'component' as const, doc: d })),
    ...doc.scenes.map(d => ({ kind: 'scene' as const, doc: d }))
  ];
  for (const it of incoming) {
    const prev = existingDocs.get(it.doc.code);
    if (!prev) added.push(it.doc.code);
    else if (prev.kind !== it.kind && mode === 'merge') errors.push({ path: it.doc.code, message: `编号 ${it.doc.code} 在库里是${prev.kind === 'scene' ? '场景页' : '控件'}，不能改类型` });
    else if (sameItem(prev.doc, it.doc)) unchanged += 1;
    else updated.push(it.doc.code);
  }
  const incomingCodes = new Set(incoming.map(i => i.doc.code));
  const removed = mode === 'replace' ? existing.filter(i => !incomingCodes.has(i.code)).map(i => i.code) : [];
  const finalCount = mode === 'replace' ? incoming.length : existing.length + added.length;
  if (finalCount > UI_LIBRARY_LIMITS.items) {
    errors.push({ path: '', message: `导入后库里会有 ${finalCount} 个条目，超过上限 ${UI_LIBRARY_LIMITS.items}` });
  }
  if (mode === 'merge') {
    // Scenes kept from the draft must still find their whitelisted components.
    const finalComponents = new Set([...existing.filter(i => i.kind === 'component').map(i => i.code), ...doc.components.map(c => c.code)]);
    for (const s of existing.filter(i => i.kind === 'scene' && !incomingCodes.has(i.code))) {
      for (const c of s.allowedComponents) if (!finalComponents.has(c)) errors.push({ path: s.code, message: `库里场景页 ${s.code} 的可用控件 ${c} 不存在` });
    }
  }
  const palette = importPalette(db, endpoint, validated, options.applyTokens);
  const rawObj = (raw ?? {}) as Record<string, unknown>;
  const replace = mode === 'replace';
  const settings = {
    name: doc.name || library?.name || `${endpoint.name}界面库`,
    baseCss: replace || typeof rawObj.baseCss === 'string' ? doc.baseCss : library?.baseCss ?? '',
    baseJs: replace || typeof rawObj.baseJs === 'string' ? doc.baseJs ?? '' : library?.baseJs ?? '',
    rules: replace || rawObj.rules !== undefined ? doc.rules ?? [] : library?.rules ?? [],
    glossary: replace || rawObj.glossary !== undefined ? doc.glossary ?? {} : library?.glossary ?? {}
  };
  const settingsChanged = !library || settings.name !== library.name || settings.baseCss !== library.baseCss ||
    settings.baseJs !== library.baseJs || JSON.stringify(settings.rules) !== JSON.stringify(library.rules) ||
    JSON.stringify(settings.glossary) !== JSON.stringify(library.glossary);
  const retained = replace ? [] : existing.filter(i => !incomingCodes.has(i.code)).map(i => existingDocs.get(i.code)!);
  const projected = assembleDraftDocument(endpoint, settings, [...retained, ...incoming], palette.after);
  if (Buffer.byteLength(JSON.stringify(raw) ?? '') > UI_LIBRARY_LIMITS.docBytes || exceedsDocumentLimit(projected, (library?.publishedVersion ?? 0) + 1)) {
    errors.push({ path: 'document', message: DOCUMENT_SIZE_ERROR });
  }
  const precondition = previewToken(endpoint, library, existing, [mode, raw, options.missingControls ?? []], options, palette.before, errors);
  const report: UiLibraryImportReport = {
    ok: errors.length === 0,
    mode, errors, warnings, added, updated, removed, unchanged,
    tokensChanged: palette.tokensChanged, settingsChanged, ...precondition
  };
  if (!report.ok || options.dryRun) return report;

  tx(db, () => {
    let lib = library;
    if (!lib) {
      const id = createId('uil');
      const ts = nowIso();
      db.prepare(
        `INSERT INTO ui_libraries (id, project_id, endpoint_id, name, base_css, published_version, draft_dirty, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', 0, 1, ?, ?)`
      ).run(id, endpoint.project_id, endpoint.id, doc.name || `${endpoint.name}界面库`, ts, ts);
      lib = getLibrary(db, endpoint.id)!;
    }
    // Reordering a replacement is a draft edit even when every item is identical.
    const reordered = replace && (['component', 'scene'] as const).some(kind =>
      JSON.stringify(existing.filter(i => i.kind === kind).map(i => i.code)) !==
      JSON.stringify(incoming.filter(i => i.kind === kind).map(i => i.doc.code)));
    const itemsChanged = Boolean(added.length || updated.length || removed.length || reordered);
    if (itemsChanged) {
      if (replace) db.prepare('DELETE FROM ui_library_items WHERE library_id = ?').run(lib.id);
      const nextOrder = replace ? 0 : (db.prepare(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM ui_library_items WHERE library_id = ?'
      ).get(lib.id) as { n: number }).n;
      insertItems(db, lib.id, 'component', doc.components, nextOrder);
      insertItems(db, lib.id, 'scene', doc.scenes, nextOrder + doc.components.length);
    }
    if (settingsChanged || itemsChanged) {
      db.prepare(`UPDATE ui_libraries SET name=?, base_css=?, base_js=?, meta_json=?, draft_dirty=1, updated_at=? WHERE id=?`).run(
        settings.name, settings.baseCss, settings.baseJs, JSON.stringify({ rules: settings.rules, glossary: settings.glossary }), nowIso(), lib.id);
    }
    if (palette.tokensChanged) persistEndpointStyleKit(db, endpoint.project_id, endpoint, palette.patch, options.actor);
    finishLibraryImport(db, endpoint, options, report, library ? publicationDraftToken(db, endpoint, library, existing, palette.before) : null);
    for (const miss of options.missingControls ?? []) {
      reportGap(db, endpoint, { suggestedCode: miss.code, purpose: `场景页 ${miss.scene} 需要的控件 ${miss.code}`, actor: options.actor });
    }
  });
  return report;
}

export interface IncrementalLibraryUpdateInput extends ImportPrecondition {
  name?: unknown;
  baseCss?: unknown;
  baseJs?: unknown;
  rules?: unknown;
  glossary?: unknown;
  tokens?: unknown;
  components?: unknown[];
  scenes?: unknown[];
  deleteCodes?: unknown[];
  note?: string;
  actor: string;
}

export type IncrementalLibraryReport = Omit<UiLibraryImportReport, 'mode'> & {
  mode: 'incremental';
};

/**
 * Validates and applies an incremental draft update (single/multiple components or scenes,
 * deletions, baseCss/baseJs/rules/glossary/name). Auto-creates the library if absent.
 */
export function applyIncrementalLibraryUpdate(
  db: DatabaseSync,
  endpoint: EndpointRow,
  input: IncrementalLibraryUpdateInput
): IncrementalLibraryReport {
  if (!input.dryRun && !db.isTransaction) return tx(db, () => applyIncrementalLibraryUpdate(db, endpoint, input));
  const library = getLibrary(db, endpoint.id);
  const existing = library ? listItems(db, library.id) : [];
  const existingByCode = new Map(existing.map(i => [i.code, { record: i, doc: itemToDoc(i) }]));
  const errors: UiLibraryIssue[] = [];
  const warnings: UiLibraryIssue[] = [];

  if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim())) {
    errors.push({ path: 'name', message: '库名称须为非空字符串' });
  }
  if (input.baseCss !== undefined && typeof input.baseCss !== 'string') {
    errors.push({ path: 'baseCss', message: 'baseCss 须为字符串' });
  }

  const metaDocInput: Record<string, unknown> = {
    format: UI_LIBRARY_FORMAT,
    formatVersion: UI_LIBRARY_FORMAT_VERSION,
    ...(typeof input.name === 'string' && input.name.trim() ? { name: input.name.trim() } : {}),
    ...(typeof input.baseCss === 'string' ? { baseCss: input.baseCss } : {}),
    ...(input.baseJs !== undefined ? { baseJs: input.baseJs } : {}),
    ...(input.rules !== undefined ? { rules: input.rules } : {}),
    ...(input.glossary !== undefined ? { glossary: input.glossary } : {}),
    ...(input.tokens !== undefined ? { tokens: input.tokens } : {})
  };
  const metaValidated = validateUiLibraryDocument(metaDocInput, { endpointKind: endpoint.kind });
  errors.push(...metaValidated.errors);
  warnings.push(...metaValidated.warnings);

  const deleteCodes: string[] = [];
  if (input.deleteCodes !== undefined) {
    if (!Array.isArray(input.deleteCodes)) {
      errors.push({ path: 'deleteCodes', message: 'deleteCodes 须为字符串数组' });
    } else {
      input.deleteCodes.forEach((c, i) => {
        const code = typeof c === 'string' ? c.trim() : '';
        if (!code) errors.push({ path: `deleteCodes[${i}]`, message: '编号不能为空' });
        else if (!existingByCode.has(code)) errors.push({ path: `deleteCodes[${i}]`, message: `要删除的条目 ${code} 不存在` });
        else if (!deleteCodes.includes(code)) deleteCodes.push(code);
      });
    }
  }
  const deleteSet = new Set(deleteCodes);

  type NormalizedBatchEntry = {
    kind: UiLibraryItemKind;
    doc: UiLibraryComponentDoc | UiLibrarySceneDoc;
    previousCode?: string;
    fromGapId?: string;
    sortOrder?: number;
  };
  const batch: NormalizedBatchEntry[] = [];
  const batchSeen = new Map<string, string>();
  const renameFromSeen = new Map<string, string>();

  const ingest = (list: unknown[] | undefined, kind: UiLibraryItemKind, prefix: string) => {
    for (const [i, raw] of (list ?? []).entries()) {
      const path = `${prefix}[${i}]`;
      const doc = kind === 'component' ? normalizeComponent(raw, path, errors, warnings) : normalizeScene(raw, path, errors, warnings);
      if (!doc) continue;
      const rawObj = raw as Record<string, unknown>;
      const previousCode = typeof rawObj.previousCode === 'string' && rawObj.previousCode.trim() ? rawObj.previousCode.trim() : undefined;
      const fromGapId = kind === 'component' && typeof rawObj.fromGapId === 'string' && rawObj.fromGapId.trim() ? rawObj.fromGapId.trim() : undefined;

      if (batchSeen.has(doc.code)) {
        errors.push({ path: `${path}.code`, message: `编号 ${doc.code} 与 ${batchSeen.get(doc.code)} 重复` });
        continue;
      }
      batchSeen.set(doc.code, path);

      if (previousCode) {
        if (renameFromSeen.has(previousCode)) {
          errors.push({ path: `${path}.previousCode`, message: `previousCode ${previousCode} 重复` });
          continue;
        }
        renameFromSeen.set(previousCode, path);
        const prev = existingByCode.get(previousCode);
        if (!prev) {
          errors.push({ path: `${path}.previousCode`, message: `要重命名的条目 ${previousCode} 不存在` });
          continue;
        }
        if (prev.record.kind !== kind) {
          errors.push({ path: `${path}.previousCode`, message: `编号 ${previousCode} 在库里是${prev.record.kind === 'scene' ? '场景页' : '控件'}，不能改类型` });
          continue;
        }
        if (deleteSet.has(previousCode)) {
          errors.push({ path: `${path}.previousCode`, message: `条目 ${previousCode} 同时在 deleteCodes 中` });
          continue;
        }
        if (previousCode !== doc.code && existingByCode.has(doc.code) && !deleteSet.has(doc.code)) {
          errors.push({ path: `${path}.code`, message: `编号 ${doc.code} 已被占用` });
          continue;
        }
        batch.push({ kind, doc, previousCode, fromGapId, sortOrder: prev.record.sortOrder });
      } else {
        const prev = existingByCode.get(doc.code);
        if (prev && prev.record.kind !== kind && !deleteSet.has(doc.code)) {
          errors.push({ path: `${path}.code`, message: `编号 ${doc.code} 在库里是${prev.record.kind === 'scene' ? '场景页' : '控件'}，不能改类型` });
          continue;
        }
        batch.push({ kind, doc, fromGapId, sortOrder: prev?.record.sortOrder });
      }
    }
  };

  ingest(input.components, 'component', 'components');
  ingest(input.scenes, 'scene', 'scenes');

  const removedCodes = new Set<string>([...deleteCodes]);
  for (const b of batch) {
    if (b.previousCode && b.previousCode !== b.doc.code) removedCodes.add(b.previousCode);
  }
  const surviving = existing.filter(i => !removedCodes.has(i.code) && !batchSeen.has(i.code));
  const finalComponents = new Set<string>([
    ...surviving.filter(i => i.kind === 'component').map(i => i.code),
    ...batch.filter(b => b.kind === 'component').map(b => b.doc.code)
  ]);

  for (const b of batch) {
    if (b.kind !== 'scene') continue;
    for (const c of (b.doc as UiLibrarySceneDoc).allowedComponents) {
      if (!finalComponents.has(c)) {
        errors.push({ path: `${b.doc.code}.allowedComponents`, message: `可用控件 ${c} 不在库里` });
      }
    }
  }
  for (const s of surviving.filter(i => i.kind === 'scene')) {
    for (const c of s.allowedComponents) {
      if (!finalComponents.has(c)) {
        errors.push({ path: s.code, message: `库里场景页 ${s.code} 的可用控件 ${c} 不存在` });
      }
    }
  }

  const finalCount = surviving.length + batch.length;
  if (finalCount > UI_LIBRARY_LIMITS.items) {
    errors.push({ path: '', message: `更新后库里会有 ${finalCount} 个条目，超过上限 ${UI_LIBRARY_LIMITS.items}` });
  }

  const added: string[] = [];
  const updated: string[] = [];
  let unchanged = 0;
  for (const b of batch) {
    const prevKey = b.previousCode ?? b.doc.code;
    const prev = existingByCode.get(prevKey);
    if (!prev) added.push(b.doc.code);
    else if (b.previousCode && b.previousCode !== b.doc.code) updated.push(b.doc.code);
    else if (sameItem(prev.doc, b.doc)) unchanged += 1;
    else updated.push(b.doc.code);
  }

  const palette = importPalette(db, endpoint, metaValidated, input.applyTokens);

  const nextName = typeof input.name === 'string' && input.name.trim() ? metaValidated.doc.name : library?.name ?? `${endpoint.name}界面库`;
  const nextBaseCss = typeof input.baseCss === 'string' ? metaValidated.doc.baseCss : library ? extractRootTokenDefaults(library.baseCss).css : '';
  const nextBaseJs = typeof input.baseJs === 'string' ? metaValidated.doc.baseJs ?? '' : library?.baseJs ?? '';
  const nextRules = input.rules !== undefined ? metaValidated.doc.rules ?? [] : library?.rules ?? [];
  const nextGlossary = input.glossary !== undefined ? metaValidated.doc.glossary ?? {} : library?.glossary ?? {};
  const settingsChanged =
    JSON.stringify([nextName, nextBaseCss, nextBaseJs, nextRules, nextGlossary]) !==
    JSON.stringify([
      library?.name ?? '',
      library ? extractRootTokenDefaults(library.baseCss).css : '',
      library?.baseJs ?? '',
      library?.rules ?? [],
      library?.glossary ?? {}
    ]);

  const retained = surviving.map(i => ({ kind: i.kind, doc: existingByCode.get(i.code)!.doc }));
  const projected = assembleDraftDocument(endpoint, {
    name: nextName, baseCss: nextBaseCss, baseJs: nextBaseJs, rules: nextRules, glossary: nextGlossary
  }, [...retained, ...batch], palette.after);
  if (exceedsDocumentLimit(projected, (library?.publishedVersion ?? 0) + 1)) errors.push({ path: 'document', message: DOCUMENT_SIZE_ERROR });
  const operation = ['incremental', input.name, input.baseCss, input.baseJs, input.rules, input.glossary, input.tokens,
    input.components, input.scenes, input.deleteCodes];
  const precondition = previewToken(endpoint, library, existing, operation, input, palette.before, errors);
  const report: IncrementalLibraryReport = {
    ...precondition,
    ok: errors.length === 0,
    mode: 'incremental',
    errors,
    warnings,
    added,
    updated,
    removed: [...removedCodes],
    unchanged,
    tokensChanged: palette.tokensChanged,
    settingsChanged
  };
  if (!report.ok || input.dryRun) return report;

  tx(db, () => {
    let lib = library;
    const ts = nowIso();
    if (!lib) {
      const id = createId('uil');
      db.prepare(
        `INSERT INTO ui_libraries (id, project_id, endpoint_id, name, base_css, published_version, draft_dirty, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', 0, 1, ?, ?)`
      ).run(id, endpoint.project_id, endpoint.id, nextName, ts, ts);
      lib = getLibrary(db, endpoint.id)!;
    }

    for (const code of removedCodes) {
      db.prepare('DELETE FROM ui_library_items WHERE library_id = ? AND code = ?').run(lib.id, code);
    }

    let nextOrder = (
      db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM ui_library_items WHERE library_id = ?').get(lib.id) as { n: number }
    ).n;
    for (const entry of batch) {
      const order = entry.sortOrder !== undefined ? entry.sortOrder : nextOrder++;
      const prev = existingByCode.get(entry.doc.code);
      if (!prev || prev.record.kind !== entry.kind || removedCodes.has(entry.doc.code) || !sameItem(prev.doc, entry.doc)) {
        insertItems(db, lib.id, entry.kind, [entry.doc], order);
      }
      if (entry.fromGapId && entry.kind === 'component') {
        db.prepare(`UPDATE ui_library_gaps SET suggested_code = ?, updated_at = ? WHERE id = ? AND endpoint_id = ? AND status = 'open'`).run(
          entry.doc.code,
          ts,
          entry.fromGapId,
          lib.endpointId
        );
      }
    }

    if (settingsChanged || added.length || updated.length || removedCodes.size) {
      db.prepare(`UPDATE ui_libraries SET name=?, base_css=?, base_js=?, meta_json=?, draft_dirty=1, updated_at=? WHERE id=?`).run(
        nextName, nextBaseCss, nextBaseJs, JSON.stringify({ rules: nextRules, glossary: nextGlossary }), ts, lib.id);
    }

    if (palette.tokensChanged) persistEndpointStyleKit(db, endpoint.project_id, endpoint, palette.patch, input.actor);
    finishLibraryImport(db, endpoint, input, report, library ? publicationDraftToken(db, endpoint, library, existing, palette.before) : null);
  });

  return report;
}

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
              (SELECT content FROM working_drafts d WHERE d.entity_type = 'page_html' AND d.entity_id = p.id AND d.slot = 'current') AS html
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
