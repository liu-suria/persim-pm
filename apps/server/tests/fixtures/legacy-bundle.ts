import type { DatabaseSync } from 'node:sqlite';
import { withPageFileTransaction } from '../../src/modules/drafts/page-files.js';
import { externalDraftPrecondition, saveWorkingDraft } from '../../src/modules/drafts/service.js';

export interface LegacyBundleInput {
  content?: string;
  entries?: unknown;
  assets?: unknown;
  expectedRevision?: string | null;
  entryFile?: string;
}

/**
 * Product tools no longer write legacy multi-file bundles (pure v2). Older projects still hold
 * bundles on disk, and the file kernel still stores, restores, freezes and recovers them, so tests
 * of that kernel write a bundle through it directly, the way the retired product-tool path did.
 */
export function writeLegacyBundle(
  db: DatabaseSync,
  assetsRoot: string,
  target: { projectId: string; pageId: string },
  input: LegacyBundleInput
) {
  return withPageFileTransaction(db, assetsRoot, stage => {
    const entryFile = input.entryFile
      ?? String(db.prepare('SELECT entry_file FROM pages WHERE id=?').get(target.pageId)?.entry_file ?? 'index.html');
    const content = stage({
      ...target, entryFile, html: input.content, entries: input.entries, assets: input.assets, mirrorIndex: true
    });
    return saveWorkingDraft(db, {
      ...externalDraftPrecondition(input.expectedRevision ?? null, assetsRoot),
      projectId: target.projectId, entityType: 'page_html', entityId: target.pageId, content, note: '', updatedBy: 'fixture'
    });
  });
}
