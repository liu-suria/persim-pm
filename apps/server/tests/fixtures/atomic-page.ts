import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { pageEndpointKind } from '@persim/shared';
import { commitAtomicPage } from '../../src/modules/prototype-v2/commit.js';
import { prepareAtomicPage } from '../../src/modules/prototype-v2/prepare.js';

/**
 * Saves page content the only way the product does: as an atomic v2 package committed through the write
 * kernel (a first save creates the head, later saves move it). Replaces the retired legacy page_html draft
 * save in fixtures; fails the test if the HTML does not pass the gate.
 */
export function saveAtomicPage(
  db: DatabaseSync,
  pageId: string,
  html: string,
  options: { assets?: Record<string, Uint8Array>; actor?: string } = {}
) {
  const page = db
    .prepare('SELECT p.project_id, e.kind FROM pages p LEFT JOIN endpoints e ON e.id = p.endpoint_id WHERE p.id = ?')
    .get(pageId) as { project_id: string; kind: string | null } | undefined;
  assert.ok(page, 'page ' + pageId + ' exists');
  const prepared = prepareAtomicPage(db, {
    projectId: page.project_id,
    pageId,
    html,
    assets: options.assets,
    endpointKind: pageEndpointKind(page.kind),
  });
  assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
  return commitAtomicPage(db, prepared, {
    projectId: page.project_id,
    pageId,
    actor: options.actor ?? 'test',
    origin: 'editor',
  });
}
