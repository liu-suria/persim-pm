import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { renderPrototypeHtml } from '../src/modules/review/prototype-runtime.js';

test('legacy prototype render cache: changing an inlined shared CSS or JS file yields a fresh render', () => {
  const assets = mkdtempSync(join(tmpdir(), 'persim-render-cache-'));
  try {
    const slug = 'render-cache-demo';
    const shared = join(assets, slug, 'shared');
    mkdirSync(shared, { recursive: true });
    const css = join(shared, 'theme.css');
    const js = join(shared, 'helpers.js');
    writeFileSync(css, 'body{color:red}');
    writeFileSync(js, 'window.helperVersion=1;');
    const bootstrap = {
      assetRoot: 'http://localhost/prototype-assets/grant-a/',
      sharedAssetRoot: 'http://localhost/prototype-assets/shared-a/',
      projectSlug: slug
    };
    const html = `<!doctype html><html><head><link rel="stylesheet" href="/project-assets/${slug}/shared/theme.css"><script src="/project-assets/${slug}/shared/helpers.js"></script></head><body>hi</body></html>`;

    const first = renderPrototypeHtml(html, bootstrap, assets);
    assert.match(first.isolated, /color:red/);
    assert.match(first.isolated, /helperVersion=1/);
    assert.equal(renderPrototypeHtml(html, bootstrap, assets).etag, first.etag, 'unchanged inputs reuse the render');

    writeFileSync(css, 'body{color:blue}');
    utimesSync(css, new Date(), new Date(Date.now() + 5_000));
    const afterCss = renderPrototypeHtml(html, bootstrap, assets);
    assert.match(afterCss.isolated, /color:blue/);
    assert.doesNotMatch(afterCss.isolated, /color:red/);
    assert.notEqual(afterCss.etag, first.etag);

    writeFileSync(js, 'window.helperVersion=2;');
    utimesSync(js, new Date(), new Date(Date.now() + 10_000));
    const afterJs = renderPrototypeHtml(html, bootstrap, assets);
    assert.match(afterJs.isolated, /helperVersion=2/);
    assert.notEqual(afterJs.etag, afterCss.etag);
  } finally {
    rmSync(assets, { recursive: true, force: true });
  }
});

test('legacy prototype render cache: a shared stylesheet that appears after a render is picked up', () => {
  const assets = mkdtempSync(join(tmpdir(), 'persim-render-cache-'));
  try {
    const slug = 'render-cache-late';
    mkdirSync(join(assets, slug, 'shared'), { recursive: true });
    const bootstrap = {
      assetRoot: 'http://localhost/prototype-assets/grant-b/',
      sharedAssetRoot: 'http://localhost/prototype-assets/shared-b/',
      projectSlug: slug
    };
    const html = `<!doctype html><html><head><link rel="stylesheet" href="/project-assets/${slug}/shared/late.css"></head><body></body></html>`;
    const before = renderPrototypeHtml(html, bootstrap, assets);
    assert.doesNotMatch(before.isolated, /data-inlined-src/);
    writeFileSync(join(assets, slug, 'shared', 'late.css'), 'p{margin:0}');
    const after = renderPrototypeHtml(html, bootstrap, assets);
    assert.match(after.isolated, /p\{margin:0\}/);
    assert.notEqual(after.etag, before.etag);
  } finally {
    rmSync(assets, { recursive: true, force: true });
  }
});
