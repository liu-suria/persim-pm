import { saveAtomicPage } from './fixtures/atomic-page.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('项目复制携带源项目自定义的风险标签与页面改动角色，未改动的字典沿用默认', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const at = new Date().toISOString();
  app.db.prepare("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','dict-src','Dict',?,?)").run(at, at);
  app.db.prepare("INSERT INTO endpoints(id,project_id,code,name,kind,created_at) VALUES('ep','p','WEB','Web','web_admin',?)").run(at);

  const base = (await app.inject({ method: 'GET', url: '/api/projects/p/dictionaries' })).json().dictionaries;
  const riskFlags = [...base.riskFlags, { key: 'data_export', label: '数据导出', deepChecks: ['导出范围是否脱敏'], enabled: true }];
  const pageChangeRoles = [...base.pageChangeRoles, { key: 'retired', label: '下线页面', enabled: true }];
  // The settings page saves every dictionary at once, unchanged ones included.
  const saved = await app.inject({ method: 'PUT', url: '/api/projects/p/dictionaries', payload: { ...base, riskFlags, pageChangeRoles } });
  assert.equal(saved.statusCode, 200, saved.body);

  app.db.prepare(
    "INSERT INTO requirements(id,project_id,code,title,risk_flags_json,created_at,updated_at) VALUES('r','p','R-1','导出',?,?,?)"
  ).run(JSON.stringify(['data_export', 'financial']), at, at);
  app.db.prepare(
    "INSERT INTO pages(id,project_id,requirement_id,endpoint_id,code,title,canonical_key,change_role,created_at,updated_at) VALUES('pg','p','r','ep','P-1','导出页','ep::r','retired',?,?)"
  ).run(at, at);

  saveAtomicPage(app.db, 'pg', '<main>导出页</main>');
  // Key order inside an item is not a change.
  const reordered = base.fieldTypes.map((it: Record<string, unknown>) => Object.fromEntries(Object.entries(it).reverse()));
  assert.equal((await app.inject({ method: 'PUT', url: '/api/projects/p/dictionaries', payload: { fieldTypes: reordered } })).statusCode, 200);

  // Disable a flag the requirement already carries: the copy keeps it, like the source does.
  const disabled = riskFlags.map((f: { key: string }) => (f.key === 'financial' ? { ...f, enabled: false } : f));
  assert.equal((await app.inject({ method: 'PUT', url: '/api/projects/p/dictionaries', payload: { riskFlags: disabled } })).statusCode, 200);

  const exported = await app.inject({ method: 'GET', url: '/api/projects/p/export/portable' });
  assert.equal(exported.statusCode, 200, exported.body);
  const bundle = exported.json();
  assert.deepEqual(Object.keys(bundle.dictionaries).sort(), ['pageChangeRoles', 'riskFlags']);

  const copy = await app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(copy.statusCode, 201, copy.body);
  const newId = copy.json().projectId;

  const dicts = (await app.inject({ method: 'GET', url: `/api/projects/${newId}/dictionaries` })).json().dictionaries;
  assert.ok(dicts.riskFlags.some((f: { key: string }) => f.key === 'data_export'));
  assert.equal(dicts.riskFlags.find((f: { key: string }) => f.key === 'financial').enabled, false);
  assert.ok(dicts.pageChangeRoles.some((r: { key: string }) => r.key === 'retired'));
  assert.deepEqual(dicts.priorities, base.priorities);

  const req = app.db.prepare('SELECT risk_flags_json FROM requirements WHERE project_id = ?').get(newId) as { risk_flags_json: string };
  assert.deepEqual(JSON.parse(req.risk_flags_json).sort(), ['data_export', 'financial']);
  const page = app.db.prepare('SELECT change_role FROM pages WHERE project_id = ?').get(newId) as { change_role: string };
  assert.equal(page.change_role, 'retired');

  // Older bundles without dictionaries still import, and an unknown flag is dropped like any edit.
  delete bundle.dictionaries;
  const legacy = await app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(legacy.statusCode, 201, legacy.body);
  const legacyReq = app.db.prepare('SELECT risk_flags_json FROM requirements WHERE project_id = ?').get(legacy.json().projectId) as { risk_flags_json: string };
  assert.deepEqual(JSON.parse(legacyReq.risk_flags_json), ['financial']);

  // A malformed dictionaries field is ignored rather than failing the import.
  const bad = await app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle: { ...bundle, dictionaries: ['x'] } } });
  assert.equal(bad.statusCode, 201, bad.body);
});
