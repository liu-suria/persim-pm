import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { AUDIT_INDEXED_COLUMNS } from '../src/db/migrations/steps-2026-12.js';

// Audit 2026-12-08: project-scoped reads and page / flow cascades each have an index led by their column.
it('audited lookup and cascade columns lead an index on a fresh database', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const leads = (table: string, column: string) =>
    (app.db.prepare(`PRAGMA index_list("${table}")`).all() as Array<{ name: string }>)
      .some(index => (app.db.prepare(`PRAGMA index_info("${index.name}")`).all() as Array<{ seqno: number; name: string }>)
        .some(col => col.seqno === 0 && col.name === column));
  const startupTables = ['ai_usage_logs', 'requirement_qa_cases', 'requirement_acceptance_items', 'version_retrospectives']
    .map(table => [table, 'project_id'] as const);
  for (const [table, column] of [...AUDIT_INDEXED_COLUMNS, ...startupTables]) {
    assert.ok(leads(table, column), `${table}.${column}`);
  }

  // The cascade from a page through its links and flow rules is served by an index, not a table scan.
  const plan = app.db.prepare('EXPLAIN QUERY PLAN SELECT id FROM page_links WHERE target_page_id = ?').all('x') as Array<{ detail: string }>;
  assert.match(plan.map(row => row.detail).join(' '), /USING (?:COVERING )?INDEX/);
});
