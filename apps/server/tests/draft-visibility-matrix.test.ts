import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

/**
 * Who sees which draft, read over HTTP and MCP:
 *
 *                         unpublished page draft  | published page (+ later draft) | PRD (confirmed + later draft) | other requirement
 *   workbench editor      draft (live)            | later draft (live)             | later draft (live)            | yes
 *   internal member (R1)  draft                   | confirmed only                 | confirmed only                | 403
 *   customer member (R1)  nothing                 | confirmed only                 | never the draft               | 403
 *   guest                 nothing                 | confirmed only                 | restricted                    | -
 *   dev/QA token (R1)     never                   | never the later draft          | confirmed only                | refused
 *   member MCP token (R1) -                       | -                              | working draft (internal role) | refused
 */
const password = 'Fixture-Only-Matrix';
const host = 'review.matrix.test';
type Body = Record<string, unknown>;

const PAGE_DRAFT = 'UNCONFIRMED-PAGE-DRAFT';
const PAGE_CONFIRMED = 'CONFIRMED-PAGE-BODY';
const PAGE_LATER = 'AFTER-CONFIRM-PAGE-DRAFT';
const PRD_CONFIRMED = 'CONFIRMED-PRD-TEXT';
const PRD_LATER = 'UNCONFIRMED-PRD-DRAFT';
const HIDDEN_PAGE = 'HIDDEN-REQ-PAGE-DRAFT';
const HIDDEN_PRD = 'HIDDEN-REQ-PRD-DRAFT';
const UNCONFIRMED = [PAGE_DRAFT, PAGE_LATER, PRD_LATER, HIDDEN_PAGE, HIDDEN_PRD];

describe('draft visibility matrix: viewer type x draft kind, over HTTP and MCP', () => {
  let app: FastifyInstance;
  let dir: string, admin: string, base: string;
  let visible: string, hidden: string, draftPage: string, publishedPage: string, hiddenPage: string;
  let internal: string, customer: string, guest: string, devToken: string, memberToken: string;

  const inject = (method: HTTPMethods, url: string, payload: Body | undefined, headers: Record<string, string>) =>
    app.inject({ method, url, payload, headers });
  async function ok(method: HTTPMethods, url: string, payload?: Body, cookie = admin, domain = 'localhost') {
    const res = await inject(method, url, payload, { cookie, host: domain });
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }
  async function login(url: string, username: string, domain: string) {
    const res = await inject('POST', url, { username, password }, { host: domain });
    assert.ok(res.statusCode < 300, res.body);
    const name = url.endsWith('review-login') ? 'suria_v2_member=' : 'suria_v2_session=';
    return String([res.headers['set-cookie']].flat().find(c => c?.startsWith(name))).split(';')[0];
  }
  async function member(username: string, role: string) {
    await ok('POST', base + '/members', { username, role, password, scopeType: 'requirement', scopeIds: [visible] });
    return login(base + '/review-login', username, host);
  }
  async function saveDraft(entityType: string, id: string, content: string) {
    const url = '/api/drafts/' + entityType + '/' + id;
    await ok('PUT', url, { content, expectedRevision: (await ok('GET', url)).revision });
  }
  const bearer = (token: string, url: string, payload?: Body) =>
    inject(payload ? 'POST' : 'GET', url, payload, { authorization: 'Bearer ' + token, host: 'localhost' });
  async function tool(token: string, url: string, name: string, args: Body) {
    const res = await bearer(token, url, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(res.statusCode, 200, res.body);
    return res.json().result as { isError?: boolean; content: Array<{ text: string }> };
  }
  const pageContent = (pageId: string, cookie: string, domain: string, live = false) =>
    inject('GET', `${base}/review-pages/${pageId}/content${live ? '?source=live' : ''}`, undefined, { cookie, host: domain });
  const prdContent = (reqId: string, cookie: string, domain: string, live = false) =>
    inject('GET', `${base}/review-requirements/${reqId}/content${live ? '?source=live' : ''}`, undefined, { cookie, host: domain });

  function sees(body: string, marker: string, who: string) {
    assert.ok(body.includes(marker), `${who} should see ${marker}: ${body.slice(0, 300)}`);
  }
  function seesNoDraft(body: string, who: string) {
    for (const marker of UNCONFIRMED) assert.ok(!body.includes(marker), `${who} must not see ${marker}`);
  }

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'persim-draft-matrix-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false, logger: false });
    const setup = await inject('POST', '/api/auth/setup', { username: 'admin', password }, { host: 'localhost' });
    assert.ok(setup.statusCode < 300, setup.body);
    admin = String([setup.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_session='))).split(';')[0];
    const project = (await ok('POST', '/api/projects', { name: 'Matrix', slug: 'matrix', publicDomain: host })).id;
    base = '/api/projects/' + project;
    visible = (await ok('POST', base + '/requirements', { title: 'Visible', code: 'R1' })).id;
    hidden = (await ok('POST', base + '/requirements', { title: 'Hidden', code: 'R2' })).id;

    // Unpublished page: a working draft, never confirmed.
    draftPage = (await ok('POST', `/api/requirements/${visible}/pages`, { title: 'Draft', code: 'P1', initialHtml: `<main>${PAGE_DRAFT}</main>` })).id;
    // Published page: confirmed, then edited again.
    publishedPage = (await ok('POST', `/api/requirements/${visible}/pages`, { title: 'Published', code: 'P2', initialHtml: `<main>${PAGE_CONFIRMED}</main>` })).id;
    await ok('POST', '/api/milestones', { entityType: 'page_html', entityId: publishedPage });
    // Page content is atomic v2 only: the later edit is a new head revision.
    saveAtomicPage(app.db, publishedPage, `<main>${PAGE_LATER}</main>`);
    // PRD: confirmed, then edited again.
    await saveDraft('requirement_prd', visible, PRD_CONFIRMED);
    await ok('POST', '/api/milestones', { entityType: 'requirement_prd', entityId: visible });
    await saveDraft('requirement_prd', visible, PRD_LATER);
    // A requirement outside every scoped viewer's grant.
    hiddenPage = (await ok('POST', `/api/requirements/${hidden}/pages`, { title: 'Hidden', code: 'P3', initialHtml: `<main>${HIDDEN_PAGE}</main>` })).id;
    await saveDraft('requirement_prd', hidden, HIDDEN_PRD);

    internal = await member('internal-pm', 'pm');
    customer = await member('customer', 'customer');
    const link = await ok('POST', base + '/guest-links', { scopeType: 'project', label: 'Matrix guest' });
    const entry = await inject('GET', link.sharePath, undefined, { host });
    guest = String([entry.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_guest='))).split(';')[0];
    const dev = await member('dev-qa', 'fullstack');
    devToken = (await ok('POST', base + '/review-dev-prompt', { requirementId: visible, track: 'fullstack' }, dev, host)).rawToken;
    memberToken = (await ok('POST', base + '/review-agent-token/rotate', {}, dev, host)).rawToken;
  });
  after(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('workbench editor sees every draft kind through the live source', async () => {
    sees((await pageContent(draftPage, admin, 'localhost', true)).body, PAGE_DRAFT, 'workbench');
    sees((await pageContent(publishedPage, admin, 'localhost', true)).body, PAGE_LATER, 'workbench');
    sees((await pageContent(publishedPage, admin, 'localhost')).body, PAGE_CONFIRMED, 'workbench (confirmed view)');
    sees((await prdContent(visible, admin, 'localhost', true)).body, PRD_LATER, 'workbench');
    sees((await pageContent(hiddenPage, admin, 'localhost', true)).body, HIDDEN_PAGE, 'workbench');
    sees((await prdContent(hidden, admin, 'localhost', true)).body, HIDDEN_PRD, 'workbench');
    sees(JSON.stringify(await ok('GET', '/api/drafts/requirement_prd/' + visible)), PRD_LATER, 'workbench draft API');
  });

  it('internal member in scope sees the unpublished draft, but confirmed content wherever a confirmation exists', async () => {
    sees((await pageContent(draftPage, internal, host)).body, PAGE_DRAFT, 'internal member');
    const published = (await pageContent(publishedPage, internal, host, true)).body;
    sees(published, PAGE_CONFIRMED, 'internal member');
    assert.ok(!published.includes(PAGE_LATER), 'the review host never switches to the live source');
    const prd = (await prdContent(visible, internal, host, true)).body;
    sees(prd, PRD_CONFIRMED, 'internal member');
    assert.ok(!prd.includes(PRD_LATER));
    assert.equal((await pageContent(hiddenPage, internal, host)).statusCode, 403);
    assert.equal((await prdContent(hidden, internal, host)).statusCode, 403);
  });

  it('customer member in scope sees only confirmed content', async () => {
    const draft = await pageContent(draftPage, customer, host, true);
    assert.equal(draft.statusCode, 200);
    seesNoDraft(draft.body, 'customer');
    const published = (await pageContent(publishedPage, customer, host, true)).body;
    sees(published, PAGE_CONFIRMED, 'customer');
    seesNoDraft(published, 'customer');
    seesNoDraft((await prdContent(visible, customer, host, true)).body, 'customer');
    assert.equal((await pageContent(hiddenPage, customer, host)).statusCode, 403);
    assert.equal((await prdContent(hidden, customer, host)).statusCode, 403);
  });

  it('guest sees only confirmed pages and no PRD text', async () => {
    seesNoDraft((await pageContent(draftPage, guest, host, true)).body, 'guest');
    const published = (await pageContent(publishedPage, guest, host, true)).body;
    sees(published, PAGE_CONFIRMED, 'guest');
    seesNoDraft(published, 'guest');
    const prd = await prdContent(visible, guest, host, true);
    assert.equal(prd.json().previewSource, 'restricted');
    assert.ok(!prd.body.includes(PRD_CONFIRMED));
    seesNoDraft(prd.body, 'guest');
    seesNoDraft((await pageContent(hiddenPage, guest, host)).body, 'guest');
  });

  it('dev/QA token reads confirmed content only, over REST and dev MCP, within its requirement', async () => {
    const handoff = await bearer(devToken, '/api/dev/handoff');
    assert.equal(handoff.statusCode, 200, handoff.body);
    sees(handoff.body, PRD_CONFIRMED, 'dev handoff');
    seesNoDraft(handoff.body, 'dev handoff');
    for (const [name, args] of [['get_dev_handoff', {}], ['get_requirement_spec', { requirementId: visible }]] as const) {
      const result = await tool(devToken, '/dev-mcp', name, args);
      assert.notEqual(result.isError, true, name);
      seesNoDraft(JSON.stringify(result), name);
    }
    assert.equal((await tool(devToken, '/dev-mcp', 'get_requirement_spec', { requirementId: hidden })).isError, true);
    // The dev member's own product-MCP token gets no working draft outside its requirement grant.
    const hiddenDraft = await tool(memberToken, '/mcp', 'get_working_draft', { entityType: 'requirement_prd', entityId: hidden });
    assert.equal(hiddenDraft.isError, true);
    seesNoDraft(JSON.stringify(hiddenDraft), 'product MCP (out of scope)');
  });

  it("an internal member's own MCP token reads the working PRD draft in scope (same rule as the review site's internal roles)", async () => {
    const draft = await tool(memberToken, '/mcp', 'get_working_draft', { entityType: 'requirement_prd', entityId: visible });
    assert.notEqual(draft.isError, true);
    sees(JSON.stringify(draft), PRD_LATER, 'member MCP token');
  });
});
