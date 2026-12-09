import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { outbound } from '../src/utils/outbound.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';

describe('v2.13 review follow-ups (authenticated, in-memory)', () => {
  let app: FastifyInstance;
  let admin: string, project: string, req: string, hiddenReq: string;
  let page: string, target: string, hidden: string, ep: string;
  let rules: string, root: string;
  const host = 'review.followups.test';
  const password = 'Fixture-Only-2026';
  const cookieOf = (raw: string | string[] | undefined, name?: string) => {
    const cookies = Array.isArray(raw) ? raw : [String(raw)];
    return String(cookies.find(c => !name || c.startsWith(name + '='))).split(';')[0];
  };
  function request(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin,
    domain = 'localhost', extra: Record<string, string> = {}) {
    return app.inject({ method, url, payload, headers: { cookie, host: domain, ...extra } });
  }
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, domain = 'localhost') {
    const res = await request(method, url, payload, cookie, domain);
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }

  /** Versions of a rule and all its branches as currently stored — what an up-to-date reader would send. */
  const seen = (id: string) => ({
    expectedVersions: Object.fromEntries((app.db.prepare(`WITH RECURSIVE d(id) AS (SELECT ? UNION SELECT r.id FROM page_flow_rules r JOIN d ON r.parent_rule_id=d.id)
      SELECT r.id, r.updated_at FROM page_flow_rules r JOIN d ON r.id=d.id`).all(id) as Array<{ id: string; updated_at: string }>)
      .map(r => [r.id, r.updated_at])),
  });
  const newPage = async (r: string, code: string, endpointId?: string) =>
    (await ok('POST', `/api/requirements/${r}/pages`, { code, title: code, endpointId, initialHtml: '<main>Review page</main>' })).id as string;
  const createRule = async (opts: Record<string, unknown> = {}) =>
    (await ok('POST', rules, { pageId: page, triggerLabel: '点击', ...opts })).rule;
  const notifs = (id: string) => `${root}/pages/${id}/notifications`;
  async function member(role: string, scoped = true) {
    const username = role + (scoped ? '-limited' : '-all');
    await ok('POST', root + '/members', {
      scopeType: 'project', username, password, displayName: username, role,
      ...(scoped ? { scopeType: 'requirement', scopeIds: [req] } : {}) });
    const res = await request('POST', root + '/review-login', { username, password }, '', host);
    assert.equal(res.statusCode, 200, res.body);
    return cookieOf(res.headers['set-cookie'], 'suria_v2_member');
  }
  async function guest() {
    const link = await ok('POST', root + '/guest-links', { label: 'Scoped review', scopeType: 'requirement', scopeIds: [req] });
    const res = await request('GET', link.sharePath, undefined, '', host);
    assert.equal(res.statusCode, 302, res.body);
    return cookieOf(res.headers['set-cookie'], 'suria_v2_guest');
  }
  async function mcp(name: string, args: Record<string, unknown>, failure = false) {
    const resp = await ok('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(Boolean(resp.result.isError), failure, resp.result.content[0].text);
    return JSON.parse(resp.result.content[0].text);
  }
  beforeEach(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
    const setup = await request('POST', '/api/auth/setup', { username: 'admin', password }, '');
    assert.equal(setup.statusCode, 201, setup.body);
    admin = cookieOf(setup.headers['set-cookie']);
    project = (await ok('POST', '/api/projects', { slug: 'followups', name: 'Review', publicDomain: host })).id;
    root = `/api/projects/${project}`;
    rules = root + '/flow-rules';
    ep = (await ok('POST', root + '/endpoints', { code: 'H5', name: 'Mobile', kind: 'h5' })).id;
    req = (await ok('POST', root + '/requirements', { code: 'R1', title: 'Visible' })).id;
    hiddenReq = (await ok('POST', root + '/requirements', { code: 'R2', title: 'Private' })).id;
    page = await newPage(req, 'H5-001', ep);
    target = await newPage(req, 'H5-002', ep);
    hidden = await newPage(hiddenReq, 'H5-003', ep);
  });
  afterEach(async () => { await app.close(); });

  it('#3 exposes only public spec kinds and isolates personal channel writes by owner', async t => {
    const owner = await member('pm'), colleague = await member('qa');
    const path = root + '/review-push-channel';
    const endpoint = 'fixture-private-token';
    await ok('PUT', path, { enabled: false, channelType: 'pushplus', endpoint, secret: 'fixture-signing-secret' }, owner, host);
    const secretRow = app.db.prepare("SELECT id, key FROM project_standard_overrides WHERE kind='member_push_channel'").get()!;
    assert.equal((await ok('GET', path, undefined, owner, host)).config.endpoint, '****');
    assert.equal((await ok('GET', path, undefined, colleague, host)).config.endpoint, '');
    await ok('PUT', path, { ownerKey: secretRow.key, endpoint: 'other-fixture' }, colleague, host);
    assert.equal((await ok('GET', path, undefined, owner, host)).config.endpoint, '****');

    await ok('POST', root+'/specs', { kind: 'reference_material', label: 'Public reference', key: 'reference', value: 'public sample' });
    app.db.prepare(`INSERT INTO project_standard_overrides VALUES
      ('future',?,'interaction_rules','future_private_kind','test','test','"future-private-value"','t')`).run(project);
    const token = (await ok('POST', root+'/dev-tokens', { track: 'fullstack', label: 'fixture' })).token;
    const res = await request('GET', '/api/dev/handoff', undefined, '', host, { authorization: 'Bearer '+token });
    assert.equal(res.statusCode, 200, res.body);
    const wo = await ok('POST', root+'/work-orders', { title: 'Relay' });
    const relay = await mcp('get_work_order_relay', { workOrderId: wo.workOrder?.id ?? wo.id });
    for (const projection of [res.json(), relay, await mcp('get_project_specs', { projectId: project }), await ok('GET', root+'/specs')]) {
      const json = JSON.stringify(projection);
      assert.match(json, /public sample/);
      assert.doesNotMatch(json, /member_push_channel|fixture-private-token|fixture-signing-secret|future_private_kind|future-private-value/);
    }
    app.db.prepare(`INSERT INTO integrations (id, project_id, provider, name, config_json, updated_at)
      VALUES ('fixture', ?, 'llm', 'fixture', ?, 't')`).run(project,
      JSON.stringify({ baseUrl: 'https://fixture.invalid', apiKey: 'fixture', model: 'fixture' }));
    let modelInput = '';
    t.mock.method(outbound, 'fetch', async (_url: string, init: RequestInit) => {
      modelInput = String(init.body);
      return Response.json({ choices: [{ message: { content: 'fixture result' } }] });
    });
    await ok('POST', root+'/work-orders/polish-prompt', { goal: 'fixture goal' });
    assert.match(modelInput, /public sample/);
    assert.doesNotMatch(modelInput, /个人推送通道|fixture-private-token|fixture-signing-secret|future-private-value/);
    assert.deepEqual((await ok('GET', root+'/specs?kind=member_push_channel')).specs, []);
    assert.equal((await request('POST', root+'/specs', { kind: 'member_push_channel', label: 'x', key: 'new' })).statusCode, 400);
    assert.equal((await request('PATCH', root+'/specs/'+secretRow.id, { value: {} })).statusCode, 404);
    assert.equal((await request('DELETE', root+'/specs/'+secretRow.id)).statusCode, 404);
    assert.equal((await ok('GET', path, undefined, owner, host)).config.endpoint, '****');
  });

  it('#1 filters links by the full rule scope and redacts only hidden notification targets', async () => {
    const pm = await member('pm'), visitor = await guest();
    await createRule({ targetPageId: target, triggerLabel: 'public trigger' });
    for (const ref of [{ targetPageId: hidden }, { sourcePageId: hidden }, { requirementId: hiddenReq }]) {
      await createRule({ targetPageId: target, ...ref, triggerLabel: 'private trigger', paramsNote: 'private note' });
    }
    await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: hidden, triggerLabel: 'private manual' });
    for (const id of [hidden, target]) await ok('POST', notifs(page), {
      triggerEvent: 'visible event', title: 'visible title', bodyTemplate: 'visible body', targetPageId: id
    });
    for (const mode of ['live','snapshot']) {
      confirmReleaseFixture(app, project);
      if (mode === 'snapshot') await ok('POST', root+'/snapshots', { versionLabel: 'frozen', activate: true });
      for (const who of [pm, visitor]) {
        const read = async (url: string) => {
          const res = await request('GET', url, undefined, who, host);
          assert.equal(res.statusCode, 200, res.body);
          return res.json();
        };
        const data = await read(root+'/review-data');
        const list = (await read(notifs(page))).notifications;
        assert.deepEqual(list, data.pageNotifications);
        const redacted = list.find((n: { targetPageId: string | null }) => n.targetPageId === null);
        assert.deepEqual([redacted.triggerEvent, redacted.title, redacted.bodyTemplate], ['visible event','visible title','visible body']);
        assert.equal(redacted.targetPageCode, undefined);
        assert.equal(redacted.targetPageTitle, undefined);
        assert.ok(list.some((n: { targetPageId: string; targetPageTitle: string }) => n.targetPageId === target && n.targetPageTitle));
        assert.deepEqual(data.pageLinks.map((l: { triggerLabel: string }) => l.triggerLabel), ['public trigger']);
        assert.deepEqual(data.flowRules, (await read(rules)).rules);
        const projections = [data.pageLinks, list, data.flowRules];
        if (who === pm) {
          projections.push((await read(root+'/page-graph')).edges, (await read('/api/pages/'+page+'/lineage')).downstream);
        } else {
          for (const path of [root+'/page-graph', '/api/pages/'+page+'/lineage']) {
            assert.equal((await request('GET', path, undefined, visitor, host)).statusCode, 401);
          }
        }
        for (const payload of projections) {
          const json = JSON.stringify(payload);
          assert.ok(!json.includes(hidden));
          assert.doesNotMatch(json, /H5-003|private trigger|private note|private manual/);
        }
      }
    }
  });

  it('#2 refuses the entire cascade for a grandchild outside source, target or requirement scope', async () => {
    const pm = await member('pm');
    for (const [ref, reason] of [[{ sourcePageId: hidden }, /来源/], [{ targetPageId: hidden }, /目标/],
      [{ requirementId: hiddenReq }, /需求/]] as const) {
      const parent = await createRule({ targetPageId: target });
      const child = await createRule({ parentRuleId: parent.id });
      await createRule({ parentRuleId: child.id, targetPageId: target, ...ref });
      const rows = () => ['page_flow_rules','page_links'].map(t => app.db.prepare('SELECT * FROM '+t+' ORDER BY id').all());
      const before = rows();
      const denied = await request('DELETE', rules+'/'+parent.id, undefined, pm, host);
      assert.equal(denied.statusCode, 403, denied.body);
      assert.match(denied.json().error, reason);
      assert.deepEqual(rows(), before);
      await ok('DELETE', rules+'/'+parent.id, seen(parent.id));
    }
  });

  it('#8 freezes rules, links and notifications while authorized internal preview follows drafts', async () => {
    const visitor = await guest();
    const before = await createRule({ targetPageId: target, triggerLabel: 'Published trigger' });
    const notification = (await ok('POST', notifs(page), { targetPageId: target, title: 'Published message' })).notification;
    confirmReleaseFixture(app, project);
    await ok('POST', root+'/snapshots', { versionLabel: 'release', activate: true });
    const published = await request('GET', root+'/review-data', undefined, visitor, host);
    await ok('DELETE', notifs(page)+'/'+notification.id);
    await ok('DELETE', rules+'/'+before.id, seen(before.id));
    await ok('POST', notifs(page), { targetPageId: target, title: 'Draft message' });
    await createRule({ targetPageId: target, triggerLabel: 'Draft trigger' });
    const conditional = await request('GET', root+'/review-data', undefined, visitor, host, { 'if-none-match': String(published.headers.etag) });
    assert.equal(conditional.statusCode, 304);
    // A guest link only counts on the project's review host; on the workbench host it is no identity.
    assert.equal((await request('GET', root+'/review-data?source=live', undefined, visitor, 'localhost')).statusCode, 401);
    for (const [domain, cookie, suffix, ref, expected] of [
      [host, await member('pm'), '?source=live', '', 'Published'], [host, visitor, '?source=draft', '', 'Published'],
      ['localhost', admin, '', '', 'Published'],
      ['localhost', admin, '?source=live', '', 'Draft'], ['localhost', admin, '', 'http://localhost/preview/followups', 'Draft']
    ]) {
      const read = async (url: string) => {
        const res = await request('GET', url+suffix, undefined, cookie, domain, ref ? { referer: ref } : {});
        assert.equal(res.statusCode, 200, res.body);
        return res.json();
      };
      const data = await read(root+'/review-data');
      assert.equal(data.pageLinks[0].triggerLabel, expected+' trigger');
      assert.equal(data.flowRules[0].triggerLabel, expected+' trigger');
      assert.equal(data.pageNotifications[0].title, expected+' message');
      assert.deepEqual((await read(notifs(page))).notifications, data.pageNotifications);
      assert.deepEqual((await read(rules)).rules, data.flowRules);
    }
    await ok('DELETE', '/api/requirements/'+req);
    const filtered = await request('GET', rules+'?requirementId='+req, undefined, visitor, host);
    assert.equal(filtered.statusCode, 200, filtered.body);
    assert.equal(filtered.json().rules[0].id, before.id);
  });

  it('#8 releases predating frozen relations keep showing the live relations until the next publish', async () => {
    await createRule({ targetPageId: target });
    await ok('POST', notifs(page), { title: 'Draft' });
    confirmReleaseFixture(app, project);
    const { snapshot } = await ok('POST', root+'/snapshots', { versionLabel: 'legacy', activate: false });
    app.db.prepare(`UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,
      '$.catalog.flowRules','$.catalog.pageLinks','$.catalog.pageNotifications') WHERE id=?`).run(snapshot.id);
    await ok('POST', root+'/snapshots/'+snapshot.id+'/activate');
    const data = await ok('GET', root+'/review-data');
    assert.equal(data.flowRules.length, 1);
    assert.equal(data.pageNotifications.length, 1);
    assert.ok(data.pageLinks.length >= 1);
    assert.equal((await ok('GET', notifs(page))).notifications.length, 1);
    assert.equal((await ok('GET', rules)).rules.length, 1);
  });

  it('upsert preserves omitted page rules by default', async () => {
    const original = await createRule({ targetPageId: target });
    const saved = await mcp('upsert_page_flow_rules', { pageId: page,
      rules: [{ actionType: 'stay_end', triggerLabel: 'Another action' }] });
    assert.ok(saved.rules.some((r: { id: string }) => r.id === original.id));
    assert.equal(saved.count, 2);
  });

  it('#10 validates explicit mode and the complete replacement before the first delete', async () => {
    const original = await createRule({ targetPageId: target });
    // If validation ever reaches DELETE, its error replaces the intended validation error.
    app.db.exec("CREATE TRIGGER unexpected_delete BEFORE DELETE ON page_flow_rules BEGIN SELECT RAISE(ABORT,'unexpected delete'); END");
    const call = async (args: Record<string, unknown>, fail: boolean) => {
      const preview = args.mode === 'replace' && Array.isArray(args.rules) ?
        await mcp('upsert_page_flow_rules', { pageId: page, ...args, preview: true }) : {};
      return mcp('upsert_page_flow_rules', { pageId: page, ...args, expectedRuleRevision: preview.revision }, fail);
    };
    for (const mode of ['', 'REPLACE', 'merge', false, null, 0]) assert.match((await call({ mode, rules: [] }, true)).error, /mode/);
    const good = { id: 'a', triggerLabel: 'New', actionType: 'forward', targetPageId: target };
    for (const invalid of [
      { ...good, id: 'b', sourcePageId: 'missing' }, { ...good, id: 'b', requirementId: 'missing' },
      { ...good, id: 'b', modalEntryFile: 'x'.repeat(500) }, { ...good, id: 'b', parentRuleId: original.id },
      { ...good, id: 'b', parentRuleId: 'b' }, { ...good }
    ]) {
      const failure = await mcp('upsert_page_flow_rules', { pageId: page, rules: [good, invalid], mode: 'replace' }, true);
      assert.ok(failure.error);
      assert.deepEqual((await ok('GET', rules)).rules.map((r: { id: string }) => r.id), [original.id]);
      assert.equal(app.db.prepare('SELECT rule_id FROM page_links').get()?.rule_id, original.id);
    }
    app.db.exec('DROP TRIGGER unexpected_delete');
    assert.equal((await call({ rules: [good], mode: 'append' }, false)).count, 2);
    const replaced = await call({ rules: [good], mode: 'replace' }, false);
    assert.equal(replaced.mode, 'replace');
    assert.equal(replaced.count, 1);
  });

  it('#12 rebuilds owner and referencing page links on page and requirement restore', async () => {
    const restored = hidden;
    const outbound = await createRule({ pageId: restored, targetPageId: target });
    const incoming = await createRule({ pageId: page, targetPageId: restored });
    const sourceRef = await createRule({ pageId: target, sourcePageId: restored, targetPageId: page });
    const independent = (await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: target })).link;
    for (const url of ['/api/pages/'+restored, '/api/requirements/'+hiddenReq]) {
      await ok('DELETE', url);
      // Simulate prior synchronization while the referenced page was trashed.
      app.db.exec('DELETE FROM page_links WHERE rule_id IS NOT NULL');
      await ok('POST', url+'/restore');
      const links = app.db.prepare('SELECT rule_id, source_page_id, target_page_id FROM page_links WHERE rule_id IS NOT NULL').all();
      assert.deepEqual(links.map(l => [l.rule_id, l.source_page_id, l.target_page_id]).sort(),
        [[outbound.id,restored,target], [incoming.id,page,restored], [sourceRef.id,target,page]].sort());
      assert.equal(app.db.prepare('SELECT id FROM page_links WHERE rule_id IS NULL').get()?.id, independent.id);
    }
  });

  it('#12 rolls back the entire restore on cross-end references or a link sync failure', async () => {
    await createRule({ pageId: target, sourcePageId: hidden, targetPageId: page });
    await newPage(hiddenReq, 'H5-004', ep);
    const url = '/api/requirements/'+hiddenReq;
    await ok('DELETE', url);
    app.db.prepare("UPDATE pages SET code='ADM-003' WHERE id=?").run(hidden);
    const assertTrashed = () => {
      assert.ok(app.db.prepare('SELECT deleted_at FROM requirements WHERE id=?').get(hiddenReq)?.deleted_at);
      assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM pages WHERE requirement_id=? AND deleted_at IS NOT NULL').get(hiddenReq)?.n, 2);
    };
    const rejected = await request('POST', url+'/restore');
    assert.equal(rejected.statusCode, 409, rejected.body);
    assert.match(rejected.json().message, /跨端/);
    assertTrashed();
    app.db.prepare("UPDATE pages SET code='H5-003' WHERE id=?").run(hidden);
    app.db.exec(`DELETE FROM page_links;
      CREATE TRIGGER block_link BEFORE INSERT ON page_links BEGIN SELECT RAISE(ABORT, 'fixture sync failure'); END`);
    assert.equal((await request('POST', url+'/restore')).statusCode, 500);
    assertTrashed();
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM page_links').get()?.n, 0);
    app.db.exec('DROP TRIGGER block_link');
    await ok('POST', url+'/restore');
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM page_links').get()?.n, 1);
  });

  it('#7 enforces PRD view before download at creation, partial update and migration', async () => {
    const path = root+'/members';
    const make = async (username: string, canViewPrd: boolean) => (await ok('POST', path, {
      username, password, canViewPrd, canDownloadPrd: true, scopeType: 'project'
    })).member;
    const limited = await make('limited', false);
    const allowed = await make('allowed', true);
    assert.equal(limited.canDownloadPrd, false);
    assert.equal(allowed.canDownloadPrd, true);
    const edit = async (body: Record<string, unknown>) => (await ok('PATCH', path+'/'+limited.id, body)).member;
    assert.equal((await edit({ canDownloadPrd: true })).canDownloadPrd, false);
    assert.equal((await edit({ canViewPrd: true, canDownloadPrd: true })).canDownloadPrd, true);
    assert.equal((await edit({ canViewPrd: false })).canDownloadPrd, false);
    assert.equal((await edit({ canViewPrd: false, canDownloadPrd: true })).canDownloadPrd, false);
    app.db.prepare('UPDATE project_members SET can_download_prd=1 WHERE id=?').run(limited.id);
    app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_17_member_prd_permissions'");
    runSchemaMigrations(app.db);
    runSchemaMigrations(app.db);
    const value = (id: string) => app.db.prepare('SELECT can_download_prd FROM project_members WHERE id=?').get(id)?.can_download_prd;
    assert.deepEqual([value(limited.id), value(allowed.id)], [0, 1]);
  });

  it('#9 rejects stale save, reset and undo with the revision sent by the workbench client', async t => {
    const { writeWorkbenchStandard } = await import('../../web/src/pages/WorkbenchStandardsPage.js');
    const list = '/api/workbench/standards';
    const current = async () => (await ok('GET', list)).standards[0];
    const first = await current();
    const path = list+'/'+first.dimension;
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(init.credentials, 'include');
      const body = JSON.parse(String(init.body));
      assert.equal(typeof body.expectedUpdatedAt, 'string');
      const res = await request(init.method as HTTPMethods, url, body);
      return new Response(res.body, { status: res.statusCode });
    });
    const edit = (markdown: string) => ({ title: first.title, summary: first.summary, markdown, enabled: true });
    const writes = await Promise.allSettled(['one','two'].map(text => writeWorkbenchStandard(first, edit(text))));
    assert.equal(writes.filter(r => r.status === 'fulfilled').length, 1);
    assert.match(String(writes.find(r => r.status === 'rejected')?.reason), /已被他人修改/);
    const winner = await current();
    await assert.rejects(writeWorkbenchStandard(first, 'reset'), /已被他人修改/);
    assert.deepEqual(await current(), winner);
    const reset = await writeWorkbenchStandard(winner, 'reset');
    const undone = await writeWorkbenchStandard(reset, edit(winner.markdown));
    assert.equal(undone.markdown, winner.markdown);
    const next = await writeWorkbenchStandard(undone, 'reset');
    // Simulate a save between showing the undo toast and clicking its button.
    const other = await ok('PUT', path, { markdown: 'another writer', expectedUpdatedAt: next.updatedAt });
    await assert.rejects(writeWorkbenchStandard(next, edit(winner.markdown)), /已被他人修改/);
    assert.equal((await current()).markdown, 'another writer');
    assert.equal((await request('POST', path+'/reset', { expectedUpdatedAt: first.updatedAt })).statusCode, 409);
    await ok('POST', path+'/reset', { expectedUpdatedAt: other.standard.updatedAt });
  });

  it('PATCH clears type-dependent references and the generated edge in the same transaction', async () => {
    for (const actionType of ['stay_end','toast_stay','return_to_source']) {
      const rule = await createRule({ targetPageId: target, targetEntryCode: 'payment', paramsNote: 'orderId',
        sourceType: 'external', externalEntryType: 'qrcode', externalEntryLabel: 'Scan' });
      const url = rules+'/'+rule.id;
      const body = { actionType, sourceType: 'page', sourcePageId: page };
      app.db.exec("CREATE TRIGGER block_prune BEFORE DELETE ON page_links BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
      assert.equal((await request('PATCH', url, body)).statusCode, 500);
      assert.equal(app.db.prepare('SELECT action_type FROM page_flow_rules WHERE id=?').get(rule.id)?.action_type, 'forward');
      app.db.exec('DROP TRIGGER block_prune');
      const patched = (await ok('PATCH', url, body)).rule;
      assert.deepEqual([patched.targetPageId, patched.targetEntryCode, patched.externalEntryType, patched.externalEntryLabel,
        patched.paramsNote], [null, '', '', '', 'orderId']);
      assert.equal(app.db.prepare('SELECT 1 FROM page_links WHERE rule_id=?').get(rule.id), undefined);
      const back = (await ok('PATCH', url, { actionType: 'forward', sourceType: 'external' })).rule;
      assert.deepEqual([back.targetPageId, back.targetEntryCode, back.sourcePageId], [null, '', null]);
    }
  });

  async function publishFixture(edit?: (manifest: import('../src/modules/review/snapshot-content.js').Manifest) => void) {
    confirmReleaseFixture(app, project);
    const { snapshot } = await ok('POST', root+'/snapshots', { versionLabel: 'review fixture', activate: false });
    if (edit) {
      const manifest = JSON.parse(String(app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snapshot.id)?.manifest_json));
      edit(manifest);
      app.db.prepare('UPDATE review_snapshots SET manifest_json=? WHERE id=?').run(JSON.stringify(manifest), snapshot.id);
    }
    await ok('POST', root+'/snapshots/'+snapshot.id+'/activate');
  }

  it('复审 1：删除前核对确认时的完整后代集合', async () => {
    const pm = await member('pm');
    const parent = await createRule({ targetPageId: target });
    const child = await createRule({ parentRuleId: parent.id, targetPageId: target });
    const removed = await createRule({ parentRuleId: child.id });
    await publishFixture();
    await ok('DELETE', rules+'/'+removed.id, seen(removed.id));
    const added = await createRule({ parentRuleId: child.id, targetPageId: target });
    const displayed = (await request('GET', rules, undefined, pm, host)).json().rules;
    assert.deepEqual(displayed.map((r: { id: string }) => r.id).sort(), [parent.id, child.id, removed.id].sort());
    const shown = Object.fromEntries(displayed.map((r: { id: string; updatedAt: string }) => [r.id, r.updatedAt]));
    const del = (expectedDescendantIds: unknown, versions: Record<string, string> = shown) =>
      request('DELETE', rules+'/'+parent.id, { expectedDescendantIds, expectedVersions: versions }, pm, host);
    const before = () => ['page_flow_rules', 'page_links'].map(table => app.db.prepare('SELECT * FROM '+table+' ORDER BY id').all());
    const original = before();
    const displayedDescendants = displayed.filter((r: { id: string }) => r.id !== parent.id).map((r: { id: string }) => r.id);
    for (const expected of [[], displayedDescendants]) {
      const mismatch = await del(expected);
      assert.equal(mismatch.statusCode, 409, mismatch.body);
      assert.deepEqual(mismatch.json().actualDescendantIds, [child.id, added.id].sort());
      assert.match(mismatch.json().error, /2 条后代/);
      assert.deepEqual(before(), original);
    }
    assert.equal((await del([5])).statusCode, 400);
    const inaccessible = await createRule({ parentRuleId: parent.id, targetPageId: hidden });
    const denied = await del([]);
    assert.equal(denied.statusCode, 403);
    assert.ok(!denied.body.includes(inaccessible.id));
    await ok('DELETE', rules+'/'+inaccessible.id, seen(inaccessible.id));
    assert.equal((await del([added.id, child.id, child.id], seen(parent.id).expectedVersions)).statusCode, 200);
    assert.deepEqual(before(), [[], []]);
    const legacy = await createRule();
    await createRule({ parentRuleId: legacy.id });
    assert.equal((await ok('DELETE', rules+'/'+legacy.id, seen(legacy.id))).affectedRuleIds.length, 2);
  });

  it('终审 1：不说明所见内容的旧客户端删除请求一律 428，草稿分支原样保留', async () => {
    const parent = await createRule({ targetPageId: target });
    await publishFixture();
    await createRule({ parentRuleId: parent.id, targetPageId: target });
    const rows = () => app.db.prepare('SELECT id FROM page_flow_rules ORDER BY id').all();
    const original = rows();
    for (const body of [undefined, {}, { expectedDescendantIds: [] }]) {
      const res = await request('DELETE', rules+'/'+parent.id, body);
      assert.equal(res.statusCode, 428, res.body);
      assert.match(res.json().error, /刷新/);
      assert.deepEqual(rows(), original);
    }
  });

  it('终审 2：发布后在草稿里改过的规则，按发布版本删除会被拒绝（409）', async () => {
    const pm = await member('pm');
    const rule = await createRule({ targetPageId: target, triggerLabel: '发布时的按钮' });
    await publishFixture();
    const shown = (await request('GET', rules, undefined, pm, host)).json().rules as Array<{ id: string; updatedAt: string }>;
    const frozenAt = shown.find(r => r.id === rule.id)!.updatedAt;
    await new Promise(r => setTimeout(r, 5));
    await ok('PATCH', rules+'/'+rule.id, { triggerLabel: '草稿里改过的按钮' });
    const res = await request('DELETE', rules+'/'+rule.id, { expectedDescendantIds: [], expectedVersions: { [rule.id]: frozenAt } }, pm, host);
    assert.equal(res.statusCode, 409, res.body);
    assert.ok(app.db.prepare('SELECT 1 FROM page_flow_rules WHERE id=?').get(rule.id));
    // With the current version it goes through.
    assert.equal((await request('DELETE', rules+'/'+rule.id, seen(rule.id), pm, host)).statusCode, 200);
  });

  it('v2.13.3：按需求受限的读者拿不到整项目的发布备注（可能点名其看不到的页面）', async () => {
    const pm = await member('pm');
    confirmReleaseFixture(app, project);
    const { snapshot } = await ok('POST', root+'/snapshots', { versionLabel: 'noted', note: '更新页面 [H5-003] 私密页面', activate: true });
    assert.ok(snapshot);
    const scoped = (await request('GET', root+'/review-data', undefined, pm, host)).json();
    assert.equal(scoped.activeSnapshot?.note ?? '', '');
    assert.doesNotMatch(JSON.stringify(scoped.activeSnapshot ?? {}), /私密页面/);
    const full = await ok('GET', root+'/review-data');
    assert.match(String(full.activeSnapshot?.note ?? ''), /私密页面/);
  });

  it('复审 2：PATCH 同时校验原规则和新规则的权限', async () => {
    const pm = await member('pm');
    for (const [before, after] of [
      [{ sourcePageId: hidden }, { sourcePageId: page }],
      [{ targetPageId: hidden }, { targetPageId: null, actionType: 'stay_end' }],
      [{ requirementId: hiddenReq }, { requirementId: req }],
      [{ pageId: hidden }, { requirementId: req }],
      [{ sourcePageId: page }, { sourcePageId: hidden }],
      [{ targetPageId: page }, { targetPageId: hidden }],
      [{ requirementId: req }, { requirementId: hiddenReq }]
    ]) {
      const rule = await createRule({ ...before });
      const rows = () => [app.db.prepare('SELECT * FROM page_flow_rules WHERE id=?').get(rule.id),
        app.db.prepare('SELECT * FROM page_links WHERE rule_id=?').get(rule.id)];
      const original = rows();
      const res = await request('PATCH', rules+'/'+rule.id, { ...after, triggerLabel: 'changed' }, pm, host);
      assert.equal(res.statusCode, 403, res.body);
      assert.deepEqual(rows(), original);
    }
    const other = await ok('POST', '/api/projects', { slug: 'foreign-rule', name: 'Other' });
    const foreignReq = await ok('POST', '/api/projects/'+other.id+'/requirements', { title: 'Other' });
    const foreignPage = await newPage(foreignReq.id, 'H5-foreign');
    const legacy = await createRule({ targetPageId: target });
    app.db.prepare('UPDATE page_flow_rules SET target_page_id=? WHERE id=?').run(foreignPage, legacy.id);
    const unscoped = await member('pm', false);
    assert.equal((await request('PATCH', rules+'/'+legacy.id, { targetPageId: target }, unscoped, host)).statusCode, 403);
    assert.equal(app.db.prepare('SELECT target_page_id FROM page_flow_rules WHERE id=?').get(legacy.id)?.target_page_id, foreignPage);
    const visible = await createRule({ targetPageId: page });
    const allowed = await request('PATCH', rules+'/'+visible.id, { targetPageId: target }, pm, host);
    assert.equal(allowed.statusCode, 200, allowed.body);
    assert.equal(allowed.json().rule.targetPageId, target);
  });

  it('复审 3：MCP 在归一化前拒绝整批错误类型', async () => {
    const original = await createRule({ targetPageId: target });
    const good = { actionType: 'forward', triggerLabel: 'valid', targetPageId: target };
    const rows = () => ['page_flow_rules', 'page_links'].map(table => app.db.prepare('SELECT * FROM '+table).all());
    const before = rows();
    for (const [key, value] of Object.entries({ id: false, sourcePageId: null, sourcePageCode: [],
      targetPageId: 42, targetPageCode: {}, requirementId: 1, parentRuleId: 0, modalEntryFile: false,
      targetSubView: 7, note: true, paramsNote: 8, triggerLabel: 42 })) {
      const failed = await mcp('upsert_page_flow_rules', { pageId: page, rules: [good, { ...good, [key]: value }] }, true);
      assert.ok(failed.error.includes('rules[1].'+key), failed.error);
      assert.deepEqual(rows(), before);
    }
    assert.match((await mcp('upsert_page_flow_rules', { projectId: 0, pageId: page, rules: [] }, true)).error, /projectId/);
    assert.deepEqual(rows(), before);
    const args = { pageId: page, mode: 'replace', rules: [{ ...good, targetPageId: null, parentRuleId: null }] };
    const preview = await mcp('upsert_page_flow_rules', { ...args, preview: true });
    const replaced = await mcp('upsert_page_flow_rules', { ...args, expectedRuleRevision: preview.revision });
    assert.equal(replaced.count, 1);
    assert.notEqual(replaced.rules[0].id, original.id);
  });

  it('复审 4：工作台图谱与血缘仅在工作台身份和域名下读取实时数据', async t => {
    const { api } = await import('../../web/src/lib/api.js');
    const pm = await member('pm'), visitor = await guest();
    const workbench = 'workbench.fixture.test';
    await createRule({ targetPageId: target, triggerLabel: 'published' });
    await publishFixture();
    await createRule({ targetPageId: target, triggerLabel: 'only-live' });
    app.db.prepare("INSERT OR REPLACE INTO system_settings(key,value,updated_at) VALUES ('workbenchUrl',?,?)")
      .run('https://' + workbench, 't');
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      calls.push(url);
      const res = await request('GET', url, undefined, admin, workbench);
      return new Response(res.body, { status: res.statusCode });
    });
    const graph = await api.getPageGraph(project, { endpointId: ep, requirementId: req });
    assert.ok(graph.edges.some(edge => edge.triggerLabel === 'only-live'));
    // Lineage deduplicates identical targets only when their triggers also match.
    const lineage = await api.getPageLineage(page);
    assert.ok(lineage.downstream.some(edge => edge.triggerLabel === 'only-live'));
    for (const url of calls) {
      assert.equal(new URL(url,'http://localhost').searchParams.get('source'), 'live');
      assert.equal((await request('GET', url, undefined, admin, host)).statusCode, 401);
      assert.equal((await request('GET', url, undefined, admin, 'unknown.fixture.test')).statusCode, 404);
      const published = await request('GET', url, undefined, pm, host);
      assert.equal(published.statusCode, 200, published.body);
      assert.ok(published.body.includes('published'));
      assert.ok(!published.body.includes('only-live'));
      assert.equal((await request('GET', url, undefined, pm, workbench)).statusCode, 401);
      assert.equal((await request('GET', url, undefined, visitor, host)).statusCode, 401);
    }
    assert.equal(calls.length, 2);
    assert.ok(calls[0].includes('endpointId='+ep) && calls[0].includes('requirementId='+req));
  });

  it('复审 5：通用规范保存和重置缺少版本返回 428，过期返回 409', async () => {
    const path = '/api/workbench/standards/workflow_ai';
    const read = async () => (await ok('GET', '/api/workbench/standards')).standards.find((s: { dimension: string }) => s.dimension === 'workflow_ai');
    const first = await read();
    for (const [method, url] of [['PUT', path], ['POST', path+'/reset']] as const) {
      for (const payload of [undefined, { markdown: 'oops' }]) {
        const missing = await request(method, url, payload);
        assert.equal(missing.statusCode, 428, missing.body);
        assert.match(missing.body, /刷新页面后再保存/);
      }
      assert.equal((await request(method, url, { expectedUpdatedAt: 'old' })).statusCode, 409);
      assert.deepEqual(await read(), first);
    }
    const saved = await ok('PUT', path, { markdown: 'changed', expectedUpdatedAt: first.updatedAt });
    const reset = await ok('POST', path+'/reset', { expectedUpdatedAt: saved.standard.updatedAt });
    assert.notEqual(reset.standard.updatedAt, saved.standard.updatedAt);
  });

  it('复审 6：混合快照按集合使 ETag 失效', async () => {
    const rule = await createRule({ targetPageId: target, triggerLabel: 'initial rule' });
    const notification = (await ok('POST', notifs(page), { title: 'initial note' })).notification;
    const reader = await member('pm', false);
    const cases = [
      ['pageLinks', 'UPDATE page_links SET trigger_label=? WHERE rule_id=?', rule.id],
      ['flowRules', 'UPDATE page_flow_rules SET trigger_label=? WHERE id=?', rule.id],
      ['pageNotifications', 'UPDATE page_notifications SET title=? WHERE id=?', notification.id]
    ] as const;
    for (const [unfrozen] of cases) {
      await publishFixture(manifest => { delete manifest.catalog![unfrozen]; });
      const path = root+'/review-data';
      for (const [field, sql, id] of cases) {
        const read = await request('GET', path, undefined, reader, host);
        const headers = { 'if-none-match': String(read.headers.etag) };
        assert.equal((await request('GET', path, undefined, reader, host, headers)).statusCode, 304);
        const text = unfrozen+'-'+field;
        app.db.prepare(sql).run(text, id); // Intentionally preserve timestamps and row count.
        const next = await request('GET', path, undefined, reader, host, headers);
        assert.equal(next.statusCode, field === unfrozen ? 200 : 304, field+' under '+unfrozen);
        if (field === unfrozen) {
          assert.notEqual(next.headers.etag, headers['if-none-match']);
          assert.ok(JSON.stringify(next.json()[field]).includes(text));
        }
      }
    }
  });

  it('复审 7：旧快照回退连线按冻结页面与成员权限筛选', async () => {
    const pm = await member('pm');
    await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: target, triggerLabel: 'manual-visible' });
    await createRule({ targetPageId: target, triggerLabel: 'rule-visible' });
    await createRule({ targetPageId: target, sourcePageId: hidden, triggerLabel: 'secret-source' });
    await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: hidden, triggerLabel: 'secret-target' });
    await publishFixture(manifest => { delete manifest.catalog!.pageLinks; delete manifest.catalog!.flowRules; });
    await ok('DELETE', '/api/pages/'+page);
    await ok('DELETE', '/api/pages/'+target);
    for (const [path, key] of [[root+'/review-data', 'pageLinks'], [root+'/page-graph','edges'], ['/api/pages/'+page+'/lineage','downstream']]) {
      const res = await request('GET', path, undefined, pm, host);
      assert.equal(res.statusCode, 200, res.body);
      const links = res.json()[key];
      assert.deepEqual(links.map((l: { triggerLabel: string }) => l.triggerLabel).sort(), ['manual-visible', 'rule-visible']);
    }
    const live = await ok('GET', root+'/review-data?source=live');
    assert.deepEqual(live.pageLinks, []);
  });

  // A page still in a release cannot be purged (page_in_release); a trashed one is located through the release.
  it('血缘：回收站页面按正式站项目定位，历史时间缺失时按更新时间和 ID 排序', async () => {
    const pm = await member('pm');
    app.db.prepare("UPDATE pages SET canonical_key='lineage' WHERE id IN (?,?)").run(page, target);
    await publishFixture(manifest => {
      delete (manifest.catalog as Partial<NonNullable<typeof manifest.catalog>>).pages;
      for (const p of manifest.pages) p.updatedAt = '2026-01-01';
      manifest.pages.sort((a, b) => b.id.localeCompare(a.id));
    });
    await ok('DELETE', '/api/pages/'+page);
    assert.equal((await request('DELETE', '/api/pages/'+page+'/purge')).statusCode, 409);
    const url = '/api/pages/'+page+'/lineage';
    const res = await request('GET', url, undefined, pm, host);
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().lineageVersions.map((p: { id: string }) => p.id), [page,target].sort());
    assert.ok(res.json().lineageVersions.every((p: { createdAt: string }) => p.createdAt === '2026-01-01'));
    assert.equal((await request('GET', url+'?source=live')).statusCode, 404);
    await ok('POST', '/api/projects', { slug: 'unrelated', name: 'Other', publicDomain: 'other.fixture.test' });
    assert.equal((await request('GET', url, undefined, admin, 'other.fixture.test')).statusCode, 404);
  });
});
