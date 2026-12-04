import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

// One stored row whose JSON is `null` used to fail the whole review payload with a 500: its reader read
// properties of the parsed value without checking it was an object. Other non-object JSON is skipped too.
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
  insert("INSERT INTO project_standard_overrides(id,project_id,kind,key,label,value_json,updated_at) VALUES(?,?,'special_spec',?,?,?,?)", 'spec-ok', id, 'ok', 'OK', JSON.stringify({ markdown: 'object rule', category: 'delivery' }), ts);
  insert('INSERT INTO project_release_logs(id,project_id,log_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)', 'log-ok', id, 'release-ok', 'Fallback', JSON.stringify({ title: 'Release 1', content: 'notes' }), ts);

  const res = await app.inject({ url: `/api/projects/${id}/review-data` });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.ok(Array.isArray(body.apiDocs));
  // Good rows next to the bad ones are unchanged; a value that is not JSON is still the spec's markdown.
  const specs = (body.specialSpecs as Array<{ id: string; markdown: string; category: string }>)
    .filter(spec => spec.id.startsWith('spec')).map(spec => [spec.id, spec.markdown, spec.category]).sort();
  assert.deepEqual(specs, [['spec-ok', 'object rule', 'delivery'], ['spec-text', 'plain markdown rule', 'plain']]);
  // A release log without a usable object falls back to its label, as arrays and strings always did.
  const logs = (body.updateRecords as Array<{ id: string; title: string }>).map(log => [log.id, log.title]).sort();
  assert.deepEqual(logs, [['l1', 'Log 1'], ['l2', 'Log 2'], ['l3', 'Log 3'], ['release-ok', 'Release 1']]);
});
