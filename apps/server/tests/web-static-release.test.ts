import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

test('A36 protects login and pairing HTML while serving versioned chunks and SPA navigation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'suria-web-static-'));
  const dist = join(dir, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<html>release A</html>');
  writeFileSync(join(dist, 'assets', 'entry-aaaa1111.js'), 'export default "A"');
  const app = await createApp({ dbPath: join(dir, 'test.db'), staticDir: dist, seedDemo: false });
  try {
    const html = await app.inject({ method: 'GET', url: '/?view=pages' });
    assert.equal(html.statusCode, 200);
    assert.equal(html.headers['cache-control'], 'no-store');
    for (const path of ['/login', '/device']) {
      const entry = await app.inject({ url: path });
      assert.equal(entry.statusCode, 200);
      assert.equal(entry.headers['x-frame-options'], 'SAMEORIGIN');
      assert.match(String(entry.headers['content-security-policy']), /frame-ancestors 'self'/);
    }
    const missing = await app.inject({ method: 'GET', url: '/assets/entry-bbbb2222.js' });
    assert.equal(missing.statusCode, 404);
    assert.doesNotMatch(missing.headers['content-type'] ?? '', /text\/html/);
    assert.equal(missing.headers['cache-control'], 'no-store');
    writeFileSync(join(dist, 'assets', 'entry-bbbb2222.js'), 'export default "B"');
    const chunk = await app.inject({ method: 'GET', url: '/assets/entry-bbbb2222.js' });
    assert.equal(chunk.statusCode, 200);
    assert.equal(chunk.body, 'export default "B"');
    assert.match(chunk.headers['content-type'] ?? '', /javascript/);
    assert.match(String(chunk.headers['cache-control']), /immutable/);
    writeFileSync(join(dist, 'index.html'), '<html>release B</html>');
    assert.equal(
      (await app.inject({ method: 'GET', url: '/workspace/review' })).body,
      '<html>release B</html>'
    );
    assert.equal(
      (await app.inject({ method: 'GET', url: '/assets/entry-aaaa1111.js' })).body,
      'export default "A"'
    );
    for (const path of ['/api/unknown', '/assets/unknown', '/missing.png']) {
      assert.equal((await app.inject({ method: 'GET', url: path })).statusCode, 404);
    }
    assert.equal((await app.inject({ method: 'GET', url: '/.release/private' })).statusCode, 403);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('publishes only verified complete builds, retains prior index and chunks, and rolls back a failed cutover', async () => {
  const { webRelease } = await import('../../../tools/web-release/index.mjs');
  const { readFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'suria-web-publish-'));
  const live = join(dir, 'live');
  const build = join(dir, 'build');
  function release(folder: string, key: string) {
    mkdirSync(join(folder, 'assets'), { recursive: true });
    mkdirSync(join(folder, '.vite'), { recursive: true });
    const chunk = 'assets/page-' + key + '.js';
    const filename = 'assets/entry-' + key + '.js';
    const entry = `<!doctype html><script type="module" src="/${filename}"></script>`;
    writeFileSync(join(folder, 'index.html'), entry);
    writeFileSync(join(folder, filename), `import('./page-${key}.js')`);
    writeFileSync(join(folder, chunk), `export default '${key}'`);
    writeFileSync(
      join(folder, '.vite/manifest.json'),
      JSON.stringify({
        'index.html': { isEntry: true, file: filename, dynamicImports: ['page.ts'] },
        'page.ts': { file: chunk }
      })
    );
    return entry;
  }
  const oldEntry = release(live, 'aaaa1111');
  const newEntry = release(build, 'bbbb2222');
  const app = await createApp({ dbPath: join(dir, 'test.db'), staticDir: live, seedDemo: false });
  // Deployment may run as root under 077 while the application runs as a service user.
  const previousMask = process.umask(0o077);
  let fault = '';
  const observed: string[] = [];
  app.addHook('onSend', async (request, reply, body) => {
    if (request.url === '/assets/page-bbbb2222.js') {
      observed.push(readFileSync(join(live, 'index.html'), 'utf8'));
      if (fault === 'mime') reply.header('content-type', 'text/html');
      if (fault === 'digest') return 'export default "damaged"';
    }
    if (
      fault === 'stale-index' &&
      request.url === '/' &&
      readFileSync(join(live, 'index.html'), 'utf8') === newEntry
    ) {
      reply.header('cache-control', 'public, max-age=86400, immutable');
    }
    if (
      fault === 'cutover' &&
      request.url === '/' &&
      readFileSync(join(live, 'index.html'), 'utf8') === newEntry
    ) {
      return 'broken entry';
    }
    return body;
  });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const args = { action: 'publish', liveDir: live, buildDir: build, origin };
    rmSync(join(build, 'assets/page-bbbb2222.js'));
    await assert.rejects(webRelease(args), /manifest asset missing/);
    release(build, 'bbbb2222');
    for (fault of ['mime', 'digest', 'cutover', 'stale-index']) {
      await assert.rejects(webRelease(args), /HTTP validation failed|entry is cacheable/);
      assert.equal(readFileSync(join(live, 'index.html'), 'utf8'), oldEntry);
    }
    fault = '';
    const receipt = await webRelease(args);
    assert.equal(receipt.checkedAssets, 2);
    assert.equal(statSync(join(live, 'index.html')).mode & 0o777, 0o644);
    assert.equal(statSync(join(live, 'assets/page-bbbb2222.js')).mode & 0o777, 0o644);
    assert.equal(readFileSync(join(live, 'index.html'), 'utf8'), newEntry);
    assert.ok(observed.every((entry) => entry === oldEntry));
    fault = 'cutover'; // A broken active index must not prevent rollback to a verified target.
    const rolledBack = await webRelease({
      action: 'rollback',
      liveDir: live,
      origin,
      to: receipt.previousId
    });
    assert.equal(statSync(join(live, 'index.html')).mode & 0o777, 0o644);
    assert.equal(rolledBack.previousId, receipt.releaseId);
    assert.equal(rolledBack.releaseId, receipt.previousId);
    assert.equal(readFileSync(join(live, 'index.html'), 'utf8'), oldEntry);
    for (const name of ['page-aaaa1111.js', 'page-bbbb2222.js']) {
      assert.equal((await app.inject({ url: '/assets/' + name })).statusCode, 200);
    }
    fault = '';
    writeFileSync(join(build, 'assets/entry-aaaa1111.js'), 'changed behind old URL');
    await assert.rejects(webRelease(args), /Existing asset has different content/);
    assert.equal(readFileSync(join(live, 'index.html'), 'utf8'), oldEntry);
  } finally {
    process.umask(previousMask);
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
