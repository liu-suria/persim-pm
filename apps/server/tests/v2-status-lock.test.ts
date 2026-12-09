import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';

// Audit 2026-12-08 (red line): MCP product tools never change requirements.status / review_status
// or pages.review_status, whatever spelling the agent uses. Only people change status in the
// workbench or the review site.
const SPELLINGS = [
  { status: 'done' },
  { reviewStatus: 'done' },
  { review_status: 'done' },
  { status: 'done', reviewStatus: 'done', review_status: 'done' },
] as const;

it('MCP product tools cannot change requirement or page status; REST (human) still can', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const rest = async (method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method, url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await rest('POST', '/api/projects', { name: 'Lock', slug: 'lock' });
  const project = '/api/projects/' + projectId;
  await rest('POST', project + '/endpoints', { name: 'Mobile', code: 'user', kind: 'miniprogram', codePrefix: 'C' });
  const { token } = await rest('POST', project + '/dev-tokens', { label: 'Agent', track: 'product' });
  const mcp = async (name: string, args: Record<string, unknown>, rejectedKey?: string) => {
    const res = await app.inject({
      method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    assert.equal(res.statusCode, 200, res.body);
    const result = res.json().result;
    assert.equal(result.isError, rejectedKey ? true : undefined, result.content[0].text);
    if (rejectedKey) assert.ok(JSON.parse(result.content[0].text).error.includes('未知参数：' + rejectedKey));
    return JSON.parse(result.content[0].text);
  };
  const req = (id: string) => app.db.prepare('SELECT status, review_status FROM requirements WHERE id = ?').get(id) as
    { status: string; review_status: string };
  const page = (id: string) => app.db.prepare('SELECT review_status FROM pages WHERE id = ?').get(id) as { review_status: string };

  for (const spelling of SPELLINGS) {
    const label = JSON.stringify(spelling);
    const key = Object.keys(spelling)[0]!;
    await mcp('create_or_update_requirement', { projectId, title: 'R ' + label, ...spelling }, key);
    const created = await mcp('create_or_update_requirement', { projectId, title: 'R ' + label });
    const reqId = created.requirement.id as string;
    const initial = req(reqId);
    assert.notEqual(initial.status, 'done', label);
    assert.notEqual(initial.review_status, 'done', label);
    await mcp('create_or_update_requirement', { requirementId: reqId, title: 'R2 ' + label, ...spelling }, key);
    assert.deepEqual(req(reqId), initial, label);

    await mcp('create_or_update_page', { requirementId: reqId, title: 'P ' + label, ...spelling }, key);
    const pageId = (await mcp('create_or_update_page', { requirementId: reqId, title: 'P ' + label })).page.id as string;
    const pageInitial = page(pageId);
    assert.notEqual(pageInitial.review_status, 'done', label);
    await mcp('create_or_update_page', { pageId, title: 'P2 ' + label, ...spelling }, key);
    assert.deepEqual(page(pageId), pageInitial, label);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'review.status_changed' AND entity_id IN (?, ?)")
      .get(reqId, pageId)?.n, 0, label);

    // The human path is unchanged.
    await rest('PATCH', project + '/requirements/' + reqId, { reviewStatus: 'done' });
    assert.equal(req(reqId).review_status, 'done', label);
    await rest('PATCH', '/api/pages/' + pageId, { reviewStatus: 'done' });
    assert.equal(page(pageId).review_status, 'done', label);
  }
});

it('dev and QA agents change status only with the owner\'s verbatim confirmation', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const rest = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await rest('/api/projects', { name: 'Dev', slug: 'dev-lock' });
  const project = '/api/projects/' + projectId;
  const { id: reqId } = await rest(project + '/requirements', { title: 'R' });
  const { token } = await rest(project + '/dev-tokens', { label: 'FE', track: 'frontend' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await app.inject({
      method: 'POST', url: '/dev-mcp', headers: { authorization: 'Bearer ' + token },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json().result as { isError?: boolean; content: Array<{ text: string }> };
  };
  const status = () => (app.db.prepare('SELECT review_status FROM requirements WHERE id = ?').get(reqId) as { review_status: string }).review_status;
  const before = status();
  assert.notEqual(before, 'in_progress');

  for (const [tool, args] of [
    ['update_dev_status', { kind: 'requirement', id: reqId, status: 'in_progress' }],
    ['update_dev_progress', { entityType: 'requirement', entityId: reqId, status: 'in_progress', note: 'started' }],
  ] as const) {
    const refused = await call(tool, args);
    assert.equal(refused.isError, true, tool);
    assert.match(refused.content[0]!.text, /ownerConfirmation/, tool);
    assert.equal(status(), before, tool);
    const blank = await call(tool, { ...args, ownerConfirmation: '   ' });
    assert.equal(blank.isError, true, tool);
    assert.equal(status(), before, tool);
  }

  const ok = await call('update_dev_status', { kind: 'requirement', id: reqId, status: 'in_progress', ownerConfirmation: '张工：可以开工' });
  assert.equal(ok.isError, undefined, ok.content[0]!.text);
  assert.equal(status(), 'in_progress');
  const audit = app.db.prepare("SELECT payload_json FROM audit_logs WHERE action = 'dev_gateway.status_updated' AND entity_id = ?").get(reqId) as
    { payload_json: string };
  assert.equal(JSON.parse(audit.payload_json).ownerConfirmation, '张工：可以开工');

  // Reporting progress without a status change needs no confirmation.
  const report = await call('update_dev_progress', { entityType: 'requirement', entityId: reqId, status: 'in_progress', note: 'half done' });
  assert.equal(report.isError, undefined, report.content[0]!.text);

  // Re-reporting the same review status writes nothing: a lifecycle set in the workbench (archived)
  // is not rewritten, even with a confirmation, and no status-change notice or audit is produced.
  app.db.prepare("UPDATE requirements SET status = 'archived' WHERE id = ?").run(reqId);
  const audits = () => (app.db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'dev_gateway.status_updated'").get() as { n: number }).n;
  const auditsBefore = audits();
  const repeat = await call('update_dev_status', { kind: 'requirement', id: reqId, status: 'in_progress', ownerConfirmation: '张工：可以开工' });
  assert.equal(repeat.isError, undefined, repeat.content[0]!.text);
  assert.equal((app.db.prepare('SELECT status FROM requirements WHERE id = ?').get(reqId) as { status: string }).status, 'archived');
  assert.equal(audits(), auditsBefore);
  // A case-only difference is a different key, so it needs the owner's confirmation like any change.
  const caseOnly = await call('update_dev_status', { kind: 'requirement', id: reqId, status: 'IN_PROGRESS' });
  assert.equal(caseOnly.isError, true, caseOnly.content[0]!.text);
  assert.equal(status(), 'in_progress');
});
