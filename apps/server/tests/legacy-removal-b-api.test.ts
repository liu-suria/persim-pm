import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

async function fixture(t: TestContext) {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());
  app.db.exec(`INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES ('p','p','P','t','t');
    INSERT INTO requirements(id,project_id,code,title,created_at,updated_at) VALUES ('r','p','R','R','t','t'), ('r2','p','R2','R2','t','t');
    INSERT INTO pages(id,project_id,requirement_id,code,base_code,legacy_code,title,created_at,updated_at)
      VALUES ('pg','p','r','P-1-v1','P-1','obsolete','Page','t','t')`);
  const tool = (name: string, args: Record<string, unknown>) => {
    const result = executeProductTool(app.db, name, args, { actor: 'owner', source: 'session', workbenchRole: 'admin' }, '');
    return { error: Boolean(result.isError), body: JSON.parse(result.content[0].text) };
  };
  return { app, tool };
}

test('context references, flow targets and search use current page codes and base codes', async t => {
  const { app, tool } = await fixture(t);
  const link = (pageCode: string) => tool('link_requirement_context_pages', { requirementId: 'r2', pages: [{ pageCode }] });
  assert.match(link('obsolete').body.error, /不存在/);
  assert.equal(link('p-1').error, false);
  assert.equal(link('p-1-v1').error, false);
  const rules = (targetPageCode: string) => tool('upsert_page_flow_rules', {
    pageId: 'pg', rules: [{ triggerLabel: 'Tap', actionType: 'forward', targetPageCode }]
  });
  assert.throws(() => rules('obsolete'), /不存在/);
  const search = await app.inject({ url: '/api/search?projectId=p&q=obsolete' });
  assert.deepEqual(search.json().pages, []);
  const page = await app.inject({ url: '/api/requirements/r/pages' });
  assert.equal(Object.hasOwn(page.json().pages[0], 'legacyCode'), false);
  assert.equal(app.db.prepare("SELECT legacy_code FROM pages WHERE id='pg'").get()?.legacy_code, 'obsolete');
});

test('MCP rejects retired names, including aliases supplied beside a valid parameter, before changing rules', async t => {
  const { app, tool } = await fixture(t);
  const rule = { triggerLabel: 'Tap', actionType: 'toast_stay', toastText: 'Saved' };
  for (const key of ['externalEntryType','conditionExpr','targetEntryCode','feedbackText','paramsNote']) {
    const result = tool('upsert_page_flow_rules', { pageId: 'pg', rules: [rule, { ...rule, [key]: 'ignored?' }] });
    assert.equal(result.error, true);
    assert.ok(result.body.error.includes('rules[1].' + key));
  }
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM page_flow_rules').get()?.n, 0);
  assert.equal(tool('upsert_page_flow_rules', { pageId: 'pg', rules: [rule] }).error, false);
  for (const [name, args, field] of [
    ['save_page_draft', { pageId: 'pg', html: 'old', content: 'new' }, 'html'],
    ['save_prd_draft', { requirementId: 'r', markdown: 'old', content: 'new' }, 'markdown'],
    ['get_ui_library', { projectId: 'p', endpoint: 'mobile', endpointId: 'other' }, 'endpointId'],
    ['link_requirement_context_pages', { requirementId: 'r2', pages: [{ pageCode: 'P-1', code: 'obsolete' }] }, 'code'],
    ['link_requirement_context_pages', { requirementId: 'r2', pages: [{ pageCode: 'P-1', role: 'reference' }] }, 'role'],
    ['get_prototype_template', {}, 'get_prototype_template'],
  ] as const) {
    const result = tool(name, args);
    assert.equal(result.error, true);
    assert.ok(result.body.error.includes(field), result.body.error);
  }
});

test('the development MCP rejects a retired parameter even beside the published requirement filter', async t => {
  const { app } = await fixture(t);
  const created = await app.inject({ method: 'POST', url: '/api/projects/p/dev-tokens', payload: { track: 'fullstack', label: 'Test' } });
  assert.equal(created.statusCode, 201, created.body);
  const response = await app.inject({
    method: 'POST', url: '/dev-mcp', headers: { authorization: 'Bearer ' + created.json().token },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'get_dev_handoff', arguments: { requirementId: 'r', requirement: 'other' } } }
  });
  const { result } = response.json();
  assert.equal(result.isError, true);
  assert.match(JSON.parse(result.content[0].text).error, /未知参数：requirement /);
});

test('portable full export requires a head even with a legacy draft, templates omit pages and v1 imports fail before creation', async t => {
  const { app } = await fixture(t);
  app.db.exec(`INSERT INTO working_drafts(id,project_id,entity_type,entity_id,slot,content,content_hash,updated_at)
    VALUES ('old','p','page_html','pg','current','<main>old</main>','old','t')`);
  const full = await app.inject({ url: '/api/projects/p/export/portable' });
  assert.equal(full.statusCode, 409);
  assert.equal(full.json().code, 'PORTABLE_PAGE_HEAD_REQUIRED');
  assert.match(full.json().error, /P-1-v1.*v2 head/);
  const template = await app.inject({ url: '/api/projects/p/export/portable?mode=template' });
  assert.equal(template.statusCode, 200);
  assert.deepEqual(template.json().pages, []);
  const res = await app.inject({ method: 'POST', url: '/api/projects/import-portable',
    payload: { bundle: { ...template.json(), format: 'persim-project-bundle/v1' } } });
  assert.equal(res.statusCode, 400);
  assert.match(res.json().error, /仅支持 persim-project-bundle\/v2/);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM projects').get()?.n, 1);
});

test('retired document routes cannot write the archive or return it through project specs', async t => {
  const { app } = await fixture(t);
  app.db.exec("INSERT INTO project_api_docs VALUES('doc','p','a','A','{}','t')");
  const specs = '/api/projects/p/specs';
  assert.deepEqual((await app.inject({ url: specs + '?kind=api_doc' })).json().specs, []);
  assert.equal((await app.inject({ method: 'POST', url: specs, payload: { kind: 'api_doc', label: 'A' } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'PATCH', url: specs + '/doc', payload: { label: 'B' } })).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: specs + '/doc' })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/api/projects/p/api-contracts/import-legacy-docs' })).statusCode, 404);
  assert.equal(app.db.prepare("SELECT label FROM project_api_docs WHERE id='doc'").get()?.label, 'A');
});
