import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

// One stored row whose JSON is `null` (or an array) used to fail the whole review payload with a 500:
// its reader read properties of the parsed value without checking it was an object.
it('review data loads when stored API docs, release logs, status audits or special specs hold non-object JSON', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  const created = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Null JSON' } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().id as string;
  const ts = '2026-12-04T00:00:00.000Z';
  const insert = (sql: string, ...params: Array<string | number | null>) => app.db.prepare(sql).run(...params);
  for (const [n, value] of [[1, 'null'], [2, '[1]'], [3, '"text"']] as const) {
    insert('INSERT INTO project_api_docs(id,project_id,doc_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)', 'doc' + n, id, 'k' + n, 'Doc ' + n, value, ts);
    insert('INSERT INTO project_release_logs(id,project_id,log_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)', 'log' + n, id, 'l' + n, 'Log ' + n, value, ts);
    insert("INSERT INTO project_standard_overrides(id,project_id,kind,key,label,value_json,updated_at) VALUES(?,?,'special_spec',?,?,?,?)", 'spec' + n, id, 's' + n, 'Spec ' + n, value, ts);
    insert("INSERT INTO audit_logs(id,project_id,actor,action,entity_type,entity_id,payload_json,created_at) VALUES(?,?,'pm','review.status_changed','requirement','r1',?,?)", 'audit' + n, id, value, ts);
  }
  insert('INSERT INTO project_api_docs(id,project_id,doc_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)', 'doc-ok', id, 'ok', 'OK doc', JSON.stringify({ url: 'https://docs.example.test' }), ts);
  insert("INSERT INTO project_standard_overrides(id,project_id,kind,key,label,value_json,updated_at) VALUES(?,?,'special_spec',?,?,?,?)", 'spec-text', id, 'plain', 'Plain', 'plain markdown rule', ts);

  const res = await app.inject({ url: `/api/projects/${id}/review-data` });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.ok(Array.isArray(body.apiDocs));
  // A value that is not JSON at all is still the spec's markdown, as before.
  assert.ok(JSON.stringify(body).includes('plain markdown rule'));
});
