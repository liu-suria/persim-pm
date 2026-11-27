import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

/** v2.7.13: @fastify/static 8 → 10 (GHSA-pr96 / x428 / 8pvw / 83w8). Pin the serving boundaries. */
describe('v2.7.13 static file serving', () => {
  it('serves the SPA and assets but never escapes the root or leaks dotfiles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'suria-static-'));
    const root = join(dir, 'web');
    mkdirSync(join(root, 'assets'), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>spa</title>');
    writeFileSync(join(root, 'assets', 'app-AbCdEf12.js'), 'console.log(1)');
    writeFileSync(join(root, '.env'), 'SECRET=1');
    writeFileSync(join(dir, 'outside.txt'), 'outside-root');
    const app = await createApp({ dbPath: ':memory:', staticDir: root, requireAuth: false });
    try {
      const index = await app.inject({ method: 'GET', url: '/', headers: { accept: 'text/html' } });
      assert.equal(index.statusCode, 200);
      assert.match(index.body, /spa/);
      assert.equal(index.headers['cache-control'], 'no-store');

      const asset = await app.inject({ method: 'GET', url: '/assets/app-AbCdEf12.js' });
      assert.equal(asset.statusCode, 200);
      assert.match(String(asset.headers['cache-control']), /immutable/);

      const deep = await app.inject({ method: 'GET', url: '/projects/x/overview', headers: { accept: 'text/html' } });
      assert.equal(deep.statusCode, 200, 'SPA fallback');

      for (const url of [
        '/.env',
        '/%2eenv',
        '/../outside.txt',
        '/..%2foutside.txt',
        '/%2e%2e/outside.txt',
        '/%2e%2e%2foutside.txt',
        '/assets/..%2f..%2foutside.txt',
        '/assets%2f..%2f..%2foutside.txt',
        '//outside.txt'
      ]) {
        const res = await app.inject({ method: 'GET', url, headers: { accept: '*/*' } });
        assert.ok(!res.body.includes('outside-root'), `${url} must not escape the static root`);
        assert.ok(!res.body.includes('SECRET=1'), `${url} must not serve dotfiles`);
      }
      const api = await app.inject({ method: 'GET', url: '/api/does-not-exist' });
      assert.equal(api.statusCode, 404);
      assert.equal(api.headers['content-type']?.toString().includes('json'), true);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
