import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { createSharedAsset, publishSharedAsset } from '../src/modules/prototype-v2/shared-assets.js';

describe('isolated prototype runtime', () => {
  let app: FastifyInstance, root: string, project: string, req: string, id: string, admin: string;
  function cookie(res: { headers: Record<string, unknown> }) {
    const header = res.headers['set-cookie'];
    return String(Array.isArray(header) ? header[0] : header).split(';')[0];
  }
  function save(value: number) {
    saveAtomicPage(app.db, id, '<link rel="stylesheet" href="persim:shared/theme/style.css"><main>Scoped demo</main><img src="./assets/icon.svg">', {
      assets: {
        'assets/icon.svg': Buffer.from('<svg><title>' + value + '</title></svg>'),
        'assets/data.json': Buffer.from(JSON.stringify({ value })),
      },
    });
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
        title: 'Demo'
      })
    ).id;
    const css = createSharedAsset(app.db, { projectId: project, logicalPath: 'theme/style.css', kind: 'css', content: 'h1{color:green}' });
    publishSharedAsset(app.db, css.id, 'test');
    const sibling = await make('/api/requirements/' + req + '/pages', { title: 'Sibling' });
    saveAtomicPage(app.db, sibling.id, '<main>Sibling</main>', {
      assets: { 'assets/sibling.json': Buffer.from('{"sibling":true}') },
    });
    save(7);
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('requires entry authorization and grants opaque read access to only its package assets', async () => {
    const path = '/api/projects/' + project + '/review-pages/' + id + '/render';
    assert.equal((await app.inject({ url: path })).statusCode, 401);
    const bootstrap = await app.inject({ url: path + '?bootstrap=1', headers: { cookie: admin } });
    assert.equal(bootstrap.statusCode, 200);
    const asset = new URL(bootstrap.json().assetRoot).pathname;
    const rendered = await app.inject({ url: path, headers: { cookie: admin } });
    assert.equal(rendered.statusCode, 200);
    assert.match(String(rendered.headers['content-security-policy']), /^sandbox allow-scripts /);
    assert.doesNotMatch(String(rendered.headers['content-security-policy']), /allow-same-origin/);
    assert.match(rendered.body, /h1\{color:green\}/);
    const shared = '/api/projects/' + project + '/shared/latest/theme/style.css';
    assert.equal((await app.inject({ url: shared })).statusCode, 401);
    assert.match((await app.inject({ url: shared, headers: { cookie: admin } })).body, /h1\{color:green\}/);
    assert.ok(rendered.body.includes(asset + 'page/'));
    const icon = Buffer.from('<svg><title>7</title></svg>').toString('base64');
    assert.ok(rendered.body.includes('data:image/svg+xml;base64,' + icon));
    assert.equal((await app.inject({ url: asset + 'page/assets/icon.svg', headers: { origin: 'null' } })).body,
      '<svg><title>7</title></svg>');
    const json = await app.inject({ url: asset + 'page/assets/data.json', headers: { origin: 'null' } });
    assert.equal(json.json().value, 7);
    assert.equal(json.headers['access-control-allow-origin'], '*');
    assert.equal(json.headers['access-control-allow-credentials'], undefined);
    assert.equal((await app.inject({ url: asset + 'shared/pages/another-page/data.json' })).statusCode, 404);
    assert.equal((await app.inject({ url: asset + 'shared/theme/style.css' })).statusCode, 404);
    assert.equal((await app.inject({ url: asset + 'page/assets/sibling.json' })).statusCode, 404);
    assert.equal(
      (await app.inject({ url: '/api/auth/session', headers: { origin: 'null', cookie: admin } })).statusCode,
      403
    );
    assert.equal((await app.inject({ url: asset + 'page/assets/other.js' })).statusCode, 404);
  });

  it('pins an isolated asset capability to its active snapshot', async () => {
    const render = `/api/projects/${project}/review-pages/${id}/render`;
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
      ).pathname + 'page/assets/icon.svg';
    const firstId = await snap('A');
    const first = await issue();
    save(8);
    assert.equal((await app.inject({ url: first })).body, '<svg><title>7</title></svg>');
    await snap('B');
    const second = await issue();
    assert.equal((await app.inject({ url: first })).statusCode, 409);
    assert.equal((await app.inject({ url: second })).body, '<svg><title>8</title></svg>');
    await app.inject({
      method: 'POST',
      url: `/api/projects/${project}/snapshots/${firstId}/activate`,
      headers: { cookie: admin },
      payload: {}
    });
    assert.equal((await app.inject({ url: second })).statusCode, 409);
    assert.equal((await app.inject({ url: await issue() })).body, '<svg><title>7</title></svg>');
  });

  it('revokes resource access when its issuing session ends', async () => {
    const issued = await app.inject({
      url: '/api/projects/' + project + '/review-pages/' + id + '/render?bootstrap=1',
      headers: { cookie: admin }
    });
    const resource = new URL(issued.json().assetRoot).pathname + 'page/assets/data.json';
    assert.equal((await app.inject({ url: resource })).statusCode, 200);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: admin }, payload: {} });
    assert.equal((await app.inject({ url: resource })).statusCode, 403);
  });
});
