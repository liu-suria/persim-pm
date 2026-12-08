import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';

describe('isolated prototype runtime', () => {
  let app: FastifyInstance, root: string, project: string, req: string, id: string, admin: string;
  function cookie(res: { headers: Record<string, unknown> }) {
    const header = res.headers['set-cookie'];
    return String(Array.isArray(header) ? header[0] : header).split(';')[0];
  }
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-opaque-'));
    app = await createApp({ dbPath: join(root, 'data.db'), requireAuth: true, logger: false });
    const user = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'test', password: 'local-fixture-only' }
    });
    admin = cookie(user);
    const make = async (url: string, payload: Record<string, unknown>) => {
      const r = await app.inject({ method: 'POST', url, headers: { cookie: admin }, payload });
      assert.ok(r.statusCode < 300, r.body);
      return r.json();
    };
    project = (await make('/api/projects', { slug: 'opaque-qa', name: 'Local QA' })).id;
    req = (await make('/api/projects/' + project + '/requirements', { title: 'Test' })).id;
    id = (
      await make('/api/requirements/' + req + '/pages', {
        title: 'Demo',
        entryFile: 'index.html'
      })
    ).id;
    // An older legacy page on disk: its runtime isolation still applies while it is read as migration input.
    app.db.prepare("UPDATE projects SET prototype_mode='legacy' WHERE id=?").run(project);
    const pageDir = join(root, 'assets', 'opaque-qa', 'pages', id);
    mkdirSync(pageDir, { recursive: true });
    writeLegacyBundle(app.db, join(root, 'assets'), { projectId: project, pageId: id }, {
      content:
        '<html><head><link href="/project-assets/opaque-qa/style.css" rel="stylesheet"></head><body><h1>Scoped demo</h1><script type="module" src="module.mjs"></script></body></html>'
    });
    writeFileSync(join(pageDir, 'module.mjs'), 'export const value=7;');
    writeFileSync(join(pageDir, 'data.json'), '{"value":7}');
    writeFileSync(join(root, 'assets', 'opaque-qa', 'style.css'), 'h1{color:green}');
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('requires entry authorization and grants opaque read access to only its page and shared assets', async () => {
    const path = '/api/projects/' + project + '/review-pages/' + id + '/render';
    assert.equal((await app.inject({ url: path })).statusCode, 401);
    const bootstrap = await app.inject({ url: path + '?bootstrap=1', headers: { cookie: admin } });
    assert.equal(bootstrap.statusCode, 200);
    const asset = new URL(bootstrap.json().assetRoot).pathname;
    const sharedAsset = new URL(bootstrap.json().sharedAssetRoot ?? bootstrap.json().assetRoot).pathname;
    const rendered = await app.inject({ url: path, headers: { cookie: admin } });
    assert.equal(rendered.statusCode, 200);
    assert.match(String(rendered.headers['content-security-policy']), /^sandbox allow-scripts /);
    assert.doesNotMatch(String(rendered.headers['content-security-policy']), /allow-same-origin/);
    assert.ok(rendered.body.includes(sharedAsset + 'shared/style.css') && rendered.body.includes(asset + 'page/'));
    assert.equal(
      (await app.inject({ url: asset + 'page/module.mjs', headers: { origin: 'null' } })).body,
      'export const value=7;'
    );
    assert.equal(
      (await app.inject({ url: sharedAsset + 'shared/style.css', headers: { origin: 'null' } })).body,
      'h1{color:green}'
    );
    const json = await app.inject({ url: asset + 'page/data.json', headers: { origin: 'null' } });
    assert.equal(json.json().value, 7);
    assert.equal(json.headers['access-control-allow-origin'], '*');
    assert.equal(json.headers['access-control-allow-credentials'], undefined);
    assert.equal((await app.inject({ url: asset + 'shared/pages/another-page/data.json' })).statusCode, 403);
    assert.equal((await app.inject({ url: sharedAsset + 'shared/pages/' + id + '/data.json' })).statusCode, 403);
    assert.equal((await app.inject({ url: sharedAsset + 'page/data.json' })).statusCode, 403);
    assert.equal(
      (await app.inject({ url: '/api/auth/session', headers: { origin: 'null', cookie: admin } })).statusCode,
      403
    );
    assert.equal((await app.inject({ url: '/project-assets/opaque-qa/style.css' })).statusCode, 401);
    assert.equal(
      (await app.inject({ url: '/project-assets/opaque-qa/style.css', headers: { cookie: admin } }))
        .statusCode,
      200
    );
  });

  it('resolves only hash-verified legacy media in a page and its shared CSS directory', async () => {
    const source = Buffer.from('demo-image');
    const digest = createHash('sha256').update(source).digest('hex');
    const directory = join(root, 'assets/opaque-qa/project-assets/content');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, digest + '.png'), source);
    const issued = await app.inject({
      url: `/api/projects/${project}/review-pages/${id}/render?bootstrap=1`,
      headers: { cookie: admin }
    });
    const origin = new URL(issued.json().assetRoot).pathname;
    for (const p of ['page/__project-assets__/content/', 'shared/assets/project/assets/']) {
      const read = await app.inject({ url: origin + p + digest + '.png' });
      assert.equal(read.statusCode, 200);
      assert.deepEqual(read.rawPayload, source);
    }
    writeFileSync(join(directory, digest + '.png'), 'incomplete');
    assert.equal((await app.inject({ url: origin + 'page/' + digest + '.png' })).statusCode, 404);
  });

  it('pins an isolated asset capability to its active snapshot', async () => {
    const pageDir = join(root, 'assets', 'opaque-qa', 'pages', id),
      render = `/api/projects/${project}/review-pages/${id}/render`;
    const snap = async (label: string) => {
      confirmReleaseFixture(app, project);
      const r = await app.inject({
        method: 'POST',
        url: `/api/projects/${project}/snapshots`,
        headers: { cookie: admin },
        payload: { versionLabel: label, activate: true }
      });
      assert.equal(r.statusCode, 201);
      return r.json().snapshot.id as string;
    };
    const issue = async () =>
      new URL(
        (await app.inject({ url: render + '?bootstrap=1', headers: { cookie: admin } })).json().assetRoot
      ).pathname + 'page/module.mjs';
    const firstId = await snap('A');
    const first = await issue();
    writeFileSync(join(pageDir, 'module.mjs'), 'export const value=8;');
    assert.equal((await app.inject({ url: first })).body, 'export const value=7;');
    await snap('B');
    const second = await issue();
    assert.equal((await app.inject({ url: first })).statusCode, 409);
    assert.equal((await app.inject({ url: second })).body, 'export const value=8;');
    await app.inject({
      method: 'POST',
      url: `/api/projects/${project}/snapshots/${firstId}/activate`,
      headers: { cookie: admin },
      payload: {}
    });
    assert.equal((await app.inject({ url: second })).statusCode, 409);
    assert.equal((await app.inject({ url: await issue() })).body, 'export const value=7;');
  });

  it('revokes resource access when its issuing session ends', async () => {
    const issued = await app.inject({
      url: '/api/projects/' + project + '/review-pages/' + id + '/render?bootstrap=1',
      headers: { cookie: admin }
    });
    const resource = new URL(issued.json().assetRoot).pathname + 'page/data.json';
    assert.equal((await app.inject({ url: resource })).statusCode, 200);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: admin }, payload: {} });
    assert.equal((await app.inject({ url: resource })).statusCode, 403);
  });
});
