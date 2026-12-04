import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { scheduleBackgroundJob } from '../src/utils/background-job.js';

it('a failing background job is logged by name and keeps running until close', async () => {
  const errors: string[] = [];
  const closers: Array<() => Promise<void>> = [];
  const app = {
    log: { error: (_: unknown, message: string) => errors.push(message) },
    addHook: (name: string, fn: () => Promise<void>) => { if (name === 'onClose') closers.push(fn); },
  } as unknown as FastifyInstance;
  let runs = 0;
  scheduleBackgroundJob(app, 'webhook delivery retry', 5, () => {
    runs += 1;
    return runs % 2 ? Promise.reject(new Error('down')) : Promise.resolve();
  });
  // Wait for runs, not wall-clock time: a loaded machine delays timers.
  for (const deadline = Date.now() + 5000; runs < 3 && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  for (const close of closers) await close();
  const after = runs;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(after >= 3, `ran ${after} times`);
  assert.equal(runs, after, 'stops after close');
  assert.ok(errors.length >= 2 && errors.every(m => m === 'webhook delivery retry failed'));
});

// Background timers go through scheduleBackgroundJob: unref'd, cleared on close, failures logged.
// Webhook retries and session purge used to swallow failures silently. The backup scheduler keeps its
// own timer because closing must wait for an off-site upload in flight.
it('background timers use scheduleBackgroundJob', () => {
  const root = join(import.meta.dirname, '../src');
  const allowed = new Set(['utils/background-job.ts', 'modules/system/routes.ts']);
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      const rel = path.slice(root.length + 1);
      if (name.endsWith('.ts') && !allowed.has(rel) && /\bsetInterval\(/.test(readFileSync(path, 'utf8'))) offenders.push(rel);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
