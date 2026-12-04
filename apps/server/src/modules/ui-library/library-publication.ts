import { UiLibraryError } from '../templates/template-validation.js';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  UI_LIBRARY_FORMAT,
  UI_LIBRARY_FORMAT_VERSION,
  type UiLibraryItemKind,
  type UiLibraryItemRecord,
  type UiLibraryIssue,
  type UiLibraryRecord,
  type UiLibrarySceneDoc
} from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { persistEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { UI_LIBRARY_LIMITS, normalizeComponent, normalizeScene, validateUiLibraryDocument } from './document.js';
import { starterItems } from './starter-kit.js';
import { uiLibraryFamily } from '@persim/shared';
import {
  type EndpointRow,
  parseJson,
  tx,
  getLibrary,
  listItems,
  listGaps,
  touchLibrary,
  buildDraftDocument,
  exceedsDocumentLimit,
  DOCUMENT_SIZE_ERROR,
  contentHash,
  getPublishedSnapshot,
  insertItems,
  publicationDraftToken
} from './library-store.js';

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
/** Create an endpoint library from its starter kit and optional global template. */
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

  const family = uiLibraryFamily(endpoint.kind);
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
  if (!db.isTransaction) return tx(db, () => syncStarterKitToLibrary(db, endpoint, actor));
  const library = getLibrary(db, endpoint.id);
  if (!library) throw new UiLibraryError('该端还没有界面库', 404);
  const existing = new Set(listItems(db, library.id).map(i => i.code));
  const family = uiLibraryFamily(endpoint.kind);
  const { components, scenes } = starterItems(family);
  const missingComponents = components.filter(c => !existing.has(c.code));
  const missingScenes = scenes.filter(s => !existing.has(s.code));
  if (missingComponents.length === 0 && missingScenes.length === 0) {
    return { addedComponents: [], addedScenes: [], totalAdded: 0 };
  }
  if (existing.size + missingComponents.length + missingScenes.length > UI_LIBRARY_LIMITS.items) {
    throw new UiLibraryError('补全后组件与场景数量超出限制', 413);
  }
  const maxOrder = (
    db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM ui_library_items WHERE library_id = ?').get(library.id) as { m: number }
  ).m;
  if (missingComponents.length > 0) insertItems(db, library.id, 'component', missingComponents, maxOrder + 1);
  if (missingScenes.length > 0) insertItems(db, library.id, 'scene', missingScenes, maxOrder + 1 + missingComponents.length);
  if (exceedsDocumentLimit(buildDraftDocument(db, endpoint, library), library.publishedVersion + 1)) {
    throw new UiLibraryError(DOCUMENT_SIZE_ERROR, 413);
  }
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
