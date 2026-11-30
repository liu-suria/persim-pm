import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';

/**
 * v2.7.14
 * - P1-5: confirming a draft whose hash equals the latest milestone reuses that milestone
 *   (manual confirm, /api/milestones, confirm-all and the work-order accept path).
 * - P1-7: requirements / pages go to a project trash (soft delete, restore, purge) instead of
 *   being hard-deleted, and trashed rows disappear from workbench reads.
 */

let app: FastifyInstance, root: string, project: string, req: string, a: string, b: string;

async function raw(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  return app.inject({ method, url, payload });
}
async function call(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const r = await raw(method, url, payload);
  assert.ok(r.statusCode < 300, r.statusCode + ' ' + method + ' ' + url + ' ' + r.body.slice(0, 200));
  return r.headers['content-type']?.includes('application/json') ? r.json() : r.body;
}
const draft = async (id: string, content: string, type = 'page_html') => {
  const url = '/api/drafts/' + type + '/' + id;
  return call('PUT', url, { content, expectedRevision: (await call('GET', url)).revision });
};
const confirm = (id: string, type = 'page_html') => call('POST', '/api/drafts/' + type + '/' + id + '/confirm', {});
const count = (sql: string, ...params: string[]) =>
  Number((app.db.prepare(sql).get(...params) as { n: number }).n);
const milestoneCount = (id: string) => count('SELECT COUNT(*) AS n FROM milestones WHERE entity_id = ?', id);
const releaseLogs = () =>
  count('SELECT COUNT(*) AS n FROM project_release_logs WHERE project_id = ?', project);

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'suria-v2714-'));
  app = await createApp({ dbPath: join(root, 'state.sqlite'), requireAuth: false, logger: false });
  project = (await call('POST', '/api/projects', { slug: 'v2714', name: '回收站' })).id;
  req = (await call('POST', '/api/projects/' + project + '/requirements', { title: '会员中心', code: 'R1' })).id;
  const page = async (code: string) =>
    (await call('POST', '/api/requirements/' + req + '/pages', { title: code, code, entryFile: 'index.html' })).id;
  a = await page('A');
  b = await page('B');
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

describe('v2.7.14 P1-5 milestone de-duplication', () => {
  it('re-confirming an unchanged page draft reuses the latest milestone', async () => {
    await draft(a, '<main>v1</main>');
    const first = await confirm(a);
    const logs = releaseLogs();
    const pageCode = (app.db.prepare('SELECT code FROM pages WHERE id = ?').get(a) as { code: string }).code;

    const again = await confirm(a);
    assert.equal(again.id, first.id);
    assert.equal(again.version, 1);
    assert.equal(again.reused, true);
    const viaMilestones = await call('POST', '/api/milestones', { entityType: 'page_html', entityId: a });
    assert.equal(viaMilestones.id, first.id);

    assert.equal(milestoneCount(a), 1);
    assert.equal(releaseLogs(), logs, 'no duplicate release log');
    const row = app.db.prepare('SELECT code, confirmed_version FROM pages WHERE id = ?').get(a) as {
      code: string;
      confirmed_version: number;
    };
    assert.equal(row.confirmed_version, 1);
    assert.equal(row.code, pageCode, 'page code is not bumped for an unchanged re-confirm');

    await draft(a, '<main>v2</main>');
    const second = await confirm(a);
    assert.equal(second.version, 2);
    assert.equal(second.reused, undefined);
    assert.equal(milestoneCount(a), 2);
  });

  it('re-confirming an unchanged PRD reuses the milestone', async () => {
    await draft(req, '# PRD', 'requirement_prd');
    const first = await confirm(req, 'requirement_prd');
    const again = await confirm(req, 'requirement_prd');
    assert.equal(again.id, first.id);
    assert.equal(milestoneCount(req), 1);
  });

  it('confirms legacy drafts with empty hashes without rolling back versions or rewriting the draft', async () => {
    const clearDigest = () => app.db.prepare(
      "UPDATE working_drafts SET content_hash='' WHERE entity_id=? AND slot='current'"
    ).run(a);
    const slot = () => app.db.prepare(
      "SELECT * FROM working_drafts WHERE entity_id=? AND slot='current'"
    ).get(a);
    await draft(a, '<main>one</main>');
    clearDigest();
    const firstSlot = slot();
    const first = await confirm(a);
    assert.equal(first.version, 1);
    assert.deepEqual(slot(), firstSlot);
    const logs = releaseLogs();
    app.db.prepare("UPDATE milestones SET content_hash='' WHERE id=?").run(first.id);
    const reused = await confirm(a);
    assert.equal(reused.id, first.id);
    assert.equal(reused.contentHash, first.contentHash);
    const history = await call('GET', '/api/milestones?entityId=' + a);
    assert.equal(history.milestones[0].contentHash, first.contentHash);
    assert.equal(releaseLogs(), logs);
    await draft(a, '<main>two</main>');
    clearDigest();
    const secondSlot = slot();
    const second = await confirm(a);
    assert.equal(second.version, 2);
    assert.equal(app.db.prepare('SELECT confirmed_version FROM pages WHERE id=?').get(a)?.confirmed_version, 2);
    assert.equal(milestoneCount(a), 2);
    assert.equal(releaseLogs(), logs + 1);
    assert.equal((await confirm(a)).id, second.id);
    assert.equal(releaseLogs(), logs + 1);
    assert.deepEqual(slot(), secondSlot);
  });

  it('reads both legacy slots, keeps the true previous on an unchanged save and restores its verified package', async () => {
    const url = '/api/drafts/page_html/' + a;
    const digest = (html: string) => createHash('sha256').update(html).digest('hex');
    const one = '<main>first</main>', two = '<main>second</main>';
    await draft(a, one);
    await draft(a, two);
    app.db.prepare("UPDATE working_drafts SET content_hash='' WHERE entity_id=?").run(a);
    app.db.prepare("UPDATE page_previous_packages SET content_hash='' WHERE page_id=?").run(a);
    const before = await call('GET', url);
    assert.equal(before.current.contentHash, digest(two));
    assert.equal(before.previous.contentHash, digest(one));
    await call('PUT', url, { content: two, expectedRevision: before.revision });
    const saved = await call('GET', url);
    assert.deepEqual(saved.previous, before.previous);
    assert.equal((await raw('POST', url + '/restore-previous', {expectedRevision: before.revision})).statusCode, 409);
    await call('POST', url + '/restore-previous', {expectedRevision: saved.revision});
    const restored = await call('GET', url);
    assert.equal(restored.current.contentHash, digest(one));
    assert.equal(restored.previous.contentHash, digest(two));
    assert.equal(restored.current.content, one);
    assert.equal(restored.previous.content, two);
  });

  it('compares legacy draft and milestone bodies during release preflight', async () => {
    await draft(req, 'published text', 'requirement_prd');
    const published = await confirm(req, 'requirement_prd');
    app.db.prepare("UPDATE milestones SET content_hash='' WHERE id=?").run(published.id);
    const preflight = async () => (await call('GET', '/api/projects/' + project + '/snapshots/preflight'))
      .unconfirmed.find((row: { id: string }) => row.id === req);
    assert.equal(await preflight(), undefined);
    await draft(req, 'different text', 'requirement_prd');
    app.db.prepare("UPDATE working_drafts SET content_hash='' WHERE entity_id=? AND slot='current'").run(req);
    assert.equal((await preflight()).reason, 'draft_changed');
  });

  it('confirm-all twice does not mint new versions or release logs', async () => {
    await draft(req, '# PRD', 'requirement_prd');
    await draft(a, 'A1');
    await draft(b, 'B1');
    const first = await call('POST', '/api/requirements/' + req + '/confirm-all', await call('GET', '/api/requirements/' + req + '/confirm-all/preview'));
    assert.equal(first.confirmedCount, 3);
    const logs = releaseLogs();
    const second = await call('POST', '/api/requirements/' + req + '/confirm-all', await call('GET', '/api/requirements/' + req + '/confirm-all/preview'));
    assert.equal(second.confirmedCount, 0);
    assert.deepEqual(
      second.milestones.map((m: { id: string }) => m.id).sort(),
      first.milestones.map((m: { id: string }) => m.id).sort()
    );
    assert.equal(releaseLogs(), logs);
    assert.equal(milestoneCount(a), 1);
    assert.equal(milestoneCount(b), 1);
    assert.equal(milestoneCount(req), 1);
  });

  it('restores page codes when a later batch item fails and advances legacy versioned codes once on retry', async () => {
    // Imported versioned and unversioned pages predate stored base_code.
    app.db.prepare("UPDATE pages SET code='pg-001-v3', base_code='', sort_order=1 WHERE id=?").run(a);
    app.db.prepare("UPDATE pages SET code='MANUAL', base_code='', sort_order=2 WHERE id=?").run(b);
    const url = '/api/requirements/' + req + '/confirm-all';
    const pages = () => app.db.prepare(
      'SELECT code, base_code, version_num, confirmed_version FROM pages WHERE requirement_id=? ORDER BY sort_order'
    ).all(req);
    await draft(a, 'First page');
    await draft(b, 'Second page');
    await call('POST', url, await call('GET', url + '/preview'));
    const before = pages();
    await draft(a, 'First page revised');
    await draft(b, 'Second page revised');
    const preview = await call('GET', url + '/preview');
    app.db.exec(`CREATE TEMP TRIGGER fail_second_confirmation BEFORE INSERT ON milestones
      WHEN NEW.entity_id=(SELECT id FROM pages WHERE code='MANUAL') AND NEW.version=2
      BEGIN SELECT RAISE(ABORT, 'second confirmation interrupted'); END`);
    const failed = await raw('POST', url, preview);
    assert.ok(failed.statusCode >= 400);
    assert.deepEqual(pages(), before);
    assert.equal(milestoneCount(a), 1);
    app.db.exec('DROP TRIGGER fail_second_confirmation');
    const retry = await call('POST', url, preview);
    assert.equal(retry.confirmedCount, 2);
    const after = pages();
    assert.deepEqual(after.map(p => [p.code, p.base_code, p.confirmed_version]), [
      ['PG-001-v4', 'PG-001', 2], ['MANUAL', '', 2],
    ]);
    assert.equal(after[0].version_num, 4);
    assert.equal((await call('POST', url, await call('GET', url + '/preview'))).confirmedCount, 0);
    assert.deepEqual(pages(), after);
  });

  it('two accepted work orders covering the same page produce one milestone', async () => {
    await draft(a, '<main>shared</main>');
    const accept = async (title: string) => {
      const wo = (
        await call('POST', '/api/projects/' + project + '/work-orders', { title, goal: title, requirementId: req, pageId: a })
      ).workOrder;
      const path = '/api/work-orders/' + wo.id;
      await call('POST', path + '/stage-action', { action: 'confirm_scope' });
      await call('POST', path + '/stage-action', { action: 'submit_review' });
      const scope = await call('GET', path + '/acceptance-scope');
      await call('POST', path + '/accept', { revision: scope.revision });
    };
    await accept('工单一');
    await accept('工单二');
    const versions = app.db
      .prepare("SELECT version, content_hash FROM milestones WHERE entity_type = 'page_html' AND entity_id = ?")
      .all(a) as Array<{ version: number; content_hash: string }>;
    assert.equal(versions.length, 1, JSON.stringify(versions));
    assert.equal(versions[0]!.version, 1);
  });
});

describe('v2.7.14 P1-7 requirement / page trash', () => {
  it('soft-deletes a requirement with its pages, hides them, and restores them together', async () => {
    await draft(req, '# PRD', 'requirement_prd');
    await draft(a, 'A1');
    await confirm(a);
    await confirm(req, 'requirement_prd');
    const wo = (
      await call('POST', '/api/projects/' + project + '/work-orders', { title: '进行中', goal: 'g', requirementId: req, pageId: a })
    ).workOrder;

    const impact = (await call('GET', '/api/requirements/' + req + '/delete-impact')).impact;
    assert.deepEqual(impact, { pages: 2, milestones: 2, openWorkOrders: 1 });

    await call('DELETE', '/api/requirements/' + req);

    // Data is kept.
    assert.equal(milestoneCount(a), 1);
    assert.equal(milestoneCount(req), 1);
    assert.equal(count('SELECT COUNT(*) AS n FROM pages WHERE requirement_id = ?', req), 2);
    const woRow = app.db.prepare('SELECT requirement_id FROM work_orders WHERE id = ?').get(wo.id) as {
      requirement_id: string | null;
    };
    assert.equal(woRow.requirement_id, req, 'work order keeps its requirement link');

    // Hidden from workbench reads.
    const list = await call('GET', '/api/projects/' + project + '/requirements');
    assert.deepEqual(list.requirements, []);
    assert.equal((await raw('GET', '/api/projects/' + project + '/requirements/' + req)).statusCode, 404);
    assert.equal((await raw('GET', '/api/requirements/' + req + '/pages')).statusCode, 404);
    assert.equal((await raw('GET', '/api/drafts/page_html/' + a)).statusCode, 404);
    assert.equal(
      (await raw('PUT', '/api/drafts/page_html/' + a, { content: 'x', projectId: project })).statusCode,
      404
    );
    assert.equal((await raw('POST', '/api/drafts/page_html/' + a + '/confirm', { projectId: project })).statusCode, 404);
    assert.equal((await raw('DELETE', '/api/requirements/' + req)).statusCode, 404);
    const graph = await call('GET', '/api/projects/' + project + '/page-graph');
    assert.equal(graph.nodes.length, 0);
    const search = await call('GET', '/api/search?q=' + encodeURIComponent('会员'));
    assert.equal(search.requirements.length, 0);
    const summary = await call('GET', '/api/projects/' + project);
    assert.equal(summary.requirementCount, 0);
    assert.equal(summary.pageCount, 0);

    // Trash.
    const trash = await call('GET', '/api/projects/' + project + '/trash');
    assert.equal(trash.requirements.length, 1);
    assert.equal(trash.requirements[0].id, req);
    assert.equal(trash.requirements[0].pageCount, 2);
    assert.equal(trash.pages.length, 0, 'pages swept with the requirement are not listed separately');

    // Restore.
    const restored = await call('POST', '/api/requirements/' + req + '/restore', {});
    assert.equal(restored.restoredPages, 2);
    const back = await call('GET', '/api/projects/' + project + '/requirements/' + req);
    assert.equal(back.pages.length, 2);
    assert.equal(back.milestones.length, 1);
    assert.deepEqual((await call('GET', '/api/projects/' + project + '/trash')).requirements, []);
    assert.equal((await raw('POST', '/api/requirements/' + req + '/restore', {})).statusCode, 409);
  });

  it('a page trashed on its own stays trashed when its requirement is restored', async () => {
    await call('DELETE', '/api/pages/' + b);
    let trash = await call('GET', '/api/projects/' + project + '/trash');
    assert.deepEqual(
      trash.pages.map((p: { id: string }) => p.id),
      [b]
    );
    assert.equal((await call('GET', '/api/requirements/' + req + '/pages')).pages.length, 1);

    // Trash batches are told apart by their deleted_at timestamp; two deletes inside the same millisecond
    // would read as one batch (never happens with real clicks, but made this test flaky).
    await new Promise(r => setTimeout(r, 5));
    await call('DELETE', '/api/requirements/' + req);
    trash = await call('GET', '/api/projects/' + project + '/trash');
    assert.equal(trash.requirements[0].pageCount, 1);
    assert.equal(trash.pages[0].requirementDeleted, true);
    // Page restore is refused while its requirement is in the trash.
    assert.equal((await raw('POST', '/api/pages/' + b + '/restore', {})).statusCode, 409);

    await call('POST', '/api/requirements/' + req + '/restore', {});
    assert.deepEqual(
      (await call('GET', '/api/requirements/' + req + '/pages')).pages.map((p: { id: string }) => p.id),
      [a]
    );
    await call('POST', '/api/pages/' + b + '/restore', {});
    assert.equal((await call('GET', '/api/requirements/' + req + '/pages')).pages.length, 2);
  });

  it('purge only works from the trash and removes the rows for good', async () => {
    await draft(a, 'A1');
    await confirm(a);
    assert.equal((await raw('DELETE', '/api/requirements/' + req + '/purge')).statusCode, 409);
    assert.equal((await raw('DELETE', '/api/pages/' + a + '/purge')).statusCode, 409);

    await call('DELETE', '/api/pages/' + a);
    await call('DELETE', '/api/pages/' + a + '/purge');
    assert.equal(count('SELECT COUNT(*) AS n FROM pages WHERE id = ?', a), 0);
    assert.equal(milestoneCount(a), 0);

    await call('DELETE', '/api/requirements/' + req);
    await call('DELETE', '/api/requirements/' + req + '/purge');
    assert.equal(count('SELECT COUNT(*) AS n FROM requirements WHERE id = ?', req), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM pages WHERE id = ?', b), 0);
    const trash = await call('GET', '/api/projects/' + project + '/trash');
    assert.deepEqual(trash, { requirements: [], pages: [] });
    assert.equal(
      count("SELECT COUNT(*) AS n FROM audit_logs WHERE action IN ('requirement.purged', 'page.purged')"),
      2
    );
  });

  it('trashed codes stay reserved so restore cannot collide', async () => {
    await call('DELETE', '/api/requirements/' + req);
    const dup = await raw('POST', '/api/projects/' + project + '/requirements', { title: '另一个', code: 'R1' });
    assert.ok(dup.statusCode >= 400, 'code R1 is still taken by the trashed requirement');
    const fresh = await call('POST', '/api/projects/' + project + '/requirements', { title: '另一个' });
    assert.notEqual(fresh.code, 'R1');
  });
});
