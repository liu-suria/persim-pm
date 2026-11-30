import type { DatabaseSync } from 'node:sqlite';
import { type UiLibraryImportMode, type UiLibraryImportReport, type UiLibraryIssue } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { persistEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { UI_LIBRARY_LIMITS, validateUiLibraryDocument } from './document.js';
import {
  type EndpointRow,
  tx,
  getLibrary,
  listItems,
  itemToDoc,
  importPalette,
  type DraftEntry,
  assembleDraftDocument,
  exceedsDocumentLimit,
  DOCUMENT_SIZE_ERROR,
  insertItems,
  publicationDraftToken
} from './library-store.js';
import { reportGap } from './library-runtime.js';
import { type ImportPrecondition, previewToken, sameItem, finishLibraryImport } from './library-import-common.js';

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
