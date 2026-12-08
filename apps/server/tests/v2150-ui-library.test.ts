import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { validateUiLibraryDocument } from '../src/modules/ui-library/document.js';

const password = 'Only-for-local-tests-2150';
type Body = Record<string, unknown>;

function sampleDoc(overrides: Body = {}): Body {
  return {
    format: 'suria-ui-library',
    formatVersion: 1,
    endpointKind: 'desktop',
    name: '测试库',
    tokens: { primary: '#e60012', radius: '4px', fontSizes: { md: '15px' }, spacing: { '5': '20px' } },
    baseCss: '.gm-shell { padding: var(--ui-sp-3); }',
    components: [
      {
        code: 'admin.filter-bar',
        name: '筛选栏',
        category: '筛选',
        purpose: '列表筛选',
        html: '<form class="ui-filter-bar" data-ui="admin.filter-bar"><div data-ui-slot="fields"></div></form>',
        css: '',
        slots: [{ name: 'fields', description: '条件' }],
        states: { disabled: '<form data-ui="admin.filter-bar"></form>' },
        devNotes: 'FilterBar'
      },
      {
        code: 'admin.data-table',
        name: '表格',
        category: '列表',
        purpose: '列表',
        html: '<div class="ui-table-wrap" data-ui="admin.data-table"><table class="ui-table"></table></div>'
      }
    ],
    scenes: [
      {
        code: 'admin.list',
        name: '列表页',
        purpose: '列表',
        html: '<!doctype html><html><body data-ui-scene="admin.list"><div data-ui-block="filter"></div><div data-ui-block="table"></div></body></html>',
        requiredBlocks: [
          { block: 'filter', name: '筛选区' },
          { block: 'table', name: '列表区' }
        ],
        allowedComponents: ['admin.filter-bar', 'admin.data-table']
      }
    ],
    ...overrides
  };
}

describe('v2.15 UI template library', () => {
  let app: FastifyInstance, dir: string, admin: string, base: string, ep: string, lib: string;
  const request = (method: HTTPMethods, url: string, payload?: unknown, cookie = admin) =>
    app.inject({ method, url, payload: payload as Body, headers: { cookie, host: 'localhost' } });
  async function ok(method: HTTPMethods, url: string, payload?: unknown, cookie = admin) {
    const res = await request(method, url, payload, cookie);
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }
  async function login(url: string, username: string) {
    const res = await request('POST', url, { username, password }, '');
    assert.ok(res.statusCode < 300, res.body);
    return [res.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_session='))!.split(';')[0]!;
  }

  /** Dry run, then import with the dry run's draft token (the required two-step flow). */
  async function importDoc(url: string, body: Record<string, unknown>) {
    const dry = await ok('POST', url, { ...body, dryRun: true });
    return ok('POST', url, { ...body, dryRun: false, draftToken: dry.report.draftToken });
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-uilib-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false });
    admin = await login('/api/auth/setup', 'admin');
    const project = (await ok('POST', '/api/projects', { name: 'Fixture', slug: 'fixture' })).id as string;
    base = '/api/projects/' + project;
    ep = (await ok('POST', base + '/endpoints', { code: 'ADM', name: '运营后台', kind: 'desktop' })).id as string;
    lib = `${base}/endpoints/${ep}/ui-library`;
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it('creates a library from the starter kit and publishes immutable versions', async () => {
    const empty = await ok('GET', lib);
    assert.equal(empty.library, null);
    const created = await ok('POST', lib, { templateId: 'tpl_o2o_admin' });
    assert.ok(created.items.some((i: { code: string }) => i.code === 'admin.filter-bar'));
    assert.ok(created.items.some((i: { code: string; kind: string }) => i.kind === 'scene' && i.code === 'admin.list'));
    assert.ok(created.items.some((i: { code: string }) => i.code === 'admin.tpl-o2o-home-service-admin'));
    assert.equal((await request('POST', lib, {})).statusCode, 409);

    const pub = await ok('POST', lib + '/publish', { note: '首版', expectedDraftToken: (await ok('GET', lib)).draftToken });
    assert.equal(pub.version, 1);
    assert.equal(pub.detail.library.publishedVersion, 1);
    assert.equal(pub.detail.library.draftDirty, false);
    // Unchanged draft cannot be re-published.
    assert.equal((await request('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken })).statusCode, 409);

    // Editing the draft does not touch the published snapshot.
    await ok('POST', lib + '/items', {
      kind: 'component',
      previousCode: 'admin.status-badge',
      item: { code: 'admin.status-badge', name: '状态', html: '<span class="ui-badge" data-ui="admin.status-badge">改</span>' }
    });
    const v1 = await ok('GET', lib + '/export?version=1');
    assert.equal(v1.version, 1);
    assert.ok(!v1.components.find((c: { html: string }) => c.html.includes('>改<')));
    const draft = await ok('GET', lib + '/export?version=draft');
    assert.ok(draft.components.find((c: { html: string }) => c.html.includes('>改<')));
    assert.equal((await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken })).version, 2);

    // Restore v1 into the draft, publish → v3 equals v1 content.
    await ok('POST', lib + '/versions/1/restore');
    assert.equal((await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken })).version, 3);
    const v3 = await ok('GET', lib + '/export?version=3');
    assert.deepEqual(v3.components, v1.components);
    const detail = await ok('GET', lib);
    assert.deepEqual(detail.versions.map((v: { version: number }) => v.version), [3, 2, 1]);
  });

  it('exports the persisted snapshot across database branches, rollback and an in-place restore', async () => {
    await importDoc(lib + '/import', { document: sampleDoc(), applyTokens: true });
    const forkPath = join(dir, 'fork.sqlite');
    app.db.prepare('VACUUM INTO ?').run(forkPath);
    const fork = await createApp({ dbPath: forkPath, requireAuth: false, seedDemo: false });
    try {
      const forkCall = async (method: HTTPMethods, path: string, payload?: Body) => {
        const res = await fork.inject({ method, url: lib + path, payload });
        assert.ok(res.statusCode < 300, res.body);
        return res.json();
      };
      // Both branches publish v1 of the same library. Only its exported colours differ,
      // so the publication content_hash also matches.
      const document = sampleDoc({ tokens: { primary: '#001122' } });
      const dry = await forkCall('POST', '/import', { document, applyTokens: true, dryRun: true });
      await forkCall('POST', '/import', { document, applyTokens: true, dryRun: false, draftToken: dry.report.draftToken });
      await forkCall('POST', '/publish', { expectedDraftToken: (await forkCall('GET', '')).draftToken });
      await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken });
      const row = 'SELECT library_id, content_hash FROM ui_library_versions WHERE version=1';
      assert.deepEqual(app.db.prepare(row).get(), fork.db.prepare(row).get());
      const exportUrl = lib + '/export?version=1';
      assert.equal((await ok('GET', exportUrl)).tokens.primary, '#e60012');
      assert.equal((await forkCall('GET', '/export?version=1')).tokens.primary, '#001122');

      app.db.exec('BEGIN');
      try {
        app.db.exec("UPDATE ui_library_versions SET snapshot_json=json_set(snapshot_json,'$.tokens.primary','#334455') WHERE version=1");
        assert.equal((await ok('GET', exportUrl)).tokens.primary, '#334455');
      } finally {
        app.db.exec('ROLLBACK');
      }
      assert.equal((await ok('GET', exportUrl)).tokens.primary, '#e60012');

      writeFileSync(join(dir, '.persim-secret'), 'isolated-ui-library-test-signing-key', { mode: 0o600 });
      const backup = await fork.inject({ url: '/api/system/full-backup-download' });
      assert.equal(backup.statusCode, 200);
      await ok('POST', '/api/system/database-restore', { sqliteBase64: backup.rawPayload.toString('base64') });
      admin = await login('/api/auth/login', 'admin');
      assert.equal((await ok('GET', exportUrl)).tokens.primary, '#001122');
    } finally {
      await fork.close();
    }
  });

  it('imports with dry-run, merge and replace; export → import round-trips', async () => {
    const dry = await ok('POST', lib + '/import', { document: sampleDoc(), dryRun: true });
    assert.equal(dry.report.ok, true);
    assert.deepEqual(dry.report.added.sort(), ['admin.data-table', 'admin.filter-bar', 'admin.list']);
    assert.equal(dry.detail, null);
    assert.equal((await ok('GET', lib)).library, null, 'dry run writes nothing');

    const res = await importDoc(lib + '/import', { document: sampleDoc(), applyTokens: true });
    assert.equal(res.report.tokensChanged, true);
    assert.equal(res.detail.library.name, '测试库');
    assert.equal(res.detail.items.length, 3);
    assert.equal(res.detail.library.publishedVersion, 0, 'import never publishes');
    const kit = await ok('GET', base + '/style-kit');
    const tokens = kit.endpoints[0].styleKit.tokens;
    assert.equal(tokens.primary, '#e60012');
    assert.equal(tokens.fontSizes.md, '15px');
    assert.equal(tokens.fontSizes.xl, '20px', 'unspecified scale steps keep defaults');
    assert.match(kit.endpoints[0].compiledCss, /--ui-sp-5: 20px/);
    assert.match(kit.endpoints[0].compiledCss, /--ui-primary-hover: #/);

    // Merge adds one component and leaves the others.
    const merged = await importDoc(lib + '/import', {
      document: sampleDoc({
        tokens: undefined,
        components: [{ code: 'admin.pager', name: '分页', html: '<div data-ui="admin.pager"></div>' }],
        scenes: []
      })
    });
    assert.deepEqual(merged.report.added, ['admin.pager']);
    assert.equal(merged.detail.items.length, 4);

    // Replace removes items not in the file.
    const replaced = await ok('POST', lib + '/import', { document: sampleDoc(), mode: 'replace', dryRun: true });
    assert.deepEqual(replaced.report.removed, ['admin.pager']);
    await importDoc(lib + '/import', { document: sampleDoc(), mode: 'replace' });
    await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken });

    // Round trip: export v1, re-import into a second endpoint, export again → same items.
    const exported = await ok('GET', lib + '/export?version=latest');
    const ep2 = (await ok('POST', base + '/endpoints', { code: 'ADM2', name: '后台2', kind: 'desktop' })).id as string;
    const lib2 = `${base}/endpoints/${ep2}/ui-library`;
    await importDoc(lib2 + '/import', { document: exported, mode: 'replace', applyTokens: true });
    const again = await ok('GET', lib2 + '/export?version=draft');
    assert.deepEqual(again.components, exported.components);
    assert.deepEqual(again.scenes, exported.scenes);
    assert.equal(again.baseCss, exported.baseCss);
    assert.deepEqual(again.tokens, exported.tokens);
  });

  it('rejects malformed or unsafe import documents with located errors', async () => {
    const bad = await request('POST', lib + '/import', {
      document: sampleDoc({
        tokens: { primary: 'red;}</style>', radius: 'big' },
        baseCss: '@import url(https://evil.test/x.css);',
        components: [
          { code: 'Admin Filter', name: 'x', html: '<div></div>' },
          { code: 'admin.a', name: 'a', html: '<div class="x"></div>' },
          { code: 'admin.b', name: 'b', html: '<div data-ui="admin.b"><iframe src="x"></iframe></div>' },
          { code: 'admin.b', name: 'b2', html: '<div data-ui="admin.b"></div>' }
        ],
        scenes: [
          {
            code: 'admin.list',
            name: 'l',
            html: '<body data-ui-scene="admin.list"></body>',
            requiredBlocks: [{ block: 'filter', name: '筛选' }],
            allowedComponents: ['admin.nope']
          }
        ]
      })
    });
    assert.equal(bad.statusCode, 400);
    const messages = (bad.json().report.errors as Array<{ path: string; message: string }>).map(e => `${e.path}: ${e.message}`).join('\n');
    for (const needle of ['tokens.primary', 'tokens.radius', 'baseCss', 'components[0].code', 'data-ui="admin.a"', 'iframe', '重复', 'filter', 'admin.nope']) {
      assert.ok(messages.includes(needle), `expected "${needle}" in:\n${messages}`);
    }
    assert.equal((await ok('GET', lib)).library, null);

    const wrongVersion = validateUiLibraryDocument(sampleDoc({ formatVersion: 2 }));
    assert.match(wrongVersion.errors[0]!.message, /不支持的格式版本/);
    const kindWarn = validateUiLibraryDocument(sampleDoc({ endpointKind: 'miniprogram' }), { endpointKind: 'desktop' });
    assert.equal(kindWarn.errors.length, 0);
    assert.ok(kindWarn.warnings.some(w => w.path === 'endpointKind'));
  });

  it('item editing validates, renames and guards scene whitelists; publish blocks a broken draft', async () => {
    await importDoc(lib + '/import', { document: sampleDoc() });
    const noRoot = await request('POST', lib + '/items', { kind: 'component', item: { code: 'admin.x', name: 'x', html: '<p>no marker</p>' } });
    assert.equal(noRoot.statusCode, 400);
    const renamed = await ok('POST', lib + '/items', {
      kind: 'component',
      previousCode: 'admin.data-table',
      item: { code: 'admin.table', name: '表格', html: '<div data-ui="admin.table"></div>' }
    });
    assert.equal(renamed.item.code, 'admin.table');
    // admin.list still whitelists admin.data-table → publish must fail with the located issue.
    const pub = await request('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken });
    assert.equal(pub.statusCode, 400);
    assert.ok(pub.json().issues.some((i: { message: string }) => i.message.includes('admin.data-table')));
    await ok('DELETE', lib + '/items/admin.list');
    assert.equal((await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken })).version, 1);
  });

  it('review fixes: stale dry runs, :root via edit, partial scales, endpoint delete, skeletons, overwrite, restore name', async () => {
    // Replace import refuses when the draft changed after the dry run.
    await importDoc(lib + '/import', { document: sampleDoc() });
    const dry = await ok('POST', lib + '/import', { document: sampleDoc(), mode: 'replace', dryRun: true });
    await ok('POST', lib + '/items', { kind: 'component', item: { code: 'admin.extra', name: 'x', html: '<div data-ui="admin.extra"></div>' } });
    const stale = await request('POST', lib + '/import', { document: sampleDoc(), mode: 'replace', dryRun: false, draftToken: dry.report.draftToken });
    assert.equal(stale.statusCode, 400);
    assert.match(stale.body, /重新预检/);
    // A token from a merge dry run cannot authorise a replace of a different file.
    const mergeDry = await ok("POST", lib + "/import", { document: sampleDoc(), dryRun: true });
    const swap = await request("POST", lib + "/import", { document: sampleDoc({ components: [], scenes: [] }), mode: "replace", dryRun: false, draftToken: mergeDry.report.draftToken });
    assert.equal(swap.statusCode, 400);
    assert.equal((await request('POST', lib + '/import', { document: sampleDoc() })).statusCode, 400, 'commit without a dry run is refused');
    assert.equal((await request('POST', lib + '/import', { document: sampleDoc(), dryRun: 'yes' })).statusCode, 400);
    assert.ok((await ok('GET', lib)).items.some((i: { code: string }) => i.code === 'admin.extra'));

    // A new item cannot silently overwrite an existing code.
    const dup = await request('POST', lib + '/items', { kind: 'component', item: { code: 'admin.extra', name: 'y', html: '<div data-ui="admin.extra"></div>' } });
    assert.equal(dup.statusCode, 409);

    // :root defaults sent through the edit path are stripped like on import.
    const patched = await ok('PATCH', lib, { baseCss: ':root { --ui-primary: #123456; } .gm { color: var(--ui-text); }' });
    assert.ok(!patched.library.baseCss.includes('--ui-primary'));

    // Partial scale updates keep the other steps.
    const put = (tokens: Record<string, unknown>) => ok('PUT', `${base}/endpoints/${ep}/style-kit`, { tokens });
    await put({ fontSizes: { xl: '36px' } });
    const after = await put({ fontSizes: { md: '17px' } });
    assert.equal(after.styleKit.tokens.fontSizes.xl, '36px');
    assert.equal(after.styleKit.tokens.fontSizes.md, '17px');

    // Restoring a version restores its name too.
    await ok('PATCH', lib, { name: '甲' });
    await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken });
    await ok('PATCH', lib, { name: '乙' });
    await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib)).draftToken });
    assert.equal((await ok('POST', lib + '/versions/1/restore')).library.name, '甲');

    // Deleting an endpoint that owns a library needs an explicit confirmation.
    const del = await request('DELETE', `${base}/endpoints/${ep}`);
    assert.equal(del.statusCode, 409);
    assert.equal(del.json().code, 'HAS_UI_LIBRARY');
    await ok('DELETE', `${base}/endpoints/${ep}?withUiLibrary=1`);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM ui_library_versions').get()!.n, 0);

    // The builtin skeletons are atomic v2 and use colour tokens only (hex values appear only as var() fallbacks),
    // so they join the library as a starter scene.
    const ep3 = (await ok('POST', base + '/endpoints', { code: 'MINI', name: '小程序', kind: 'miniprogram' })).id as string;
    const created = await ok('POST', `${base}/endpoints/${ep3}/ui-library`, { templateId: 'tpl_o2o_mini' });
    assert.deepEqual(created.warnings, []);
    assert.ok((await ok('GET', `${base}/endpoints/${ep3}/ui-library`)).items.some((i: { code: string }) => i.code === 'app.tpl-o2o-home-service-mini'));
    assert.equal((await ok('POST', `${base}/endpoints/${ep3}/ui-library/publish`, { expectedDraftToken: (await ok('GET', `${base}/endpoints/${ep3}/ui-library`)).draftToken })).version, 1);

    // A template skeleton that breaks the colour rules is left out (with a warning) so the draft stays publishable.
    const custom = await ok('POST', '/api/prototype-templates', {
      name: '自建硬编码配色模板',
      slug: 'hardcoded-colour-mini',
      endpointKind: 'miniprogram',
      skeletonHtml: '<main><h1 style="color: #ff0000">标题</h1></main>'
    });
    const ep4 = (await ok('POST', base + '/endpoints', { code: 'MINI2', name: '小程序二', kind: 'miniprogram' })).id as string;
    const leftOut = await ok('POST', `${base}/endpoints/${ep4}/ui-library`, { templateId: custom.template.id });
    assert.ok(leftOut.warnings.length === 1 && /没有加入/.test(leftOut.warnings[0]), JSON.stringify(leftOut.warnings));
    assert.ok(!(await ok('GET', `${base}/endpoints/${ep4}/ui-library`)).items.some((i: { code: string }) => i.code.includes('tpl-hardcoded-colour-mini')));
    assert.equal((await ok('POST', `${base}/endpoints/${ep4}/ui-library/publish`, { expectedDraftToken: (await ok('GET', `${base}/endpoints/${ep4}/ui-library`)).draftToken })).version, 1);
  });

  it('restricts writes to editors and keeps the route snapshot policy', async () => {
    await ok('POST', '/api/workbench-users', { username: 'dev1', password, role: 'dev' });
    const devCookie = await login('/api/auth/login', 'dev1');
    assert.equal((await request('POST', lib, {}, devCookie)).statusCode, 403);
    assert.equal((await request('GET', lib, undefined, devCookie)).statusCode, 200);
  });
});

describe('v2.15 endpoint colour contract', () => {
  it('derives deterministically and keeps manual overrides', async () => {
    const { resolveUiTokens, contrastRatio } = await import('@persim/shared');
    const a = resolveUiTokens('desktop', { values: { primary: '#2b3990' } });
    const b = resolveUiTokens('desktop', { values: { primary: '#2b3990' } });
    assert.deepEqual(a, b);
    assert.equal(a.tokens.onPrimary, '#ffffff');
    assert.ok(contrastRatio(a.tokens.navText!, a.tokens.navBg!) >= 4.5);
    assert.ok(a.tokens.navBg !== a.tokens.primary, 'navBg defaults to a darker primary');
    const manual = resolveUiTokens('desktop', { values: { primary: '#2b3990', primaryHover: '#000080' }, manualKeys: ['primaryHover'] });
    assert.equal(manual.tokens.primaryHover, '#000080');
    assert.deepEqual(manual.manualKeys, ['primaryHover']);
    // A pale primary gets dark text on it; an unreadable text colour is nudged and reported.
    const pale = resolveUiTokens('desktop', { values: { primary: '#ffe600', textPrimary: '#cccccc' } });
    assert.equal(pale.tokens.onPrimary, '#000000');
    assert.ok(contrastRatio(pale.tokens.textPrimary!, pale.tokens.cardBg!) >= 4.5);
    assert.ok(pale.adjustments.some(x => x.key === 'textPrimary'));
    const grey = resolveUiTokens('desktop', { values: { cardBg: '#888888', textPrimary: '#888888' } });
    assert.ok(contrastRatio(grey.tokens.textPrimary!, '#888888') >= 4.5, 'moves toward the end that can actually reach 4.5');
    assert.equal(resolveUiTokens('desktop', { values: { controlHeight: '3rem' } }).tokens.controlHeightSm, '2.4rem');
  });

  it('upgrades legacy kits without visual drift of hand-picked values', async () => {
    const { upgradeLegacyTokens, resolveEndpointTokens } = await import('../src/modules/templates/design-system.js');
    const legacy = { primary: '#2563eb', primaryHover: '#1d4ed8', primarySoft: '#eff6ff', navBg: '#ffffff', textSecondary: '#64748b' };
    const up = upgradeLegacyTokens(legacy);
    assert.deepEqual(up.manualKeys.sort(), ['navBg', 'primaryHover', 'primarySoft', 'textSecondary']);
    const r = resolveEndpointTokens(up.values, 'desktop', null, up.manualKeys);
    assert.equal(r.tokens.primaryHover, '#1d4ed8');
    assert.equal(r.tokens.headerBg, '#ffffff', 'old navBg painted the top bar');
  });

  it('flags raw colours and unknown --ui-* variables, and lifts :root defaults out of baseCss', async () => {
    const { scanCssForRawColors, scanHtmlForRawColors, extractRootTokenDefaults } = await import('@persim/shared');
    assert.deepEqual(scanCssForRawColors('.a { color: var(--ui-text); border: 1px solid var(--ui-border, #eee); white-space: nowrap; }'), []);
    const hits = scanCssForRawColors('.a { color: #333; background: rgba(0,0,0,.1); border-color: red; fill: var(--ui-nope); }');
    assert.deepEqual(hits.map(h => h.kind), ['unknown-var', 'raw-color', 'raw-color', 'raw-color']);
    assert.equal(scanHtmlForRawColors('<svg><path fill="currentColor"/></svg><div class="white-box" style="padding:4px"></div>').length, 0);
    assert.equal(scanHtmlForRawColors('<div style="color:#fff"></div><path stroke="#000"/>').length, 2);
    const root = extractRootTokenDefaults(':root { --ui-primary: #2b3990; --ui-fs-md: 15px; --brand-x: 1px; --ui-bogus: 1px; } .x { color: var(--ui-text); }');
    assert.equal(root.values.primary, '#2b3990');
    assert.equal(root.values['--ui-fs-md'], '15px');
    assert.deepEqual(root.unknown, ['--ui-bogus']);
    assert.ok(!root.css.includes('--ui-primary'));
    assert.ok(root.css.includes('--brand-x'));
  });

  it('fills endpoint identity slots', async () => {
    const { fillEndpointSlots } = await import('@persim/shared');
    const html = '<i data-slot="endpoint.logo">x</i><b data-slot="endpoint.name">占位</b><em data-slot="project.name"></em>';
    const noLogo = fillEndpointSlots(html, { endpointName: '运营后台', projectName: '星河<管家>' });
    assert.match(noLogo, /var\(--ui-primary\)[^>]*>运</);
    assert.match(noLogo, /<b data-slot="endpoint.name">运营后台<\/b>/);
    assert.match(noLogo, /星河&lt;管家&gt;/);
    const withLogo = fillEndpointSlots(html, { endpointName: 'A', projectName: 'P', logoUrl: '/project-assets/p/logo.png' });
    assert.match(withLogo, /<img src="\/project-assets\/p\/logo.png"/);
    assert.ok(!fillEndpointSlots(html, { endpointName: 'A', projectName: 'P', logoUrl: 'javascript:alert(1)' }).includes('javascript'));
  });
});

describe('v2.15 library validator colour rules', () => {
  it('rejects raw colours in items and keeps :root colours as optional defaults', () => {
    const bad = validateUiLibraryDocument(
      sampleDoc({
        tokens: undefined,
        baseCss: ':root { --ui-primary: #2b3990; --ui-primary-hover: #222e78; } .gm { color: var(--ui-text); }',
        components: [{ code: 'admin.x', name: 'x', html: '<div data-ui="admin.x" style="color:#123456"></div>', css: '.x{background:linear-gradient(red, blue)}' }],
        scenes: []
      })
    );
    const msgs = bad.errors.map(e => `${e.path} ${e.message}`).join('\n');
    assert.match(msgs, /components\[0\]\.html .*写死的颜色/);
    assert.match(msgs, /components\[0\]\.css .*写死的颜色/);
    assert.ok(!bad.doc.baseCss.includes('--ui-primary'), ':root contract vars are stripped from stored baseCss');
    assert.equal(bad.rootDefaults?.primary, '#2b3990');
  });
});
