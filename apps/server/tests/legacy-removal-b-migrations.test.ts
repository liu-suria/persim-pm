import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { loadSingleEndpointStyleKit } from '../src/modules/templates/endpoint-style-kits.js';
import { resolveEndpointTokens } from '../src/modules/templates/design-system.js';

function database(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initSchema(db);
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES ('p','p','P','t','t'),('q','q','Q','t','t')");
  return db;
}

function replay(db: DatabaseSync, suffix: string) {
  db.prepare('DELETE FROM schema_migrations WHERE version=?').run('2026_12_legacy_b_' + suffix);
  runSchemaMigrations(db);
}

test('stored flat tokens become v2 with the same manual choices, derived values and adjustments', t => {
  const db = database(t);
  const theme = db.prepare(`INSERT INTO project_standard_overrides
    (id,project_id,kind,key,label,value_json,updated_at) VALUES (?,'p','endpoint_theme',?,'Theme',?,'original timestamp')`);
  const tokens = { primary: '#2563eb', primaryHover: '#1d4ed8', primarySoft: '#eff6ff', navBg: '#ffffff', textSecondary: '#64748b' };
  const manualKeys = ['primaryHover','primarySoft','textSecondary','navBg'];
  const fixtures = [
    { id: 'manual', values: tokens, expected: resolveEndpointTokens({ ...tokens, headerBg: tokens.navBg }, 'desktop', null, manualKeys) },
    { id: 'derived', values: { primary: '#000000', primaryHover: '#000000', primarySoft: '#e6e6e6' }, expected: resolveEndpointTokens({ primary: '#000000' }, 'desktop') },
  ];
  for (const { id, values } of fixtures) {
    db.prepare("INSERT INTO endpoints(id,project_id,code,name,kind,created_at) VALUES (?,'p',?,'E','desktop','t')").run(id, id);
    theme.run(id, id, JSON.stringify({ tokens: values, componentNotes: 'keep', customCss: '.x{}', manualKeys: ['stale'] }));
  }
  const v2 = '{ "tokenVersion": 2, "tokens": {}, "manualKeys": [] }';
  theme.run('current','current',v2);
  theme.run('invalid','invalid','broken');
  const rows = () => db.prepare('SELECT id,value_json,updated_at FROM project_standard_overrides ORDER BY id').all();
  replay(db, 'endpoint_tokens_v2');
  for (const { id, expected } of fixtures) {
    const { styleKit } = loadSingleEndpointStyleKit(db, 'p', id)!;
    assert.deepEqual(styleKit.tokens, expected.tokens);
    assert.deepEqual(styleKit.manualKeys, expected.manualKeys);
    assert.deepEqual(styleKit.adjustments, expected.adjustments);
    assert.equal(styleKit.componentNotes, 'keep');
    assert.equal(styleKit.customCss, '.x{}');
    assert.equal(styleKit.updatedAt, 'original timestamp');
  }
  assert.equal(rows().find(row => row.id === 'current')!.value_json, v2);
  assert.deepEqual(JSON.parse(String(rows().find(row => row.id === 'invalid')!.value_json)),
    { originalValue: 'broken', tokens: {}, manualKeys: [], tokenVersion: 2 });
  const migrated = rows();
  replay(db, 'endpoint_tokens_v2');
  assert.deepEqual(rows(), migrated);
});

test('documents migrate per project and URL, preserving existing contracts, empty notes and source rows across retries', t => {
  const db = database(t);
  const doc = db.prepare('INSERT INTO project_api_docs VALUES (?,?,?,?,?,?)');
  for (const [id, project, key, title, value] of [
    ['1','p','first','Label', { type: ' API ', url: ' https://example.test/one ' }],
    ['2','p','second',' API ', { url: 'https://example.test/two', description: ' second ' }],
    ['3','q','first','API', { url: 'https://example.test/one' }],
    ['4','p','','', { url: 'https://example.test/blank', note: ' ', description: 'ignored' }],
    ['5','p','raw','', null],
    ['6','p','third','API', { url: 'https://example.test/two', note: 'distinct note' }],
    ['7','q','yaml','YAML', { url: 'https://example.test/yaml', note: 'YAML note' }],
  ] as const) doc.run(id, project, key, title, JSON.stringify(value), 'timestamp');
  const before = db.prepare('SELECT * FROM project_api_docs ORDER BY id').all();
  const specText = JSON.stringify({ externalDocs: { url: 'https://example.test/one' }, paths: { '/custom': {} } });
  db.prepare("INSERT INTO api_contracts(id,project_id,title,spec_text,created_at,updated_at) VALUES ('existing','p','api',?,'t','t')").run(specText);
  db.prepare("INSERT INTO api_contracts(id,project_id,title,format,spec_text,created_at,updated_at) VALUES ('yaml','q','YAML','yaml',?,'t','t')")
    .run("openapi: 3.0.3\nexternalDocs:\n  description: 'YAML note'\n  url: https://example.test/yaml\npaths: {}");
  const contracts = () => db.prepare('SELECT * FROM api_contracts ORDER BY id').all();
  replay(db, 'api_contracts');
  const result = contracts();
  assert.equal(result.length, 7);
  assert.equal(result.find(c => c.id === 'existing')!.spec_text, specText);
  const imported = result.filter(c => c.id !== 'existing' && c.id !== 'yaml').map(c => ({ ...c, spec: JSON.parse(String(c.spec_text)) }));
  const second = imported.find(c => c.spec['x-legacy-doc-key'] === 'second')!;
  assert.equal(imported.find(c => c.spec['x-legacy-doc-key'] === 'third')!.spec.info.description, 'distinct note');
  assert.equal(second.title, 'API');
  assert.deepEqual(second.spec.externalDocs, { url: 'https://example.test/two', description: 'second' });
  assert.equal(second.spec.info.description, 'second');
  assert.equal(second.status, 'published');
  assert.deepEqual(JSON.parse(String(second.paths_summary_json)).operations, []);
  assert.equal(imported.find(c => c.spec['x-legacy-doc-key'] === '')!.spec.externalDocs.description, '');
  assert.equal(imported.find(c => c.spec['x-legacy-doc-key'] === 'raw')!.title, 'raw');
  replay(db, 'api_contracts');
  assert.deepEqual(contracts(), result);
  assert.deepEqual(db.prepare('SELECT * FROM project_api_docs ORDER BY id').all(), before);
});

test('atomic migration covers archived and deleted projects and the default on previously shipped schemas', t => {
  const db = database(t);
  db.exec(`ALTER TABLE projects DROP COLUMN prototype_mode;
    ALTER TABLE projects ADD COLUMN prototype_mode TEXT NOT NULL DEFAULT 'legacy';
    UPDATE projects SET status='archived', prototype_mode='shadow' WHERE id='p';
    UPDATE projects SET deleted_at='t' WHERE id='q'`);
  replay(db, 'atomic_projects');
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES ('new','new','N','t','t')");
  replay(db, 'atomic_projects');
  assert.deepEqual(db.prepare('SELECT prototype_mode FROM projects').all().map(row => row.prototype_mode), ['atomic','atomic','atomic']);
  assert.equal(db.prepare("SELECT deleted_at FROM projects WHERE id='q'").get()?.deleted_at, 't');
});

test('updating derived domain keys permits transfers and rolls back ambiguous live domains', t => {
  const db = database(t);
  db.exec(`UPDATE projects SET public_domain='a.test', normalized_hostname='b.test' WHERE id='p';
    UPDATE projects SET public_domain='b.test', normalized_hostname='a.test' WHERE id='q'`);
  replay(db, 'operational_columns');
  const keys = () => db.prepare('SELECT normalized_hostname FROM projects ORDER BY id').all().map(row => row.normalized_hostname);
  assert.deepEqual(keys(), ['a.test', 'b.test']);
  db.exec("UPDATE projects SET public_domain='https://a.test' WHERE id='q'");
  assert.throws(() => replay(db, 'operational_columns'), /UNIQUE/);
  assert.deepEqual(keys(), ['a.test', 'b.test']);
  assert.equal(db.prepare("SELECT 1 FROM schema_migrations WHERE version='2026_12_legacy_b_operational_columns'").get(), undefined);
});
