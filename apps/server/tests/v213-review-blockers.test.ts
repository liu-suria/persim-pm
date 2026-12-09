import { atomicPagePut } from './fixtures/atomic-page.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { UpdateFlowRuleSchema } from '@persim/shared';
import { createApp } from './fixtures/authenticated-setup.js';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';

describe('v2.13 migration integrity', () => {
  it('01a compares every migrated field, rolls back key or ID conflicts, and accepts identical rows', () => {
    const db = new DatabaseSync(':memory:');
    try {
      initSchema(db);
      // Replay the replacement from its original schema. Explicit release scopes are added later.
      db.exec(`DELETE FROM schema_migrations WHERE version='2026_12_legacy_a_release_log_scope';
        INSERT INTO projects(id, slug, name, created_at, updated_at) VALUES ('p','p','p','t','t');
        CREATE TABLE project_specs(id TEXT PRIMARY KEY, project_id TEXT, kind TEXT, key TEXT, label TEXT, value_json TEXT, updated_at TEXT);
        INSERT INTO project_specs VALUES ('r','p','release_log','r','rel','{}','t'),
          ('a','p','api_doc','a','api','{}','t'), ('g','p','glossary','g','std','{}','t');
        CREATE TABLE project_api_docs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, doc_key TEXT NOT NULL, label TEXT NOT NULL, value_json TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(project_id, doc_key));
        INSERT INTO project_api_docs VALUES ('other','p','a','api','{}','t');
        DELETE FROM schema_migrations WHERE version LIKE '%_14_replace_project_specs';`);
      assert.throws(() => runSchemaMigrations(db), /migration conflict/);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM project_release_logs').get()?.n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM project_specs').get()?.n, 3);
      db.exec("UPDATE project_api_docs SET id='a', value_json='different'");
      assert.throws(() => runSchemaMigrations(db), /migration conflict/);
      db.exec(`UPDATE project_api_docs SET value_json='{}';
        INSERT INTO project_standard_overrides VALUES ('g','p','wrong','glossary','g','std','{}','t');`);
      assert.throws(() => runSchemaMigrations(db), /migration conflict/);
      db.exec("UPDATE project_standard_overrides SET dimension='language_fields'");
      runSchemaMigrations(db);
      runSchemaMigrations(db);
      assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='project_specs'").get(), undefined);
      for (const table of ['project_release_logs', 'project_api_docs', 'project_standard_overrides']) {
        assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()?.n, 1);
      }
    } finally { db.close(); }
  });

  it('01b locks the emptiness check and DROP together and preserves populated obsolete tables', () => {
    const db = new DatabaseSync(':memory:');
    try {
      initSchema(db);
      db.exec("CREATE TABLE proposal_syntheses(id TEXT); INSERT INTO proposal_syntheses VALUES ('keep')");
      const trace: string[] = [];
      for (const method of ['exec','prepare'] as const) {
        const original = db[method].bind(db);
        Object.defineProperty(db, method, { value: (sql: string) => { trace.push(sql); return original(sql); } });
      }
      const rerun = () => {
        db.exec("DELETE FROM schema_migrations WHERE version LIKE '%_15_drop_obsolete_empty_tables'");
        runSchemaMigrations(db);
      };
      rerun();
      assert.equal(db.prepare('SELECT id FROM proposal_syntheses').get()?.id, 'keep');
      db.exec('DELETE FROM proposal_syntheses');
      trace.length = 0;
      rerun();
      const start = trace.indexOf('BEGIN IMMEDIATE');
      const check = trace.indexOf('SELECT 1 FROM proposal_syntheses LIMIT 1');
      const drop = trace.indexOf('DROP TABLE proposal_syntheses');
      assert.ok(start >= 0 && start < check && check < drop && trace.indexOf('COMMIT') > drop);
    } finally { db.close(); }
  });
});

describe('v2.13 authenticated review and handoff', () => {
  let app: FastifyInstance;
  let admin: string, project: string, other: string, req: string, hiddenReq: string, foreignReq: string;
  let page: string, target: string, hidden: string, foreign: string, ep: string;
  let rules: string, root: string;
  const host = 'review.blockers.test';
  const password = 'Fixture-Only-2026';
  const cookieOf = (raw: string | string[] | undefined, name?: string) => {
    const cookies = Array.isArray(raw) ? raw : [String(raw)];
    return String(cookies.find(c => !name || c.startsWith(name + '='))).split(';')[0];
  };
  function request(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin,
    domain = 'localhost', extra: Record<string, string> = {}) {
    return app.inject({ method, url, payload, headers: { cookie, host: domain, ...extra } });
  }
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) {
    // Page HTML is atomic v2 only: a legacy page draft save is committed as a v2 revision instead.
    const atomic = atomicPagePut(app.db, method, url, payload);
    if (atomic) return atomic;
    const res = await request(method, url, payload, cookie);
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
    project = (await ok('POST', '/api/projects', { slug: 'blockers', name: 'Review', publicDomain: host })).id;
    other = (await ok('POST', '/api/projects', { slug: 'other', name: 'Other' })).id;
    root = `/api/projects/${project}`;
    rules = root + '/flow-rules';
    ep = (await ok('POST', root + '/endpoints', { code: 'H5', name: 'Mobile', kind: 'h5' })).id;
    req = (await ok('POST', root + '/requirements', { code: 'R1', title: 'Visible' })).id;
    hiddenReq = (await ok('POST', root + '/requirements', { code: 'R2', title: 'Private' })).id;
    foreignReq = (await ok('POST', `/api/projects/${other}/requirements`, { title: 'Other requirement' })).id;
    page = await newPage(req, 'H5-001', ep);
    target = await newPage(req, 'H5-002', ep);
    hidden = await newPage(hiddenReq, 'H5-003', ep);
    foreign = await newPage(foreignReq, 'H5-004');
  });
  afterEach(async () => { await app.close(); });

  it('03 validates live project ownership for every reference and fences read joins', async () => {
    const trash = await newPage(req, 'H5-trash');
    app.db.prepare("UPDATE pages SET deleted_at='t' WHERE id=?").run(trash);
    const rule = await createRule();
    for (const invalid of [trash, foreign, 'missing']) {
      for (const key of ['sourcePageId','targetPageId']) {
        const payload = { [key]: invalid, actionType: 'stay_end', sourceType: 'external' };
        assert.equal((await request('POST', rules, { pageId: page, ...payload })).statusCode, 404);
        assert.equal((await request('PATCH', rules + '/' + rule.id, payload)).statusCode, 404);
      }
      assert.equal((await request('POST', rules, { pageId: invalid })).statusCode, 404);
      assert.equal((await request('POST', notifs(page), { targetPageId: invalid })).statusCode, 404);
      assert.equal((await request('POST', notifs(invalid), {})).statusCode, 404);
    }
    assert.equal((await request('POST', notifs(page), { requirementId: foreignReq })).statusCode, 404);
    assert.equal((await request('POST', rules, { pageId: page, requirementId: foreignReq })).statusCode, 404);
    assert.equal((await request('PATCH', rules + '/' + rule.id, { requirementId: foreignReq })).statusCode, 404);
    const notification = (await ok('POST', notifs(page), {})).notification;
    app.db.prepare('UPDATE page_notifications SET target_page_id=? WHERE id=?').run(foreign, notification.id);
    app.db.prepare('UPDATE page_flow_rules SET target_page_id=? WHERE id=?').run(foreign, rule.id);
    assert.equal((await ok('GET', notifs(page))).notifications[0].targetPageTitle, undefined);
    const result = await mcp('list_page_flow_rules', { projectId: project, pageId: page });
    assert.equal(result.rules[0].targetPageTitle, undefined);
    assert.ok(!(await ok('GET', rules)).rules.some((r: { id: string }) => r.id === rule.id));
  });

  it('04 enforces notification visibility, canEditSpec and scoped target titles', async () => {
    const pm = await member('pm'), viewer = await member('customer'), visitor = await guest();
    const id = (await ok('POST', notifs(page), { title: 'Visible message', targetPageId: hidden })).notification.id;
    for (const who of [viewer, visitor, pm]) {
      const res = await request('GET', notifs(page), undefined, who, host);
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.json().notifications[0].targetPageTitle, undefined);
      assert.equal((await request('GET', notifs(hidden), undefined, who, host)).statusCode, 404);
      const aggregate = (await request('GET', root + '/review-data', undefined, who, host)).json();
      assert.equal(aggregate.pageNotifications[0].title, 'Visible message');
      assert.equal(aggregate.pageNotifications[0].targetPageTitle, undefined);
    }
    for (const [verb, path] of [['POST',notifs(page)],['DELETE',notifs(page)+'/'+id]] as const) {
      assert.equal((await request(verb, path, verb === 'POST' ? {} : undefined, viewer, host)).statusCode, 403);
    }
    assert.equal((await request('POST', notifs(page), { targetPageId: hidden }, pm, host)).statusCode, 403);
    assert.equal((await request('POST', notifs(hidden), {}, pm, host)).statusCode, 403);
    const own = (await request('POST', notifs(page), {}, pm, host)).json().notification;
    assert.equal((await request('DELETE', notifs(page)+'/'+own.id, undefined, pm, host)).statusCode, 200);
    confirmReleaseFixture(app, project);
    await ok('POST', root + '/snapshots', { versionLabel: 'fixture', activate: true });
    const later = await newPage(req, 'H5-later');
    assert.equal((await request('GET', notifs(later), undefined, visitor, host)).statusCode, 404);
  });

  it('05 validates parent ancestry and returns every cascade ID with synchronized pages', async () => {
    const parent = await createRule(), child = await createRule({ parentRuleId: parent.id, targetPageId: target });
    const grandchild = await createRule({ parentRuleId: child.id, targetPageId: target });
    for (const invalid of [parent.id, grandchild.id, 'missing']) {
      assert.equal((await request('PATCH', rules+'/'+parent.id, { parentRuleId: invalid })).statusCode, 400);
    }
    assert.equal((await request('POST', rules, { pageId: target, parentRuleId: parent.id })).statusCode, 400);
    assert.equal((await request('POST', `/api/projects/${other}/flow-rules`, { pageId: foreign, parentRuleId: parent.id })).statusCode, 400);
    const legacy = await createRule({ pageId: target, targetPageId: page });
    const survivor = await createRule({ pageId: target, targetPageId: hidden });
    app.db.prepare('UPDATE page_flow_rules SET parent_rule_id=? WHERE id=?').run(child.id, legacy.id);
    app.db.prepare("UPDATE page_links SET trigger_label='stale' WHERE rule_id=?").run(survivor.id);
    const deleted = await ok('DELETE', rules+'/'+parent.id, seen(parent.id));
    assert.deepEqual(new Set(deleted.affectedRuleIds), new Set([parent.id, child.id, grandchild.id, legacy.id]));
    const links = app.db.prepare('SELECT * FROM page_links').all();
    assert.deepEqual(links.map(l => l.rule_id), [survivor.id]);
    assert.equal(links[0].trigger_label, survivor.triggerLabel);
    assert.deepEqual((await ok('GET', root+'/review-data')).flowRules.map((r: { id: string }) => r.id), [survivor.id]);
  });

  it('06 requires both global scope and configuration role on standard writes and resets', async () => {
    const path = '/api/workbench/standards/workflow_ai';
    for (const [role, projects, expected] of [['pm',[project],403],['reviewer',[],403],['pm',[],200]] as const) {
      const username = role + expected;
      await ok('POST', '/api/workbench-users', { username, role, password, projectScopeMode: projects.length ? 'selected' : 'all', projectIds: projects });
      const login = await request('POST', '/api/auth/login', { username, password }, '');
      const cookie = cookieOf(login.headers['set-cookie']);
      for (const [verb, url] of [['PUT',path],['POST',path+'/reset']] as const) {
        const revision = (await ok('GET', '/api/workbench/standards')).standards.find((s: { dimension: string }) => s.dimension === 'workflow_ai').updatedAt;
        const res = await request(verb, url, { markdown: 'Changed', expectedUpdatedAt: revision }, cookie);
        assert.equal(res.statusCode, expected, res.body);
      }
    }
  });

  it('07 shares MCP validation, batch parent mapping, modal files and transactional links', async () => {
    const batch = async (rules: unknown[], mode = 'replace', failed = false) => {
      const args = { pageId: page, mode, rules };
      let expectedRuleRevision;
      if (mode === 'replace') expectedRuleRevision = (await mcp('upsert_page_flow_rules', { ...args, preview: true })).revision;
      return mcp('upsert_page_flow_rules', { ...args, expectedRuleRevision }, failed);
    };
    const child = { id: 'c', parentRuleId: 'p', modalEntryFile: 'pay.html', actionType: 'forward',
      triggerLabel: 'Pay', targetPageCode: 'H5-002' };
    const parent = { id: 'p', triggerLabel: 'Open', actionType: 'stay_end' };
    const saved = (await batch([child, parent])).rules;
    assert.equal(saved[0].parentRuleId, saved[1].id);
    assert.equal(saved[0].modalEntryFile, 'pay.html');
    assert.equal((await ok('GET', rules)).rules[0].id, saved[0].id);
    assert.equal(app.db.prepare('SELECT rule_id FROM page_links').get()?.rule_id, saved[0].id);
    const cross = await newPage(req, 'ADM-1');
    for (const invalid of [{ ...child, targetPageId: cross }, { ...child, targetPageId: foreign },
      { ...child, parentRuleId: 'missing' }, { ...child, id: 'loop', parentRuleId: 'loop' }]) {
      await batch([parent, invalid], 'replace', true);
      assert.deepEqual((await mcp('list_page_flow_rules', { pageId: page })).rules, saved);
      assert.equal(app.db.prepare('SELECT COUNT(*) n FROM page_links').get()?.n, 1);
    }
    await batch([{ ...child, parentRuleId: saved[1].id }], 'append');
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM page_links').get()?.n, 2);
    await batch([]);
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM page_links').get()?.n, 0);
  });

  it('08 applies one H5-aware endpoint check to drafts, manual links, rules and page moves', async () => {
    const cross = await newPage(req, 'ADM-001', ep);
    // The page → target edge (it used to come from scanning a legacy draft save).
    await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: target });
    for (const ref of [{ targetPageId: cross }, { targetCode: 'ADM-404' }]) {
      assert.equal((await request('POST', root+'/page-links', { sourcePageId: page, ...ref })).statusCode, 400);
    }
    assert.equal((await request('POST', rules, { pageId: page, sourcePageId: cross })).statusCode, 400);
    assert.equal((await request('POST', notifs(page), { targetPageId: cross })).statusCode, 400);
    const nextEp = (await ok('POST', root+'/endpoints', { name: 'Desktop', code: 'ADM', kind: 'desktop' })).id;
    for (const [id, direction] of [[target, '入边'], [page, '出边']]) {
      const res = await request('PATCH', `/api/pages/${id}`, { endpointId: nextEp });
      assert.equal(res.statusCode, 400, res.body);
      assert.ok(res.json().error.includes(direction));
      assert.equal(app.db.prepare('SELECT endpoint_id FROM pages WHERE id=?').get(id)?.endpoint_id, ep);
    }
    await mcp('create_or_update_page', { pageId: target, endpointId: nextEp }, true);
    assert.equal((await request('PATCH', `/api/pages/${cross}`, { endpointId: nextEp })).statusCode, 200);
  });

  it('09 preserves independent edges, updates rule copy, rejects direct deletion and rolls back sync failures', async () => {
    const manual = (await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: target })).link.id;
    const rule = await createRule({ targetPageId: target });
    const edge = () => app.db.prepare('SELECT * FROM page_links WHERE rule_id=?').get(rule.id)!;
    const id = edge().id;
    await ok('PATCH', rules+'/'+rule.id, { triggerLabel: 'Retry', paramsNote: 'detail' });
    assert.deepEqual([edge().id, edge().source, edge().trigger_label, edge().params_note], [id, 'flow_rule','Retry','detail']);
    const blocked = await request('DELETE', '/api/page-links/'+id);
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().ruleId, rule.id);
    app.db.exec("CREATE TRIGGER fail_edge BEFORE UPDATE ON page_links BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
    assert.equal((await request('PATCH', rules+'/'+rule.id, { triggerLabel: 'rollback' })).statusCode, 500);
    assert.equal((await ok('GET', rules)).rules[0].triggerLabel, 'Retry');
    assert.equal(edge().trigger_label, 'Retry');
    app.db.exec('DROP TRIGGER fail_edge');
    await ok('DELETE', rules+'/'+rule.id, seen(rule.id));
    // Markup links are no longer copied into page_links on a save (legacy draft saves are gone).
    assert.deepEqual(app.db.prepare('SELECT source FROM page_links ORDER BY source').all().map(l => l.source), ['manual']);
    await ok('DELETE', '/api/page-links/'+manual);
  });

  it('09b upgrades legacy generated edges without claiming independent links', async () => {
    const rule = await createRule({ targetPageId: target });
    const manual = (await ok('POST', root+'/page-links', { sourcePageId: page, targetPageId: target })).link.id;
    app.db.exec(`DROP INDEX idx_page_links_rule;
      ALTER TABLE page_links DROP COLUMN source;
      ALTER TABLE page_links DROP COLUMN rule_id;
      DELETE FROM schema_migrations WHERE version='202611_v2_16_flow_link_ownership';`);
    runSchemaMigrations(app.db);
    const generated = app.db.prepare('SELECT rule_id, source FROM page_links WHERE id!=?').get(manual)!;
    assert.deepEqual([generated.rule_id, generated.source], [rule.id, 'flow_rule']);
    assert.equal(app.db.prepare('SELECT source FROM page_links WHERE id=?').get(manual)?.source, 'manual');
    await ok('DELETE', rules+'/'+rule.id, seen(rule.id));
    assert.deepEqual(app.db.prepare('SELECT id FROM page_links').all().map(l => l.id), [manual]);
  });

  it('S4 deletes the exact confirmed subtree and exposes the surviving review graph', async () => {
    const parent = await createRule({ targetPageId: target });
    const child = await createRule({ parentRuleId: parent.id, targetPageId: target });
    const grandchild = await createRule({ parentRuleId: child.id, targetPageId: target });
    const keep = await createRule({ targetPageId: page });
    const pm = await member('pm', false);
    const read = await request('GET', rules, undefined, pm, host);
    assert.equal(read.statusCode, 200, read.body);
    const displayed: Array<{ id: string; updatedAt: string }> = read.json().rules;
    const subtree = [parent.id, child.id, grandchild.id];
    const removed = await request('DELETE', rules+'/'+parent.id, {
      expectedDescendantIds: [child.id, grandchild.id],
      expectedVersions: Object.fromEntries(displayed.filter(r => subtree.includes(r.id)).map(r => [r.id, r.updatedAt])),
    }, pm, host);
    assert.equal(removed.statusCode, 200, removed.body);
    assert.deepEqual(removed.json().affectedRuleIds.sort(), subtree.sort());
    const after = await ok('GET', root+'/review-data');
    assert.deepEqual(after.flowRules.map((r: { id: string }) => r.id), [keep.id]);
    assert.deepEqual(after.pageLinks.map((l: { targetPageId: string }) => l.targetPageId), [page]);
  });

  it('10 parses default-free patches and only updates explicitly supplied columns', async () => {
    assert.deepEqual(UpdateFlowRuleSchema.parse({ feedbackText: '' }), { feedbackText: '' });
    assert.deepEqual(UpdateFlowRuleSchema.parse({}), {});
    const rule = await createRule({ scenarioName: 'Other', sourceType: 'external', externalEntryType: 'qrcode',
      modalEntryFile: 'sheet.html', feedbackText: 'before', sortOrder: 19, actionType: 'stay_end' });
    app.db.exec("CREATE TRIGGER untouched BEFORE UPDATE OF scenario_name,source_type,action_type,sort_order ON page_flow_rules BEGIN SELECT RAISE(ABORT,'unexpected update'); END");
    const patched = (await ok('PATCH', rules+'/'+rule.id, { feedbackText: '' })).rule;
    assert.deepEqual({ ...patched, updatedAt: rule.updatedAt }, { ...rule, feedbackText: '' });
    assert.deepEqual((await ok('PATCH', rules+'/'+rule.id, {})).rule, patched);
  });

  it('11 exposes public spec kinds through REST, product MCP, dev handoff and relay', async () => {
    const kinds = ['glossary','release_log'];
    for (const kind of kinds) await ok('POST', root+'/specs', { kind, key: kind, label: kind, value: { text: kind } });
    const token = (await ok('POST', root+'/dev-tokens', { track: 'fullstack', label: 'Fixture' })).token;
    const handoff = (await request('GET', '/api/dev/handoff', undefined, '', host, { authorization: 'Bearer '+token })).json();
    const wo = await ok('POST', root+'/work-orders', { title: 'Test relay' });
    const relay = await mcp('get_work_order_relay', { workOrderId: wo.workOrder?.id ?? wo.id });
    const sets = [(await ok('GET', root+'/specs')).specs, (await mcp('get_project_specs', { projectId: project })).specs,
      handoff.specs, relay.projectSpecs.specs];
    for (const items of sets) {
      for (const kind of kinds) {
        const row = items.find((r: { key: string }) => r.key === kind);
        const value = kind === 'release_log' ? { text: kind, visibilityScope: 'project_all' } : { text: kind };
        assert.deepEqual([row.kind,row.label,row.value], [kind,kind,value]);
        assert.equal(Object.hasOwn(row, 'doc_key'), false);
      }
    }
  });

  it('12 authenticates each flow-rule method on the pinned review host and enforces write scope', async () => {
    const pm = await member('pm'), viewer = await member('customer'), visitor = await guest();
    const rule = await createRule(), outOfScope = await createRule({ pageId: hidden, requirementId: null });
    for (const who of [pm, visitor]) {
      const res = await request('GET', rules, undefined, who, host);
      assert.equal(res.statusCode, 200, res.body);
      assert.deepEqual(res.json().rules.map((r: { id: string }) => r.id), [rule.id]);
    }
    for (const [verb, path, body] of [['POST',rules,{pageId: page}],['PATCH',rules+'/'+rule.id,{triggerLabel:'ok'}],
      ['DELETE',rules+'/'+rule.id,undefined]] as const) {
      assert.equal((await request(verb, path, body, '', host)).statusCode, 401);
      assert.equal((await request(verb, path, body, visitor, host)).statusCode, 401);
      assert.equal((await request(verb, path, body, viewer, host)).statusCode, 403);
      assert.ok((await request(verb, path, verb === 'DELETE' ? seen(rule.id) : body, pm, host)).statusCode < 300);
    }
    assert.equal((await request('POST', rules, { pageId: page, targetPageId: hidden }, pm, host)).statusCode, 403);
    assert.equal((await request('POST', rules, { pageId: page, requirementId: hiddenReq }, pm, host)).statusCode, 403);
    assert.equal((await request('PATCH', rules+'/'+outOfScope.id, { requirementId: req }, pm, host)).statusCode, 403);
    assert.equal((await request('DELETE', rules+'/'+outOfScope.id, undefined, pm, host)).statusCode, 403);
    assert.equal((await request('GET', `/api/projects/${other}/flow-rules`, undefined, pm, host)).statusCode, 404);
  });

  it('S1 invalidates conditional review data on global standard changes and reset', async () => {
    const url = root+'/review-data?lite=1';
    const read = (etag: string) => request('GET', url, undefined, admin, 'localhost', { 'if-none-match': etag });
    const before = await read('');
    const oldTag = String(before.headers.etag);
    assert.equal((await read(oldTag)).statusCode, 304);
    const path = '/api/workbench/standards/workflow_ai';
    const revision = (await ok('GET', '/api/workbench/standards')).standards.find((s: { dimension: string }) => s.dimension === 'workflow_ai').updatedAt;
    const saved = await ok('PUT',path,{ markdown: 'Global standard fixture', expectedUpdatedAt: revision });
    const changed = await read(oldTag);
    assert.equal(changed.statusCode, 200);
    assert.notEqual(changed.headers.etag, oldTag);
    assert.ok(changed.json().specialSpecs.some((s: { markdown: string }) => s.markdown === 'Global standard fixture'));
    await ok('POST',path+'/reset',{ expectedUpdatedAt: saved.standard.updatedAt });
    assert.equal((await read(String(changed.headers.etag))).statusCode, 200);
  });
});
