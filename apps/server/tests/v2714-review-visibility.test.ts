import { atomicPagePut } from './fixtures/atomic-page.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

/**
 * v2.7.14 P1-2: the Formal Review Site only shows confirmed milestones or the active snapshot.
 * Customers and guest links never see unconfirmed working drafts; internal members still may,
 * labelled as previewSource 'draft'.
 */
const PWD = 'Suria-Test-2026';
const PRD_DRAFT = 'PRD-UNCONFIRMED-DRAFT-7f3a';
const PRD_CONFIRMED = 'PRD-CONFIRMED-V1-91bc';
const PRD_SNAPSHOT_ONLY = 'PRD-AFTER-SNAPSHOT-DRAFT-55de';
const PAGE_DRAFT = '<main>PAGE-UNCONFIRMED-DRAFT-0d1e</main>';
const PAGE_CONFIRMED = '<main>PAGE-CONFIRMED-V1-c4a2</main>';
const PAGE_NEXT_DRAFT = '<main>PAGE-NEXT-DRAFT-e8f0</main>';

function cookieOf(raw: string | string[] | undefined, name?: string): string {
  const all = Array.isArray(raw) ? raw : [String(raw)];
  const hit = name ? all.find((c) => c.startsWith(name + '=')) : all[0];
  return String(hit).split(';')[0];
}

describe('v2.7.14 review site only shows confirmed content', () => {
  let app: FastifyInstance;
  let root: string;
  let admin: string;
  let projectId: string;
  let slug: string;
  let reqId: string;
  let pageId: string;
  let customer: string;
  let pm: string;
  let guest: string;

  async function call(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {

    // Page HTML is atomic v2 only: a legacy page draft save is committed as a v2 revision instead.

    const atomic = atomicPagePut(app.db, method, url, payload);

    if (atomic) return atomic;
    const res = await app.inject({ method, url, payload, headers: { cookie: admin } });
    assert.ok(res.statusCode < 300, `${res.statusCode} ${url} ${res.body.slice(0, 200)}`);
    return res.json();
  }
  async function saveDraft(type: string, id: string, content: string) {
    const url = `/api/drafts/${type}/${id}`;
    const current = await call('GET', url);
    await call('PUT', url, { content, expectedRevision: current.revision });
  }
  // Members and guest links only count on the project's own review host.
  const reviewHost = 'review.vis-2714.example.test';
  async function as(cookie: string, url: string) {
    return app.inject({ method: 'GET', url, headers: { cookie, host: cookie === admin ? 'localhost' : reviewHost } });
  }
  const reqContent = (cookie: string) =>
    as(cookie, `/api/projects/${projectId}/review-requirements/${reqId}/content`).then((r) => {
      assert.equal(r.statusCode, 200, r.body);
      return r.json() as { previewMarkdown: string | null; previewSource: string };
    });
  const pageContent = (cookie: string) =>
    as(cookie, `/api/projects/${projectId}/review-pages/${pageId}/content`).then((r) => {
      assert.equal(r.statusCode, 200, r.body);
      return r.json() as { previewHtml: string; previewSource: string };
    });
  const renderBody = (cookie: string) =>
    as(cookie, `/api/projects/${projectId}/review-pages/${pageId}/render`).then((r) => r.body);
  const reviewData = (cookie: string) =>
    as(cookie, `/api/projects/${projectId}/review-data`).then((r) => {
      assert.equal(r.statusCode, 200, r.body);
      const body = r.json();
      return {
        req: body.requirements.find((x: { id: string }) => x.id === reqId),
        page: body.pages.find((x: { id: string }) => x.id === pageId)
      };
    });

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v2714-vis-'));
    app = await createApp({ dbPath: join(root, 'state.sqlite'), requireAuth: true, logger: false });
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'admin', password: PWD }
    });
    assert.equal(setup.statusCode, 201, setup.body);
    admin = cookieOf(setup.headers['set-cookie']);

    const project = await call('POST', '/api/projects', { slug: 'vis-2714', name: '可见性', publicDomain: reviewHost });
    projectId = project.id;
    slug = project.slug;
    reqId = (await call('POST', `/api/projects/${projectId}/requirements`, { title: '未定稿需求', code: 'R1' })).id;
    pageId = (
      await call('POST', `/api/requirements/${reqId}/pages`, { title: '首页', code: 'P1', entryFile: 'index.html' })
    ).id;

    for (const m of [
      { username: 'cust', displayName: '客户', role: 'customer', password: PWD },
      { username: 'pm1', displayName: '产品', role: 'pm', password: PWD }
    ]) {
      await call('POST', `/api/projects/${projectId}/members`, { scopeType: 'project', ...m });
    }
    const login = async (username: string) => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: reviewHost },
        payload: { username, password: PWD }
      });
      assert.equal(res.statusCode, 200, res.body);
      return cookieOf(res.headers['set-cookie'], 'suria_v2_member');
    };
    customer = await login('cust');
    pm = await login('pm1');

    const link = await call('POST', `/api/projects/${projectId}/guest-links`, { scopeType: 'project', label: '客户临时评审' });
    const entry = await app.inject({ method: 'GET', url: link.sharePath, headers: { host: reviewHost } });
    assert.equal(entry.statusCode, 302, entry.body);
    guest = cookieOf(entry.headers['set-cookie'], 'suria_v2_guest');

    await saveDraft('requirement_prd', reqId, PRD_DRAFT);
    await saveDraft('page_html', pageId, PAGE_DRAFT);
  });

  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('hides never-confirmed drafts from customer members', async () => {
    const prd = await reqContent(customer);
    assert.equal(prd.previewSource, 'empty');
    assert.equal(prd.previewMarkdown, '');

    const page = await pageContent(customer);
    assert.equal(page.previewSource, 'empty');
    assert.equal(page.previewHtml, '');

    const html = await renderBody(customer);
    assert.ok(!html.includes('PAGE-UNCONFIRMED-DRAFT'), 'render must not serve the draft');

    const list = await reviewData(customer);
    assert.equal(list.req.previewSource, 'empty');
    assert.ok(!String(list.req.previewMarkdown ?? '').includes(PRD_DRAFT));
    assert.equal(list.page.previewSource, 'empty');
    assert.equal(list.page.previewHtml, '');
    assert.equal(list.req.confirmedVersion, 0);
  });

  it('hides never-confirmed drafts from guest links', async () => {
    const prd = await reqContent(guest);
    assert.equal(prd.previewSource, 'restricted');
    assert.equal(prd.previewMarkdown, null);

    const page = await pageContent(guest);
    assert.equal(page.previewSource, 'empty');
    assert.equal(page.previewHtml, '');

    const html = await renderBody(guest);
    assert.ok(!html.includes('PAGE-UNCONFIRMED-DRAFT'));

    const list = await reviewData(guest);
    assert.equal(list.page.previewSource, 'empty');
    assert.equal(list.page.previewHtml, '');
    assert.ok(!JSON.stringify(list).includes('UNCONFIRMED'));
  });

  it('still shows the labelled draft to internal members and the workbench', async () => {
    for (const cookie of [pm, admin]) {
      const prd = await reqContent(cookie);
      assert.equal(prd.previewSource, 'draft');
      assert.equal(prd.previewMarkdown, PRD_DRAFT);
      const page = await pageContent(cookie);
      assert.equal(page.previewSource, 'draft');
      assert.ok(page.previewHtml.includes(PAGE_DRAFT), page.previewHtml);
      const list = await reviewData(cookie);
      assert.equal(list.req.previewSource, 'draft');
      assert.equal(list.page.previewSource, 'draft');
    }
    assert.ok((await renderBody(pm)).includes('PAGE-UNCONFIRMED-DRAFT'));
  });

  it('serves the confirmed milestone, never a newer draft, to customers and guests', async () => {
    await saveDraft('requirement_prd', reqId, PRD_CONFIRMED);
    await saveDraft('page_html', pageId, PAGE_CONFIRMED);
    await call('POST', `/api/drafts/requirement_prd/${reqId}/confirm`, {});
    await call('POST', `/api/drafts/page_html/${pageId}/confirm`, {});
    // A newer, unconfirmed edit must stay invisible outside the team.
    await saveDraft('page_html', pageId, PAGE_NEXT_DRAFT);

    const prd = await reqContent(customer);
    assert.equal(prd.previewSource, 'milestone');
    assert.equal(prd.previewMarkdown, PRD_CONFIRMED);

    for (const cookie of [customer, guest]) {
      const page = await pageContent(cookie);
      assert.equal(page.previewSource, 'milestone');
      assert.ok(page.previewHtml.includes(PAGE_CONFIRMED), page.previewHtml);
      const html = await renderBody(cookie);
      assert.ok(html.includes('PAGE-CONFIRMED-V1'), 'render serves the milestone');
      assert.ok(!html.includes('PAGE-NEXT-DRAFT'), 'render never serves the newer draft');
      const list = await reviewData(cookie);
      assert.equal(list.page.previewSource, 'milestone');
    }
    const list = await reviewData(customer);
    assert.equal(list.req.confirmedVersion, 1);
    assert.equal(list.req.previewMarkdown, PRD_CONFIRMED);
  });

  it('serves the active snapshot to everyone, never edits made after it', async () => {
    // Publishing a snapshot is the PM's explicit release: it freezes the content of that moment
    // (here the PRD equals milestone v1 and the page holds PAGE_NEXT_DRAFT).
    confirmReleaseFixture(app, projectId);
    await call('POST', `/api/projects/${projectId}/snapshots`, { versionLabel: 'R1', activate: true });
    await saveDraft('requirement_prd', reqId, PRD_SNAPSHOT_ONLY);
    await saveDraft('page_html', pageId, '<main>PAGE-AFTER-SNAPSHOT-77aa</main>');
    for (const cookie of [customer, pm]) {
      const prd = await reqContent(cookie);
      assert.equal(prd.previewSource, 'snapshot');
      assert.equal(prd.previewMarkdown, PRD_CONFIRMED);
    }
    for (const cookie of [customer, guest]) {
      const page = await pageContent(cookie);
      assert.equal(page.previewSource, 'snapshot');
      assert.ok(page.previewHtml.includes('PAGE-NEXT-DRAFT'), 'snapshot content is served');
      assert.ok(!page.previewHtml.includes('PAGE-AFTER-SNAPSHOT'));
      assert.ok(!(await renderBody(cookie)).includes('PAGE-AFTER-SNAPSHOT'));
    }
  });
});

describe('v2.7.14 review site accepts ?project=', () => {
  it('resolves the formal-review context from project=<slug|id> and legacy projectId=', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false, logger: false });
    try {
      const project = (
        await app.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'ctx-2714', name: '上下文' } })
      ).json();
      for (const query of [`project=${project.slug}`, `project=${project.id}`, `projectId=${project.id}`]) {
        const res = await app.inject({ method: 'GET', url: `/api/site-context?mode=formal-review&${query}` });
        assert.equal(res.statusCode, 200, res.body);
        const ctx = res.json();
        assert.equal(ctx.mode, 'formal-review', query);
        assert.equal(ctx.project?.id, project.id, query);
      }
    } finally {
      await app.close();
    }
  });
});
