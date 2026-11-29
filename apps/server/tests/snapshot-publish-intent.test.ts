import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../src/app.js';
import { claimPublication } from '../src/modules/review/publish-requests.js';

test('a confirmed publish request survives response loss, restart and job pruning; a new request may reuse the label', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-publish-intent-'));
  const opts = { dbPath: join(dir, 'test.sqlite'), requireAuth: false, seedDemo: false };
  let app = await createApp(opts);
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { id } = (
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '发布恢复' } })
  ).json();
  const url = '/api/projects/' + id + '/snapshots?async=1';
  const post = (requestId: string, note = '') =>
    app.inject({ method: 'POST', url, payload: { requestId, versionLabel: 'R', note, activate: false } });
  const [a, b] = await Promise.all([post('first'), post('first')]);
  assert.equal(a.statusCode, 202, a.body);
  assert.equal(b.statusCode, 202, b.body);
  assert.equal(a.json().job.id, b.json().job.id);
  const completed = async (jobId: string) => {
    for (let i = 0; i < 200; i++) {
      const job = (await app.inject({ url: '/api/projects/' + id + '/jobs/' + jobId })).json().job;
      if (job.status === 'succeeded') return job;
      assert.notEqual(job.status, 'failed', job.errorText);
      await delay(50);
    }
    throw Error('publish timed out');
  };
  const first = await completed(a.json().job.id);
  assert.equal((await post('first', 'different')).statusCode, 409);
  await app.close();
  app = await createApp(opts);
  assert.deepEqual((await post('first')).json().job, first);
  app.db.prepare('DELETE FROM async_jobs WHERE id=?').run(first.id);
  assert.deepEqual((await post('first')).json().job, first);
  const lookup = await app.inject({ url: '/api/projects/' + id + '/snapshots/publish-requests/first' });
  assert.equal(lookup.statusCode, 200, lookup.body);
  assert.deepEqual(lookup.json().job, first);
  const next = await completed((await post('second')).json().job.id);
  assert.notEqual(first.result.snapshot.id, next.result.snapshot.id);
  assert.equal(app.db.prepare('SELECT count(*) n FROM review_snapshots WHERE project_id=?').get(id)?.n, 2);

  const interrupted = claimPublication(app.db, id, 'local', 'third', 'hash', 'pm', {
    versionLabel: 'R',
    activate: false,
  });
  await app.close();
  app = await createApp(opts);
  const recovered = claimPublication(app.db, id, 'local', 'third', 'hash', 'pm', {
    versionLabel: 'R',
    activate: false,
  });
  assert.equal(recovered.job.id, interrupted.job.id);
  assert.equal(recovered.job.errorCode, 'server_restarted');
  assert.throws(() =>
    claimPublication(app.db, id, 'different-owner', 'third', 'hash', 'pm', {
      versionLabel: 'R',
      activate: false,
    }),
  );
});
