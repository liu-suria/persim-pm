import { lintPageHtmlDraft } from '../src/modules/drafts/lint.js';
import { atomicPagePut } from './fixtures/atomic-page.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { pageLibraryUsage } from '../src/modules/ui-library/agent-guide.js';
import { lintPageAgainstUiLibrary } from '../src/modules/ai-governance/ui-library-lint.js';

type Json = Record<string, any>;

const SCENE_OK = `<!doctype html><html><head><meta charset="utf-8"></head>
<body class="ui-page" data-ui-scene="admin.list">
  <header class="ui-topbar" data-ui="admin.page-header" data-ui-block="header"><strong>订单</strong><span data-slot="endpoint.name">x</span></header>
  <form class="ui-filter-bar" data-ui="admin.filter-bar" data-ui-block="filter"><div class="ui-filter-row"><input class="ui-input" /></div></form>
  <section class="ui-card" data-ui-block="table" style="padding:var(--ui-sp-4)"><div class="ui-table-wrap" data-ui="admin.data-table"><table class="ui-table"></table></div></section>
</body></html>`;

describe('v2.15 UI library for AI: MCP, checks, rendering, briefs', () => {
  let app: FastifyInstance, dir: string, project: string, ep: string, mobileEp: string, req: string, page: string, token: string;
  const api = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) => {
    // Page HTML is atomic v2 only: a legacy page draft save is committed as a v2 revision instead.
    const atomic = atomicPagePut(app.db, method, url, payload as Record<string, unknown> | undefined);
    if (atomic) return atomic;
    const res = await app.inject({ method, url, payload: payload as Json });
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json() as Json;
  };
  const mcp = async (name: string, args: Json, bearer = token) => {
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: 'Bearer ' + bearer },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    });
    const r = res.json().result;
    return { error: Boolean(r.isError), data: JSON.parse(r.content[0].text) as Json };
  };

  /** Saves page HTML with the current draft revision (optimistic concurrency). */
  const saveHtml = async (id: string, content: string) => {
    const cur = await api('GET', `/api/drafts/page_html/${id}`);
    return api('PUT', `/api/drafts/page_html/${id}`, { content, expectedRevision: cur.revision ?? null });
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-uilib-ai-'));
    app = await createApp({ dbPath: join(dir, 'data.sqlite'), seedDemo: false, requireAuth: false });
    project = (await api('POST', '/api/projects', { name: '星河', slug: 'gm' })).id;
    ep = (await api('POST', `/api/projects/${project}/endpoints`, { code: 'ADM', name: '运营后台', kind: 'desktop' })).id;
    mobileEp = (await api('POST', `/api/projects/${project}/endpoints`, { code: 'H5', name: '用户端', kind: 'h5' })).id;
    req = (await api('POST', `/api/projects/${project}/requirements`, { title: '订单列表', endpointId: ep })).id;
    page = (await api('POST', `/api/requirements/${req}/pages`, { title: '订单列表页', endpointId: ep })).id;
    token = (await api('POST', `/api/projects/${project}/dev-tokens`, { track: 'product', label: 'fixture' })).token;
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library`, {});
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/publish`, { note: 'v1', expectedDraftToken: (await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`)).draftToken });
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it('preserves requested page order, duplicates and unpublished endpoints in the batch projection', async () => {
    const mobilePage = (await api('POST', `/api/requirements/${req}/pages`, { title: '手机页', endpointId: mobileEp })).id;
    assert.deepEqual(pageLibraryUsage(app.db, []), []);
    const ids = [mobilePage, 'missing-page', page, mobilePage, ...Array<string>(10).fill(page)];
    const usage = pageLibraryUsage(app.db, ids);
    assert.deepEqual(usage.map(row => row.pageId), ids.filter(id => id !== 'missing-page'));
    assert.deepEqual(usage.map(row => row.latestVersion), [0, 1, 0, ...Array<number>(10).fill(1)]);
  });

  it('serves the catalog and item HTML over MCP; endpoints without a library fall back', async () => {
    const cat = await mcp('get_ui_library', { projectId: project, endpoint: 'ADM' });
    assert.equal(cat.error, false);
    assert.equal(cat.data.version, 1);
    assert.ok(cat.data.scenes.some((s: Json) => s.code === 'admin.list'));
    assert.ok(cat.data.components.some((c: Json) => c.code === 'admin.filter-bar' && !('html' in c)));
    assert.match(cat.data.rules, /data-ui="missing"/);

    const items = await mcp('get_ui_library', { projectId: project, endpoint: ep, codes: ['admin.list', 'admin.filter-bar', 'admin.nope'] });
    assert.equal(items.data.items.length, 2);
    assert.match(items.data.items[1].html, /data-ui="admin.filter-bar"/);
    assert.deepEqual(items.data.notFound, ['admin.nope']);
    assert.equal((await mcp('get_ui_library', { projectId: project, endpoint: ep, codes: Array(21).fill('admin.list').map((c, i) => c + i) })).error, true);

    const none = await mcp('get_ui_library', { projectId: project, endpoint: 'H5' });
    assert.equal(none.data.hasLibrary, false);
    assert.ok(none.data.uiKitGuide);
  });

  it('keeps MCP library calls inside the token project', async () => {
    const other = (await api('POST', '/api/projects', { name: '别的', slug: 'other' })).id;
    const otherEp = (await api('POST', `/api/projects/${other}/endpoints`, { code: 'ADM', name: '后台', kind: 'desktop' })).id;
    await api('POST', `/api/projects/${other}/endpoints/${otherEp}/ui-library`, {});
    await api('POST', `/api/projects/${other}/endpoints/${otherEp}/ui-library/publish`, { expectedDraftToken: (await api('GET', `/api/projects/${other}/endpoints/${otherEp}/ui-library`)).draftToken });
    const cross = await mcp('get_ui_library', { projectId: other, endpoint: 'ADM' });
    assert.equal(cross.error, true);
    assert.match(cross.data.error, /项目授权范围/);
    // An endpoint id of another project is not resolvable through this project.
    const smuggled = await mcp('get_ui_library', { projectId: project, endpoint: otherEp });
    assert.equal(smuggled.error, true);
    const gapCross = await mcp('report_missing_ui_component', { projectId: other, endpoint: 'ADM', purpose: 'x' });
    assert.equal(gapCross.error, true);
  });

  it('reports missing components (merged by code) and resolves them on publish', async () => {
    const first = await mcp('report_missing_ui_component', {
      projectId: project,
      endpoint: 'ADM',
      pageId: page,
      purpose: '地址选择',
      suggestedCode: 'admin.address-picker',
      suggestion: '省市区三级'
    });
    assert.equal(first.error, false);
    assert.equal(first.data.merged, false);
    assert.match(first.data.placeholder, /data-ui="missing" data-ui-purpose="地址选择"/);
    const again = await mcp('report_missing_ui_component', { projectId: project, endpoint: 'ADM', purpose: '地址选择', suggestedCode: 'admin.address-picker' });
    assert.equal(again.data.merged, true);
    let detail = await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`);
    assert.equal(detail.gaps.length, 1);
    assert.equal(detail.gaps[0].reportCount, 2);
    assert.equal(detail.gaps[0].sourcePages[0].pageId, page);

    // Page saved with the placeholder at v1.
    await api('PUT', `/api/drafts/page_html/${page}`, { content: SCENE_OK.replace('</body>', '<div data-ui="missing" data-ui-purpose="地址选择"></div></body>') });
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/items`, {
      kind: 'component',
      item: { code: 'admin.address-picker', name: '地址选择', html: '<div class="ui-card" data-ui="admin.address-picker"></div>' }
    });
    const pub = await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/publish`, { expectedDraftToken: (await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`)).draftToken });
    assert.equal(pub.version, 2);
    assert.equal(pub.resolvedGaps, 1);
    detail = await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`);
    assert.equal(detail.gaps[0].status, 'resolved');
    assert.equal(detail.gaps[0].resolvedVersion, 2);

    const status = await api('GET', `/api/projects/${project}/pages/${page}/ui-library-status`);
    assert.equal(status.usedVersion, 1);
    assert.equal(status.latestVersion, 2);
    assert.equal(status.canUpdate, true);
    assert.equal(status.missingPlaceholders, 1);
    assert.equal(status.resolvedGaps[0].resolvedCode, 'admin.address-picker');
    assert.equal(status.locked, false);
    const pages = (await api('GET', `/api/requirements/${req}/pages`)).pages as Json[];
    assert.equal(pages[0].uiLibraryVersion, 1);
  });

  it('flags deviations only on endpoints with a published library', async () => {
    const clean = lintPageAgainstUiLibrary(app.db, { endpointId: ep, html: SCENE_OK })!;
    assert.deepEqual(clean.issues.map(i => i.code), []);
    assert.equal(clean.version, 1);
    assert.deepEqual(clean.components.sort(), ['admin.data-table', 'admin.filter-bar', 'admin.page-header']);

    const bad = `<html><head><style>.fancy{background:linear-gradient(#f00,#00f);border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.3)} .ui-btn{color:red}</style></head>
      <body data-ui-scene="admin.list"><div class="fancy" style="color:#333" data-ui-block="header"><div data-ui="admin.ghost"></div></div>
      <svg><rect fill="#ff0000"/></svg><div data-ui="missing" data-ui-purpose="x"></div></body></html>`;
    const codes = lintPageAgainstUiLibrary(app.db, { endpointId: ep, pageId: page, html: bad })!.issues.map(i => i.code).sort();
    assert.deepEqual(codes, [
      'UI_LIB_FOREIGN_CLASS',
      'UI_LIB_KIT_OVERRIDE',
      'UI_LIB_MISSING_PLACEHOLDER',
      'UI_LIB_PRIVATE_STYLE',
      'UI_LIB_SCENE_BLOCK_MISSING',
      'UI_LIB_UNKNOWN_COMPONENT'
    ]);
    assert.deepEqual(
      lintPageAgainstUiLibrary(app.db, { endpointId: ep, html: '<body><p>无场景</p></body>' })!.issues.map(i => i.code),
      ['UI_LIB_NO_SCENE']
    );
    assert.equal(lintPageAgainstUiLibrary(app.db, { endpointId: mobileEp, html: bad }), null);

    // The same checks reach the page problem list (warnings only).
    const saved = { lint: lintPageHtmlDraft(bad, { db: app.db, projectId: project, entityId: page, endpointKind: 'desktop' }) };
    const lintCodes = (saved.lint.issues as Json[]).map(i => i.code);
    assert.ok(lintCodes.includes('UI_LIB_PRIVATE_STYLE'));
    assert.ok((saved.lint.issues as Json[]).filter(i => i.code.startsWith('UI_LIB_')).every(i => i.severity === 'warning'));
  });

  it('injects library CSS and fills endpoint identity slots when rendering', async () => {
    await api('PUT', `/api/drafts/page_html/${page}`, { content: SCENE_OK });
    const res = await app.inject({ url: `/api/projects/${project}/review-pages/${page}/render?draft=1` });
    assert.equal(res.statusCode, 200, res.body);
    assert.match(res.body, /UI library: missing component placeholder/);
    assert.match(res.body, /--ui-primary-hover:/);
    assert.match(res.body, /<span data-slot="endpoint.name">运营后台<\/span>/);
  });

  it('briefs and relays reference the library and list per-page components', async () => {
    await api('PUT', `/api/drafts/page_html/${page}`, { content: SCENE_OK });
    const wo = await api('POST', `/api/projects/${project}/work-orders`, { title: '订单列表原型', goal: '做列表', requirementId: req });
    const woId = (wo.workOrder?.id ?? wo.id) as string;
    const relay = await mcp('get_work_order_relay', { workOrderId: woId });
    assert.equal(relay.error, false, JSON.stringify(relay.data));
    assert.equal(relay.data.uiLibraries[0].version, 1);
    const relayPage = relay.data.requirement?.pages?.find((p: Json) => p.id === page) ?? relay.data.requirementInfo?.pages?.find((p: Json) => p.id === page);
    assert.ok(relayPage, 'relay lists the requirement page');
    assert.deepEqual(relayPage.uiLibrary.components.sort(), ['admin.data-table', 'admin.filter-bar', 'admin.page-header']);

    const specs = await mcp('get_project_specs', { projectId: project });
    assert.ok(specs.data.uiLibraryRules);
    const brief = await app.inject({ url: `/api/work-orders/${woId}/brief` });
    const text = brief.statusCode === 200 ? brief.json().fullBrief : '';
    assert.match(String(text), /项目界面模板库/);
    assert.match(String(text), /界面库 v1 · 场景 `admin.list`/);
  });

  it('round-2 review regressions', async () => {
    // Malformed suggested codes are dropped; a page of another endpoint is refused.
    const injected = await mcp('report_missing_ui_component', { projectId: project, endpoint: 'ADM', purpose: '地址', suggestedCode: 'x" onload="alert(1)' });
    assert.equal(injected.error, false);
    let detail = await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`);
    assert.equal(detail.gaps[0].suggestedCode, '');
    const mobilePage = (await api('POST', `/api/requirements/${req}/pages`, { title: '移动页', endpointId: mobileEp })).id;
    assert.equal((await mcp('report_missing_ui_component', { projectId: project, endpoint: 'ADM', purpose: 'x', pageId: mobilePage })).error, true);

    // Filling a code-less gap from the list links it, so publishing resolves it.
    const gapId = detail.gaps[0].id as string;
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/items`, {
      kind: 'component',
      fromGapId: gapId,
      item: { code: 'admin.address', name: '地址', html: '<div class="ui-card" data-ui="admin.address"></div>' }
    });
    assert.equal((await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/publish`, { expectedDraftToken: (await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`)).draftToken })).resolvedGaps, 1);

    // Reported check matches page ids with underscores exactly.
    await mcp('report_missing_ui_component', { projectId: project, endpoint: 'ADM', purpose: '评分', suggestedCode: 'admin.rate', pageId: page });
    const lint = lintPageAgainstUiLibrary(app.db, { endpointId: ep, pageId: page, html: SCENE_OK.replace('</body>', '<div data-ui="missing"></div></body>') })!;
    assert.match(lint.issues.find(i => i.code === 'UI_LIB_MISSING_PLACEHOLDER')!.message, /已上报/);

    // Re-saving unchanged HTML keeps the version it was built with.
    const withHole = SCENE_OK.replace('</body>', '<div data-ui="missing" data-ui-purpose="评分"></div></body>');
    await saveHtml(page, withHole);
    const v = (await api('GET', `/api/projects/${project}/pages/${page}/ui-library-status`)).usedVersion;
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/items`, { kind: 'component', item: { code: 'admin.rate', name: '评分', html: '<div data-ui="admin.rate"></div>' } });
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/publish`, { expectedDraftToken: (await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`)).draftToken });
    await saveHtml(page, withHole + ' ');
    await saveHtml(page, withHole);
    const st = await api('GET', `/api/projects/${project}/pages/${page}/ui-library-status`);
    assert.equal(st.usedVersion, v, 'same content keeps its original version');
    assert.equal(st.canUpdate, true);
    assert.ok(st.resolvedGaps.some((g: Json) => g.resolvedCode === 'admin.rate'));

    // The library's own benchmark scene passes the deviation check.
    const scene = (await mcp('get_ui_library', { projectId: project, endpoint: ep, codes: ['admin.list'] })).data.items[0].html as string;
    assert.deepEqual(lintPageAgainstUiLibrary(app.db, { endpointId: ep, html: scene })!.issues.map(i => i.code), []);

    // Identity slots never rewrite script bodies.
    const { fillEndpointSlots } = await import('@persim/shared');
    const scripted = '<script>var t = "<span data-slot=\\"endpoint.name\\">x</span>";</script><span data-slot="endpoint.name">x</span>';
    const filled = fillEndpointSlots(scripted, { endpointName: '后台', projectName: 'P' });
    assert.ok(filled.startsWith('<script>var t = "<span data-slot=\\"endpoint.name\\">x</span>";</script>'));
    assert.ok(filled.endsWith('<span data-slot="endpoint.name">后台</span>'));
    const { frozenPageIdentity } = await import('../src/modules/ui-library/render.js');
    assert.match(frozenPageIdentity({ projectName: '旧名', endpoints: [{ id: ep, name: '旧端' }] }, ep, '<b data-slot="endpoint.name"></b>'), /旧端/);
    assert.equal(frozenPageIdentity(undefined, ep, '<b data-slot="endpoint.name">占位</b>'), '<b data-slot="endpoint.name">占位</b>');

    // An endpoint with only gap records still asks before deleting.
    await mcp('report_missing_ui_component', { projectId: project, endpoint: 'H5', purpose: '轮播' });
    const del = await app.inject({ method: 'DELETE', url: `/api/projects/${project}/endpoints/${mobileEp}` });
    assert.equal(del.statusCode, 409);

    // Old clients that only send navBg keep moving the top bar while the two were linked.
    const put = (tokens: Json) => api('PUT', `/api/projects/${project}/endpoints/${ep}/style-kit`, { tokens });
    await put({ navBg: '#123456', headerBg: '#123456' });
    const after = await app.inject({ method: 'PUT', url: `/api/projects/${project}/endpoints/${ep}/style-kit`, payload: { tokens: { navBg: '#654321' } } });
    assert.equal(after.json().styleKit.tokens.headerBg, '#654321');
  });

  it('imports a library package folder (manifest + pages) and runs its runtime in prototypes', async () => {
    const files: Record<string, string> = {
      'library.json': '',
      'assets/admin.css': ':root { --ui-primary: #2b3990; --ui-shadow: none; --ui-cell-pad: 9px 12px; }\n.ui-shell { display: grid; } .ui-thing { border-radius: var(--ui-radius-sm); transition: opacity var(--ui-dur-fast) var(--ui-ease-standard); }',
      'assets/motion.css': ':root { --ui-ease-standard: cubic-bezier(0.2, 0, 0, 1); --ui-dur-fast: 160ms; }',
      'assets/ui.js': 'window.UI = { open: function (id) { document.getElementById(id).hidden = false; } };',
      'assets/icons.js': 'var NS = "http://www.w3.org/2000/svg";',
      'admin/controls.html': `<html><body>
        <div class="doc-group" id="g-base">基础</div>
        <div class="doc-spec" data-ui="admin.button"><div class="doc-spec-head"><b>按钮</b></div>
          <div class="doc-spec-body"><div class="doc-state">主按钮</div><button class="ui-btn ui-btn-primary">查询</button></div>
          <ol class="doc-rules"><li>一个区域只放一个主按钮</li></ol></div>
        <div class="doc-spec" data-ui="admin.missing"><div class="doc-spec-body"><div data-ui="missing"></div></div></div>
      </body></html>`,
      'admin/list.html': `<!doctype html><html><head><link rel="stylesheet" href="../assets/admin.css" /><script src="../assets/ui.js"></script></head>
        <body class="ui-page" data-scene="admin.list"><div class="ui-shell" data-ui="admin.shell"><span data-slot="project.name">x</span>
        <button class="ui-btn" data-open="dlg">打开</button></div></body></html>`
    };
    const manifest = {
      library: 'demo',
      project: '演示',
      endpoints: { ops: { name: '运营平台', css: 'assets/admin.css' } },
      shared: { motion: 'assets/motion.css', runtime: 'assets/ui.js', icons: 'assets/icons.js' },
      rules: ['每屏一个主按钮'],
      glossary: { 称呼: { 师傅: '上门服务人员' } },
      controls: [
        { id: 'admin.button', name: '按钮', endpoint: 'desktop', usage: '主次按钮', source: 'admin/controls.html#admin.button' },
        { id: 'admin.missing', name: '待补控件占位', endpoint: 'desktop', usage: '', source: 'admin/controls.html#admin.missing' }
      ],
      scenes: [{ id: 'admin.list', title: '订单列表', endpoint: 'ops', businessLine: '通用', file: 'admin/list.html', controls: ['admin.shell', 'admin.button'], missingControls: ['admin.export-dialog'] }]
    };
    files['library.json'] = JSON.stringify(manifest);
    const url = `/api/projects/${project}/endpoints/${ep}/ui-library/import-package`;
    const dry = await api('POST', url, { manifest, files, packageEndpoint: 'ops', mode: 'replace', dryRun: true });
    assert.equal(dry.report.ok, true, JSON.stringify(dry.report.errors));
    assert.deepEqual(dry.report.added.sort(), ['admin.button', 'admin.shell']);
    assert.ok(dry.report.warnings.some((w: Json) => /admin.shell/.test(w.message)), 'undeclared control picked up from the page');
    const done = await api('POST', url, { manifest, files, packageEndpoint: 'ops', mode: 'replace', dryRun: false, draftToken: dry.report.draftToken });
    const button = done.detail.items.find((i: Json) => i.code === 'admin.button');
    assert.match(button.html, /^<div data-ui="admin.button">/);
    assert.match(button.html, /<!-- 主按钮 -->/);
    assert.equal(button.category, '基础');
    assert.match(button.devNotes, /一个区域只放一个主按钮/);
    const scene = done.detail.items.find((i: Json) => i.code === 'admin.list');
    assert.ok(!/<link|<script/i.test(scene.html), 'package asset links are stripped');
    assert.ok(!done.detail.library.baseCss.includes('--ui-primary'));
    assert.match(done.detail.library.baseJs, /window\.UI/);
    assert.deepEqual(done.detail.library.rules, ['每屏一个主按钮']);
    assert.ok(done.detail.gaps.some((g: Json) => g.suggestedCode === 'admin.export-dialog'), 'manifest missingControls become gaps');
    await api('POST', `/api/projects/${project}/endpoints/${ep}/ui-library/publish`, { expectedDraftToken: (await api('GET', `/api/projects/${project}/endpoints/${ep}/ui-library`)).draftToken });

    const cat = await mcp('get_ui_library', { projectId: project, endpoint: ep });
    assert.deepEqual(cat.data.libraryRules, ['每屏一个主按钮']);
    assert.ok(cat.data.glossary);

    // Prototype render keeps interaction attributes and gets the runtime + motion variables.
    await saveHtml(page, scene.html);
    const res = await app.inject({ url: `/api/projects/${project}/review-pages/${page}/render?draft=1` });
    assert.match(res.body, /data-open="dlg"/);
    assert.match(res.body, /<script data-ui-runtime>[\s\S]*window\.UI/);
    assert.match(res.body, /--ui-dur-fast: 160ms/);
    assert.match(res.body, /--ui-radius-sm:/);
    assert.match(res.body, /<span data-slot="project.name">星河<\/span>/);
    assert.deepEqual(lintPageAgainstUiLibrary(app.db, { endpointId: ep, html: scene.html })!.issues.map(i => i.code), []);

    // A runtime that reaches out is refused.
    const evil = { ...files, 'assets/ui.js': 'fetch("https://evil.example/x")' };
    const bad = await app.inject({ method: 'POST', url, payload: { manifest, files: evil, packageEndpoint: 'ops', dryRun: true } });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.body, /外部/);
  });

  it('warns when the brand colour sits on the danger hue', async () => {
    const { brandDangerClash, contrastRatio } = await import('@persim/shared');
    const red = brandDangerClash('#e11d48', '#dc2626');
    assert.equal(red.clash, true);
    assert.ok(contrastRatio(red.suggestion, '#e11d48') > 1.8, 'suggestion separates from the brand');
    assert.equal(brandDangerClash('#2b3990', '#d4373e').clash, false);
  });

  it('round-3 review regressions', async () => {
    const { convertLibraryPackage, extractElementByDataUi } = await import('../src/modules/ui-library/package.js');
    // A closing tag written inside a comment no longer truncates the snippet.
    const html = '<div data-ui="admin.panel"><!-- 示例：</div> --><button class="ui-btn">确认</button></div><p>后面</p>';
    assert.equal(extractElementByDataUi(html, 'admin.panel'), '<div data-ui="admin.panel"><!-- 示例：</div> --><button class="ui-btn">确认</button></div>');

    // Paths cannot climb out of the package; scene-local scripts are reported.
    const manifest = {
      endpoints: { ops: { name: '运营', css: 'assets/admin.css' } },
      shared: { runtime: 'assets/ui.js' },
      controls: [null],
      scenes: [{ id: 'admin.list', title: '列表', endpoint: 'ops', file: 'admin/list.html', controls: [] }]
    };
    const out = convertLibraryPackage({
      manifest,
      files: {
        '../secret.css': 'x',
        'assets/admin.css': '.a{display:block}',
        'assets/ui.js': '',
        'admin/list.html': '<html><head><script src="./page-only.js"></script><script src="../assets/ui.js"></script></head><body data-scene="admin.list"></body></html>'
      },
      packageEndpoint: 'ops'
    });
    assert.ok(out.errors.some(e => /越出/.test(e.message)));
    assert.ok(out.errors.some(e => e.path === 'controls[0]'));
    assert.ok(out.warnings.some(w => /page-only\.js/.test(w.message)));
    assert.ok(!out.warnings.some(w => /ui\.js/.test(w.message)));

    // Runtime scripts must parse as classic scripts.
    const { validateUiLibraryDocument } = await import('../src/modules/ui-library/document.js');
    const esm = validateUiLibraryDocument({ format: 'suria-ui-library', formatVersion: 1, baseJs: 'export const a = 1;' });
    assert.ok(esm.errors.some(e => /语法/.test(e.message)));

    // Import token is bound to the declared missing controls and to the target colours.
    const lib = `/api/projects/${project}/endpoints/${ep}/ui-library`;
    const doc = await api('GET', `${lib}/export?version=draft`);
    const dry = await api('POST', `${lib}/import`, { document: doc, dryRun: true, applyTokens: true });
    await api('PUT', `/api/projects/${project}/endpoints/${ep}/style-kit`, { tokens: { primary: '#123456' } });
    const late = await app.inject({ method: 'POST', url: `${lib}/import`, payload: { document: doc, dryRun: false, applyTokens: true, draftToken: dry.report.draftToken } });
    assert.equal(late.statusCode, 400, 'colours changed after the dry run');

    // Full backup covers draft, every version and gap records.
    await mcp('report_missing_ui_component', { projectId: project, endpoint: 'ADM', purpose: '图表', suggestedCode: 'admin.chart' });
    const backup = await api('GET', `${lib}/export?version=all`);
    assert.equal(backup.format, 'suria-ui-library-backup');
    assert.ok(backup.draft && backup.versions.length >= 1 && backup.gaps.length >= 1);
    const del = await app.inject({ method: 'DELETE', url: `/api/projects/${project}/endpoints/${ep}` });
    assert.equal(del.json().uiLibrary.hasLibrary, true);

    // Slot text inside attribute values is left alone.
    const { fillEndpointSlots, brandDangerClash } = await import('@persim/shared');
    const tricky = '<p title="<b data-slot=\'endpoint.name\'>x</b>">正文</p><b data-slot="endpoint.name">x</b>';
    assert.equal(fillEndpointSlots(tricky, { endpointName: '后台', projectName: 'P' }), '<p title="<b data-slot=\'endpoint.name\'>x</b>">正文</p><b data-slot="endpoint.name">后台</b>');

    // Adopting the suggested danger colour clears the warning.
    const red = brandDangerClash('#e11d48', '#dc2626');
    assert.equal(brandDangerClash('#e11d48', red.suggestion).clash, false);
  });
});
