import type { DatabaseSync } from 'node:sqlite';
import {
  type UiLibraryComponentDoc,
  type UiLibraryImportReport,
  type UiLibraryItemRecord,
  type UiLibraryIssue,
  type UiLibraryRecord,
  type UiLibrarySceneDoc
} from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { sha256 } from '../../utils/ids.js';
import { UiLibraryError } from '../templates/template-validation.js';
import {
  type EndpointRow,
  getLibrary,
  listItems,
  itemToDoc,
  currentTokens,
  assembleDraftDocument,
  exceedsDocumentLimit,
  DOCUMENT_SIZE_ERROR,
  draftFingerprint,
  publicationDraftToken
} from './library-store.js';

export interface ImportPrecondition {
  dryRun?: boolean;
  expectedDraftToken?: string;
  applyTokens?: boolean;
}

export function previewToken(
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

export function sameItem(a: UiLibraryComponentDoc | UiLibrarySceneDoc, b: UiLibraryComponentDoc | UiLibrarySceneDoc): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function finishLibraryImport(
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

export type IncrementalLibraryReport = Omit<UiLibraryImportReport, 'mode'> & {
  mode: 'incremental';
};
