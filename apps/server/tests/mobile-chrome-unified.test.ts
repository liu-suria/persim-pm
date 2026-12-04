import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRenderedPageHtml } from '../src/modules/review/helpers.js';

describe('unified iPhone Dynamic Island mobile chrome', () => {
  const mPageHtml = '<!doctype html><html><head><title>M-020</title></head><body class="m-page"><header class="m-navbar">快速注册</header><main class="m-scroll">content</main></body></html>';

  it('injects Dynamic Island status bar & home bar for mobile UI-library pages without forcing WeChat capsule', () => {
    const out = buildRenderedPageHtml(mPageHtml, '快速注册', 'index.html', undefined, 'mobile');
    assert.match(out, /\.suria-ios-statusbar\{/);
    assert.match(out, /\.suria-ios-island\{/);
    assert.match(out, /\.suria-ios-home-bar\{/);
    assert.match(out, /\.preview-stage\{/);
    assert.match(out, /\.device-status,\.device>\.sb,\.screen>\.sb/);
    assert.match(out, /var isMini=false/);
    assert.match(out, /body>\.m-page,body>\.ui-page/);
  });

  it('enables WeChat capsule only for miniprogram endpoints', () => {
    const out = buildRenderedPageHtml(mPageHtml, '我的优惠券', 'index.html', undefined, 'miniprogram');
    assert.match(out, /var isMini=true/);
    assert.match(out, /\.suria-ios-statusbar\{/);
  });

  it('injects Dynamic Island status bar for h5 endpoints without WeChat capsule', () => {
    const out = buildRenderedPageHtml(mPageHtml, 'H5落点页', 'index.html', undefined, 'h5');
    assert.match(out, /\.suria-ios-statusbar\{/);
    assert.match(out, /var isMini=false/);
  });

  it('does not inject mobile chrome for desktop web pages', () => {
    const out = buildRenderedPageHtml('<!doctype html><html><head></head><body><main>PC</main></body></html>', 'OP列表', 'index.html', undefined, false);
    assert.doesNotMatch(out, /\.suria-ios-statusbar\{/);
    assert.doesNotMatch(out, /enhanceMobileChrome/);
  });
});
