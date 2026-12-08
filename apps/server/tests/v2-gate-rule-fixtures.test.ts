import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { ATOMIC_MAX_ASSET_BYTES, ATOMIC_MAX_INDEX_HTML_BYTES, type AtomicRuleId, type GateStage } from '@persim/shared';
import { runGate, type GateArtifact } from '../src/modules/prototype-v2/gate.js';

// Positive and negative fixtures for the gate rules no other test exercised through runGate:
// P2_NO_LOCAL_CSS_COPY, P2_NO_VERSIONED_CODE, P2_SIZE, P2_ASSET_CLOSURE, P2_NO_PARENT_ACCESS,
// P2_NO_LEGACY_WRAPPER, P2_CTRL_CONTRACT, P2_NO_EMPTY_MEDIA.

const page = (body: string, head = '') =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>T</title>${head}</head><body>${body}</body></html>`;

function artifact(html: string, extra: Partial<GateArtifact> = {}): GateArtifact {
  return {
    html,
    assets: {},
    endpointKind: 'desktop',
    views: [{ key: 'main', title: 'Main', mount: 'isolated', isDefault: true, reviewOnly: false }],
    navRefs: [],
    sharedRefs: [],
    publishedSharedPaths: new Set<string>(),
    ...extra,
  };
}

function issues(stage: GateStage, a: GateArtifact, ruleId: AtomicRuleId) {
  const report = runGate(stage, a);
  return [...report.errors, ...report.warnings].filter(issue => issue.ruleId === ruleId);
}

function fires(ruleId: AtomicRuleId, a: GateArtifact, stage: GateStage = 'confirm', severity?: 'error' | 'warn') {
  const found = issues(stage, a, ruleId);
  assert.ok(found.length > 0, `expected ${ruleId} at ${stage}`);
  if (severity) assert.ok(found.every(issue => issue.severity === severity), `${ruleId} should be ${severity}`);
}

function quiet(ruleId: AtomicRuleId, a: GateArtifact, stage: GateStage = 'confirm') {
  const found = issues(stage, a, ruleId);
  assert.deepEqual(found.map(issue => issue.message), [], `expected no ${ruleId} at ${stage}`);
}

const bytes = (n: number) => new Uint8Array(n);

describe('atomic gate rule fixtures', () => {
  it('P2_NO_LOCAL_CSS_COPY: local CSS files, local stylesheet links, two page styles, published copies', () => {
    fires('P2_NO_LOCAL_CSS_COPY', artifact(page('<main>x</main>'), { assets: { 'assets/site.css': bytes(10) } }), 'save', 'error');
    fires('P2_NO_LOCAL_CSS_COPY', artifact(page('<main>x</main>', '<link rel="stylesheet" href="./site.css">')));
    fires('P2_NO_LOCAL_CSS_COPY', artifact(page('<main>x</main>', '<style data-page>a{}</style><style data-page>b{}</style>')));
    const shared = 'body{margin:0}';
    fires('P2_NO_LOCAL_CSS_COPY', artifact(page('<main>x</main>', `<style>${shared}</style>`), {
      publishedCssByHash: new Map([[createHash('sha256').update(shared).digest('hex'), 'theme.css']]),
    }));

    quiet('P2_NO_LOCAL_CSS_COPY', artifact(page('<main>x</main>', '<link rel="stylesheet" href="persim:shared/theme.css"><style data-page>main{color:red}</style>'), {
      publishedSharedPaths: new Set(['theme.css']),
    }));
    quiet('P2_NO_LOCAL_CSS_COPY', artifact(page('<main>x</main>', '<link rel="stylesheet" href="https://cdn.example.com/x.css">')));
  });

  it('P2_NO_VERSIONED_CODE: -vN page keys in data-nav and data-page-code', () => {
    fires('P2_NO_VERSIONED_CODE', artifact(page('<a data-nav="page:C-001-v2">next</a>')), 'save', 'error');
    fires('P2_NO_VERSIONED_CODE', artifact(page('<main data-page-code="C-001-v3">x</main>')));
    quiet('P2_NO_VERSIONED_CODE', artifact(page('<a data-nav="page:C-001">next</a><main data-page-code="C-001">x</main>')));
  });

  it('P2_SIZE: index.html, single asset and whole-package limits', () => {
    const big = page('<main>' + 'x'.repeat(ATOMIC_MAX_INDEX_HTML_BYTES) + '</main>');
    fires('P2_SIZE', artifact(big), 'save', 'error');
    fires('P2_SIZE', artifact(page('<main>x</main>'), { assets: { 'assets/huge.png': bytes(ATOMIC_MAX_ASSET_BYTES + 1) } }));
    const perAsset = ATOMIC_MAX_ASSET_BYTES;
    const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`assets/p${i}.png`, bytes(perAsset)]));
    const packageIssues = issues('confirm', artifact(page('<main>x</main>'), { assets: many }), 'P2_SIZE');
    assert.ok(packageIssues.some(issue => /Total package size/.test(issue.message)));

    quiet('P2_SIZE', artifact(page('<main>x</main>'), { assets: { 'assets/ok.png': bytes(ATOMIC_MAX_ASSET_BYTES) } }));
  });

  it('P2_ASSET_CLOSURE: missing local assets, off-whitelist files and unresolvable CSS refs; only at confirm/publish', () => {
    const missing = artifact(page('<main><img src="./assets/logo.png" alt=""></main>'));
    fires('P2_ASSET_CLOSURE', missing, 'confirm', 'error');
    fires('P2_ASSET_CLOSURE', missing, 'publish');
    quiet('P2_ASSET_CLOSURE', missing, 'save');
    fires('P2_ASSET_CLOSURE', artifact(page('<main>x</main>'), { assets: { 'scripts/app.js': bytes(4) } }));
    fires('P2_ASSET_CLOSURE', artifact(page('<main>x</main>', '<style>main{background:url(images/bg.png)}</style>')));
    fires('P2_ASSET_CLOSURE', artifact(page('<main>x</main><script>const icon = "persim:shared/icons/x.svg";</script>')));

    quiet('P2_ASSET_CLOSURE', artifact(page('<main><img src="./assets/logo.png" alt=""></main>'), { assets: { 'assets/logo.png': bytes(4) } }));
    quiet('P2_ASSET_CLOSURE', artifact(page('<main>x</main><script>const icon = "persim:shared/icons/x.svg";</script>'), {
      publishedSharedPaths: new Set(['icons/x.svg']),
    }));
  });

  it('P2_NO_PARENT_ACCESS: window.parent / top in scripts is a warning, window.persim is fine', () => {
    const report = runGate('publish', artifact(page('<main>x</main><script>window.parent.postMessage("hi", "*");</script>')));
    assert.ok(report.warnings.some(issue => issue.ruleId === 'P2_NO_PARENT_ACCESS'));
    assert.ok(!report.errors.some(issue => issue.ruleId === 'P2_NO_PARENT_ACCESS'), 'only a warning');
    fires('P2_NO_PARENT_ACCESS', artifact(page('<main>x</main><script>top.location.hash = "x";</script>')), 'save', 'warn');

    quiet('P2_NO_PARENT_ACCESS', artifact(page('<main>x</main><script>window.persim && window.persim.nav("view:main");</script>')));
  });

  it('P2_NO_LEGACY_WRAPPER: v1 review wrapper attributes, classes and CSS', () => {
    fires('P2_NO_LEGACY_WRAPPER', artifact(page('<div data-review-mobile><main>x</main></div>')), 'save', 'error');
    fires('P2_NO_LEGACY_WRAPPER', artifact(page('<div class="suria-viewport-root"><main>x</main></div>')));
    fires('P2_NO_LEGACY_WRAPPER', artifact(page('<main>x</main>', '<style>:root{--mobile-preview-width:390px}</style>')));

    quiet('P2_NO_LEGACY_WRAPPER', artifact(page('<div class="viewport"><main>x</main></div>', '<style>main{width:390px}</style>')));
  });

  it('P2_CTRL_CONTRACT: unknown data-ctrl ids warn; canonical ones pass', () => {
    fires('P2_CTRL_CONTRACT', artifact(page('<div data-ctrl="fancy-carousel">x</div>')), 'save', 'warn');
    quiet('P2_CTRL_CONTRACT', artifact(page('<div data-ctrl="navbar">Title</div><div data-ctrl="tabs">x</div>')));
  });

  it('P2_NO_EMPTY_MEDIA: empty .cover/.thumb placeholders warn unless backed by a background', () => {
    fires('P2_NO_EMPTY_MEDIA', artifact(page('<main><div class="cover"></div></main>')), 'save', 'warn');
    fires('P2_NO_EMPTY_MEDIA', artifact(page('<main><div class="thumb small"></div></main>')));

    quiet('P2_NO_EMPTY_MEDIA', artifact(page('<main><div class="cover" style="background:linear-gradient(#fff,#000)"></div></main>')));
    quiet('P2_NO_EMPTY_MEDIA', artifact(page('<main><div class="thumb"></div></main>', '<style>.thumb{background-image:url(./assets/t.png)}</style>'), {
      assets: { 'assets/t.png': bytes(4) },
    }));
    quiet('P2_NO_EMPTY_MEDIA', artifact(page('<main><div class="cover"><img src="./assets/c.png" alt=""></div></main>'), {
      assets: { 'assets/c.png': bytes(4) },
    }));
  });
});

