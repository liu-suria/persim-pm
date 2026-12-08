import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';

// Audit 2026-12-08: the offline migration tool sits outside the server's typecheck, so a schema export it
// depends on can vanish unnoticed. Loading it here keeps it in the test gate.
it('the prototype migration tool loads and applies the atomic schema idempotently', async t => {
  const { ensureAtomicSchema } = await import('../../../tools/prototype-migration/db-writer.js');
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  ensureAtomicSchema(app.db);
  ensureAtomicSchema(app.db);
  const triggers = app.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_content_blobs_immutable'").get() as { n: number };
  assert.equal(triggers.n, 1);
});
