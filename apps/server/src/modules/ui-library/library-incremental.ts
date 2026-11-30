import type { DatabaseSync } from 'node:sqlite';
import {
  UI_LIBRARY_FORMAT,
  UI_LIBRARY_FORMAT_VERSION,
  type UiLibraryComponentDoc,
  type UiLibraryItemKind,
  type UiLibraryIssue,
  type UiLibrarySceneDoc,
  extractRootTokenDefaults
} from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { persistEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { UI_LIBRARY_LIMITS, normalizeComponent, normalizeScene, validateUiLibraryDocument } from './document.js';
import {
  type EndpointRow,
  tx,
  getLibrary,
  listItems,
  itemToDoc,
  importPalette,
  assembleDraftDocument,
  exceedsDocumentLimit,
  DOCUMENT_SIZE_ERROR,
  insertItems,
  publicationDraftToken
} from './library-store.js';
import {
  type ImportPrecondition,
  previewToken,
  sameItem,
  finishLibraryImport,
  type IncrementalLibraryReport
} from './library-import-common.js';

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
