import { isValidViewKey } from '@persim/shared';
import { expect, test, type APIRequestContext, type PlaywrightWorkerArgs } from '@playwright/test';
import { issueDevToken } from './dev-token';

export type V2View = { key: string; title: string; body: string; default?: boolean };

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A single-source v2 page: one index.html whose screens are `<template data-view>`, addressed by view key.
 * Titles are text (escaped); `body` is an HTML fragment.
 */
export function v2PageHtml(views: V2View[]): string {
  for (const v of views) expect(isValidViewKey(v.key), 'view key ' + v.key).toBe(true);
  const templates = views
    .map(v => `<template data-view="${v.key}" data-view-title="${escapeHtml(v.title)}"${v.default ? ' data-default' : ''}>${v.body}</template>`)
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(views[0]?.title ?? 'page')}</title></head><body>
<div data-view-outlet></div>
${templates}
</body></html>`;
}

async function callTool(mcp: APIRequestContext, url: string, headers: Record<string, string>, name: string, args: Record<string, unknown>) {
  const res = await mcp.post(url, { headers, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
  const rpc = await res.json();
  expect(rpc.result?.isError, name + ' ' + JSON.stringify(rpc)).toBeFalsy();
  return JSON.parse(rpc.result.content[0].text);
}

/**
 * Creates a page through Product MCP the way an agent does: page info with `create_or_update_page`, then its
 * prototype as one v2 index.html with `save_page_draft`. Returns the page id; finalize it before a release.
 */
export async function createV2PageViaMcp(
  mcp: APIRequestContext,
  opts: { url: string; token: string; requirementId: string; code: string; title: string; views: V2View[] }
): Promise<string> {
  const headers = { authorization: 'Bearer ' + opts.token };
  // Built (and its view keys checked) before the page exists, so a bad fixture leaves no empty page behind.
  const content = v2PageHtml(opts.views);
  const created = await callTool(mcp, opts.url, headers, 'create_or_update_page', {
    requirementId: opts.requirementId, code: opts.code, title: opts.title,
  });
  const pageId = (created.page?.id ?? created.pageId) as string;
  expect(pageId).toBeTruthy();
  await callTool(mcp, opts.url, headers, 'save_page_draft', { pageId, content });
  return pageId;
}

/**
 * Gives pages that already exist (e.g. made through the workbench API with an endpoint) a
 * one-screen v2 prototype each, saved through Product MCP `save_page_draft` as an agent does.
 * Pages without a package cannot be finalized or released.
 */
export async function saveOneScreenDraftsViaMcp(
  request: APIRequestContext,
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string | undefined,
  projectId: string,
  pages: Array<{ id: string; title: string }>,
) {
  const token = await issueDevToken(request, playwright, baseURL, projectId, { track: 'product', label: 'e2e-v2-draft' });
  const mcp = await playwright.request.newContext({ baseURL: test.info().config.metadata.apiURL });
  try {
    const headers = { authorization: 'Bearer ' + token };
    for (const page of pages) {
      const content = v2PageHtml([{ key: 'main', title: page.title, body: '<main>' + escapeHtml(page.title) + '</main>', default: true }]);
      await callTool(mcp, '/mcp', headers, 'save_page_draft', { pageId: page.id, content });
    }
  } finally {
    await mcp.dispose();
  }
}

/** Finalizes the page's current v2 package as a version (what a release freezes). */
export async function finalizePage(request: APIRequestContext, pageId: string) {
  const res = await request.post('/api/milestones', { data: { entityType: 'page_html', entityId: pageId } });
  expect(res.ok(), 'finalize ' + pageId + ': ' + (await res.text())).toBeTruthy();
}
