import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';

const at = '2026-12-02T00:00:00.000Z';

test('a legacy doc without any title is imported once, and the import takes an exact project id', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  app.db.prepare(`INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p1','legacy-slug','Legacy',?,?)`).run(at, at);
  app.db.prepare(`INSERT INTO project_api_docs(id,project_id,doc_key,label,value_json,updated_at) VALUES('d1','p1','','',?,?)`)
    .run(JSON.stringify({ url: 'https://docs.example.com', note: '  ', description: '旧说明' }), at);
  const run = () => app.inject({ method: 'POST', url: '/api/projects/p1/api-contracts/import-legacy-docs' });
  assert.equal((await run()).json().importedCount, 1);
  assert.equal((await run()).json().importedCount, 0, 'the untitled doc is not imported again');
  const spec = JSON.parse((app.db.prepare('SELECT spec_text FROM api_contracts WHERE project_id = ?').get('p1') as { spec_text: string }).spec_text);
  assert.equal(spec.externalDocs.description, '', 'a blank note still wins over the description, as before');
  const bySlug = await app.inject({ method: 'POST', url: '/api/projects/legacy-slug/api-contracts/import-legacy-docs' });
  assert.equal(bySlug.statusCode, 404);
});
