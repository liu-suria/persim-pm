import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

let app: FastifyInstance, root: string, cookie: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, payload, headers: { cookie } });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, url + ' ' + res.body.slice(0, 350));
  return res.json();
}
const draft = async (type: string, id: string, content: string) => {
  const url = '/api/drafts/' + type + '/' + id;
  await ok('PUT', url, { content, expectedRevision: (await ok('GET', url)).revision });
};
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const frozenColumns = (id: string) => app.db
  .prepare('SELECT manifest_json, diff_summary_json, list_diff_json FROM review_snapshots WHERE id = ?')
  .get(id) as Record<string, unknown>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'snapshot-activation-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-snapshot-activation' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  const project = (await ok('POST', '/api/projects', { name: 'Frozen', slug: 'frozen' })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page', initialHtml: '<main>A</main>' })).id;
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it('activating a candidate with newly unconfirmed changes leaves its frozen diff and manifest byte-identical', async () => {
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  const candidate = (await ok('POST', base + '/snapshots', {})).snapshot;
  const frozen = frozenColumns(candidate.id);

  await draft('requirement_prd', req, 'PRD-B');
  const changes = (await ok('GET', base + '/snapshots/preflight')).unconfirmed;
  assert.ok(changes.length > 0);
  const activated = await ok('POST', base + '/snapshots/' + candidate.id + '/activate', { acknowledgeUnconfirmed: true });

  assert.deepEqual(frozenColumns(candidate.id), frozen, 'activation must not rewrite frozen snapshot data');
  assert.equal(activated.snapshot.status, 'active');
  assert.deepEqual(activated.snapshot.excludedUnconfirmed, changes);
  assert.deepEqual((await ok('GET', base + '/snapshots')).snapshots[0].excludedUnconfirmed, changes);
});

it('the database refuses edits to a snapshot diff once frozen', async () => {
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  const { id } = (await ok('POST', base + '/snapshots', {})).snapshot;
  assert.throws(() => app.db.prepare("UPDATE review_snapshots SET diff_summary_json = '{}' WHERE id = ?").run(id), /frozen/);
  assert.throws(() => app.db.prepare("UPDATE review_snapshots SET list_diff_json = '{\"x\":1}' WHERE id = ?").run(id), /frozen/);
  // A frozen list diff cannot be cleared to NULL either (that would reopen the one-time backfill).
  assert.throws(() => app.db.prepare('UPDATE review_snapshots SET list_diff_json = NULL WHERE id = ?').run(id), /frozen/);
  // Status changes and the one-time summary backfill (NULL -> value) stay allowed.
  app.db.prepare("UPDATE review_snapshots SET status = 'archived' WHERE id = ?").run(id);
});
