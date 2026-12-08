import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { pageEndpointKind } from '@persim/shared';
import { commitAtomicPage } from '../../src/modules/prototype-v2/commit.js';
import { prepareAtomicPage } from '../../src/modules/prototype-v2/prepare.js';
import { readEditableDraft } from '../../src/modules/drafts/service.js';

/**
 * Fixtures that used to save page HTML through `PUT /api/drafts/page_html/:id` (now refused: page content is
 * atomic v2 only) route that call here: the content is committed as a v2 revision and the page's editable
 * draft is returned in the shape the old route answered with. Returns undefined for any other request.
 */
export function atomicPagePut(db: DatabaseSync, method: string, url: string, payload?: Record<string, unknown>) {
  const match = method === 'PUT' ? /^\/api\/drafts\/page_html\/([^/?]+)$/.exec(url) : null;
  if (!match) return undefined;
  const pageId = decodeURIComponent(match[1]!);
  saveAtomicPage(db, pageId, String(payload?.content ?? ''));
  return readEditableDraft(db, 'page_html', pageId);
}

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
