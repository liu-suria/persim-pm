import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { UI_TOKEN_SPECS, scanHtmlForRawColors } from '@persim/shared';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { matchRoutePolicy } from '../src/modules/isolation/route-policy.js';
import { canMutateUiConfig } from '../src/modules/mcp/tool-scope.js';
import { PRODUCT_TOOLS } from '../src/modules/mcp/tools.js';
import { normalizeComponent } from '../src/modules/ui-library/document.js';
import {
  buildDraftDocument, createLibraryFromStarter, exportLibraryDocument, getLibrary, loadEndpoint, publishLibrary, saveItem
} from '../src/modules/ui-library/service.js';

type Args = Record<string, any>;
const importer = 'import_or_update_ui_library';
const publisher = 'publish_ui_library';
const component = (code: string, body = '') => ({ code, name: code, html: `<div data-ui="${code}">${body}</div>` });
const document = { format: 'suria-ui-library', formatVersion: 1, components: [component('test.tag')], scenes: [] };
const folder = {
  manifest: { endpoints: { ops: { name: 'Ops', css: 'ops.css' } },
    scenes: [{ id: 'ops.list', title: 'List', endpoint: 'ops', file: 'list.html', controls: [] }] },
  files: { 'ops.css': '.list { display: block }', 'list.html': '<body data-ui-scene="ops.list"><main>List</main></body>' }
};

it('issuer policy permits only admin and pm', () => {
  assert.deepEqual(matchRoutePolicy('POST', '/api/projects/sample/dev-tokens')?.policy.workbenchRoles, ['admin', 'pm']);
});

it('member credentials cannot write product UI even when spec editing is enabled', () => {
  const member = { actor: 'fixture', source: 'dev_token' as const, tokenTrack: 'fullstack' as const, memberCanEditSpec: true };
  for (const role of ['fullstack', 'dev', 'reviewer', 'pm', 'designer', 'admin']) {
    assert.equal(canMutateUiConfig({ ...member, memberRole: role }), false, role);
  }
});

it('presentation attributes enforce the color contract in every quoting form', () => {
  for (const attr of ['fill', 'stroke', 'color', 'bgcolor', 'stop-color', 'flood-color', 'lighting-color']) {
    for (const quote of ['', "'", '"']) {
      assert.ok(scanHtmlForRawColors(`<path ${attr}=${quote}red${quote}>`).length, attr);
      assert.deepEqual(scanHtmlForRawColors(`<path ${attr}=${quote}var(--ui-text)${quote}>`), []);
    }
  }
});

it('srcset validates every candidate and supports local and inline image candidates', () => {
  const errorsFor = (srcset: string) => {
    const errors: { path: string; message: string }[] = [];
    normalizeComponent(component('test.img', `<img srcset=${srcset}>`), 'component', errors, []);
    return errors;
  };
  for (const value of ['"/assets/a 1x, https://example.invalid/b 2x"', "'data:image/png;base64,AA== 1x, //example.invalid/b 2x'", '/a,https://example.invalid/b']) {
    assert.ok(errorsFor(value).length > 0, value);
  }
  assert.deepEqual(errorsFor('"data:image/png;base64,AA== 1x, /assets/b 2x"'), []);
});

it('tool schemas document revision source, PM confirmation and draft-only operations', () => {
  for (const tool of PRODUCT_TOOLS) {
    const props: Args = tool.inputSchema.properties;
    if (props.expectedRevision) assert.match(props.expectedRevision.description ?? '',
      tool.name === 'submit_proposal' ? /get_proposal_invitation/ : /get_working_draft/);
    if (props.allowPageDrop) assert.match(props.allowPageDrop.description ?? '', /PM confirmation/);
    if (tool.name === importer) assert.equal(props.publish, undefined);
    if (tool.name === publisher) assert.ok(tool.inputSchema.required.includes('expectedDraftToken'));
  }
});

describe('UI configuration writes', () => {
  let app: FastifyInstance, cookie: string, projectId: string, endpointId: string, ownerId: string;
  let roleAtIssuance: string | undefined;
  const request = (method: HTTPMethods, url: string, payload?: Args, headers = { cookie }) =>
    app.inject({ method, url, payload, headers });
  const api = async (method: HTTPMethods, url: string, payload?: Args) => {
    const res = await request(method, url, payload);
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const call = async (name: string, args: Args, bearer?: string) => {
    const res = await app.inject({ method: 'POST', url: '/mcp', headers: bearer ? { authorization: 'Bearer ' + bearer } : { cookie },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { projectId, endpoint: endpointId, ...args } } } });
    assert.equal(res.statusCode, 200, res.body);
    const result = res.json().result;
    return { ok: !result.isError, data: JSON.parse(result.content[0].text) as Args };
  };
  const ep = () => loadEndpoint(app.db, projectId, endpointId)!;
  const starter = () => createLibraryFromStarter(app.db, ep(), { actor: 'fixture' }).library;
  const library = () => getLibrary(app.db, endpointId)!;
  const importDraft = async (args: Args) => {
    const preview = await call(importer, { ...args, dryRun: true });
    assert.ok(preview.ok, JSON.stringify(preview.data));
    const write = await call(importer, { ...args, draftToken: preview.data.report.draftToken });
    assert.ok(write.ok, JSON.stringify(write.data));
    return write.data;
  };
  beforeEach(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
    roleAtIssuance = undefined;
    app.addHook('preHandler', async request => {
      if (roleAtIssuance && request.routeOptions.url === '/api/projects/:id/dev-tokens') {
        app.db.prepare('UPDATE users SET role=? WHERE id=?').run(roleAtIssuance, ownerId);
      }
    });
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'editor', password: 'Fixture-Password123!' } });
    assert.equal(setup.statusCode, 201, setup.body);
    cookie = setup.cookies.map(c => c.name + '=' + c.value).join('; ');
    ownerId = String(app.db.prepare('SELECT id FROM users WHERE username=?').get('editor')!.id);
    projectId = (await api('POST', '/api/projects', { name: 'Fixture', slug: 'fixture' })).id;
    endpointId = (await api('POST', `/api/projects/${projectId}/endpoints`, { code: 'ops', name: 'Ops', kind: 'desktop' })).id;
  });
  afterEach(async () => { await app.close(); });

  it('project token issuance enforces the workbench role before processing the body', async () => {
    const path = `/api/projects/${projectId}/dev-tokens`;
    for (const role of ['reviewer', 'dev', 'designer', 'pm']) {
      app.db.prepare('UPDATE users SET role=? WHERE id=?').run(role, ownerId);
      if (role === 'pm') {
        const issued = await api('POST', path, { label: 'PM fixture', track: 'product' });
        assert.equal(app.db.prepare('SELECT issued_by_role FROM dev_tokens WHERE id=?').get(issued.item.id)?.issued_by_role, role);
      } else {
        assert.equal((await request('POST', path, {})).statusCode, 403, role);
      }
    }
  });

  it('issuance rechecks the signer inside the write transaction', async () => {
    roleAtIssuance = 'reviewer';
    const res = await request('POST', `/api/projects/${projectId}/dev-tokens`, { label: 'fixture', track: 'product' });
    assert.equal(res.statusCode, 403);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM dev_tokens WHERE project_id=?').get(projectId)?.n, 0);
  });

  it('issuer migration preserves legacy reads and records signing identity and role', async () => {
    const { token, item } = await api('POST', `/api/projects/${projectId}/dev-tokens`, { track: 'product', label: 'fixture' });
    const issuer = () => app.db.prepare('SELECT issued_by_user_id, issued_by_role FROM dev_tokens WHERE id=?').get(item.id);
    assert.deepEqual({ ...issuer() }, { issued_by_user_id: ownerId, issued_by_role: 'admin' });
    app.db.exec('ALTER TABLE dev_tokens DROP COLUMN issued_by_role');
    app.db.exec("DELETE FROM schema_migrations WHERE version LIKE '%dev_token_issuer%'");
    runSchemaMigrations(app.db);
    assert.deepEqual({ ...issuer() }, { issued_by_user_id: ownerId, issued_by_role: null });
    for (const role of ['admin', 'pm', 'designer', 'reviewer', 'dev', null]) {
      app.db.prepare('UPDATE dev_tokens SET issued_by_role=? WHERE id=?').run(role, item.id);
      assert.equal((await call('update_endpoint_theme', { note: 'check', componentNotes: 'test' }, token)).ok,
        ['admin', 'pm', 'designer'].includes(role ?? ''), String(role));
    }
    app.db.prepare('UPDATE dev_tokens SET issued_by_user_id=NULL WHERE id=?').run(item.id);
    assert.ok((await call('get_ui_library', {}, token)).ok);
  });

  for (const [kind, input] of Object.entries({ document: { document }, folder, incremental: { component: component('test.tag') } })) {
    it(`${kind} imports require a matching preview and disclose no token on failure`, async () => {
      const preview = await call(importer, { ...input, dryRun: true });
      assert.ok(preview.ok, JSON.stringify(preview.data));
      assert.equal(typeof preview.data.report.draftToken, 'string');
      for (const draftToken of [undefined, 'stale']) {
        const rejected = await call(importer, { ...input, draftToken });
        assert.equal(rejected.ok, false);
        assert.equal(rejected.data.report.draftToken, undefined);
        assert.equal(library(), null);
      }
      starter();
      assert.equal((await call(importer, { ...input, draftToken: preview.data.report.draftToken })).ok, false);
      if (kind === 'incremental') {
        const fresh = await call(importer, { ...input, dryRun: true });
        assert.equal((await call(importer, { component: component('test.other'), draftToken: fresh.data.report.draftToken })).ok, false);
      }
      await importDraft(input);
    });
  }

  it('import rejects the publish parameter for both boolean values', async () => {
    for (const publish of [false, true]) {
      const result = await call(importer, { component: component('test.tag'), publish });
      assert.equal(result.ok, false);
      assert.match(result.data.error, /publish/);
      assert.equal(library(), null);
    }
  });

  it('draft inspection returns the reviewed document and its publication fingerprint', async () => {
    starter();
    const review = await call(importer, { dryRun: true });
    assert.ok(review.ok);
    assert.deepEqual(review.data.draft, buildDraftDocument(app.db, ep(), library()));
    assert.equal(typeof review.data.library.draftToken, 'string');
    const saved = await call(publisher, { expectedDraftToken: review.data.library.draftToken });
    assert.equal(saved.data.version, 1);
  });

  it('publication fingerprints cover endpoint kind in the serialized draft', async () => {
    starter();
    const reviewed = await call(importer, { dryRun: true });
    app.db.prepare('UPDATE endpoints SET kind=? WHERE id=?').run('tablet', endpointId);
    const result = await call(publisher, { expectedDraftToken: reviewed.data.library.draftToken });
    assert.equal(result.ok, false);
    assert.equal(library().publishedVersion, 0);
  });

  it('publication checks reviewed draft, and restore only replaces the draft', async () => {
    starter();
    for (const args of [{}, { expectedDraftToken: 'stale' }]) {
      assert.equal((await call(publisher, args)).ok, false);
      assert.equal(library().publishedVersion, 0);
    }
    const v1 = await importDraft({ name: 'First' });
    const token1 = v1.library.draftToken;
    assert.equal(typeof token1, 'string');
    assert.equal((await call(publisher, { publish: false, expectedDraftToken: token1 })).ok, false);
    assert.equal((await call(publisher, { expectedDraftToken: token1 })).data.version, 1);
    const v2 = await importDraft({ name: 'Second' });
    assert.equal((await call(publisher, { expectedDraftToken: token1 })).ok, false);
    assert.equal((await call(publisher, { publish: true, expectedDraftToken: v2.library.draftToken })).data.version, 2);
    assert.equal((await call(publisher, { restoreVersion: 1, expectedDraftToken: token1 })).ok, false);
    for (const publish of [undefined, false, true]) {
      const result = await call(publisher, { restoreVersion: 1, publish, expectedDraftToken: library().name === 'Second' ? v2.library.draftToken : token1 });
      assert.ok(result.ok, JSON.stringify(result.data));
      assert.equal(result.data.published, false);
      assert.equal(library().name, 'First');
      assert.equal(library().publishedVersion, 2);
      assert.equal(result.data.library.draftToken, token1);
    }
  });

  it('identical document and incremental imports preserve a clean draft', async () => {
    const lib = starter();
    publishLibrary(app.db, ep(), lib, { actor: 'fixture' });
    const doc = exportLibraryDocument(app.db, ep(), 'latest');
    for (const input of [{ document: doc, mode: 'replace' }, { document: doc }, { component: doc.components[0] }]) {
      const saved = await importDraft(input);
      assert.equal(saved.library.draftDirty, false);
      assert.equal(library().publishedVersion, 1);
    }
  });

  const largeItem = (i: number) => component('test.large-' + i, '界'.repeat(65_000));
  it('incremental preview checks the serialized size including retained items', async () => {
    const lib = starter();
    for (let i = 0; i < 26; i++) saveItem(app.db, lib, 'component', largeItem(i));
    const result = await call(importer, { components: [largeItem(26)], dryRun: true });
    assert.equal(result.ok, false);
    assert.match(JSON.stringify(result.data.report.errors), /5\s*M/i);
    assert.equal(result.data.report.draftToken, undefined);
  });

  it('the 5 MiB boundary includes export metadata and retains partial theme scales', async () => {
    const lib = starter();
    for (let i = 0; i < 26; i++) saveItem(app.db, lib, 'component', largeItem(i));
    const last = component('test.padding');
    saveItem(app.db, lib, 'component', last);
    const exported = () => exportLibraryDocument(app.db, ep(), 'latest');
    const room = 5 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(exported()));
    saveItem(app.db, lib, 'component', component(last.code, 'x'.repeat(room)), last.code);
    publishLibrary(app.db, ep(), lib, { actor: 'fixture' });
    const original = exported();
    assert.equal(Buffer.byteLength(JSON.stringify(original)), 5 * 1024 * 1024);
    const preview = await call(importer, {
      dryRun: true, name: lib.name + 'x', applyTokens: true, tokens: { spacing: { '1': (original.tokens!.spacing as Args)['1'] } }
    });
    assert.equal(preview.ok, false);
    assert.match(JSON.stringify(preview.data.report.errors), /5 MiB/);
  });

  it('REST publication rejects an oversized serialized snapshot without a version', async () => {
    const lib = starter();
    for (let i = 0; i < 27; i++) saveItem(app.db, lib, 'component', largeItem(i));
    const res = await request('POST', `/api/projects/${projectId}/endpoints/${endpointId}/ui-library/publish`, { expectedDraftToken: (await request('GET', `/api/projects/${projectId}/endpoints/${endpointId}/ui-library`)).json().draftToken });
    assert.equal(res.statusCode, 413);
    assert.equal(library().publishedVersion, 0);
  });

  it('REST and MCP protect contrast and base color declarations while allowing references', async () => {
    const path = `/api/projects/${projectId}/endpoints/${endpointId}/style-kit`;
    const protectedVars = new Set(['--ui-on-primary', '--ui-text', '--ui-text-secondary', '--ui-text-tertiary', '--ui-nav-text', '--ui-nav-on-active', '--ui-nav-text-muted', '--ui-nav-active',
      ...UI_TOKEN_SPECS.filter(spec => spec.base && spec.kind === 'color').map(spec => spec.cssVar)]);
    for (const name of protectedVars) {
      const args = { customCss: `@media screen { .sample { ${name} /**/ : inherit } }` };
      const rest = await request('PUT', path, args);
      assert.equal(rest.statusCode, 400, name);
      const message = `customCss 不允许重定义受保护的配色变量 ${name}`;
      assert.deepEqual(rest.json(), { error: message, issues: [{ path: 'customCss', message }] });
      const result = await call('update_endpoint_theme', args);
      assert.equal(result.ok, false, name);
      assert.match(result.data.error, new RegExp(name));
    }
    const nested = '.sample { & .child { display: block } --ui-primary: inherit }';
    assert.equal((await request('PUT', path, { customCss: nested })).statusCode, 400);
    const css = '.sample { color: var(--ui-text); --local: var(--ui-primary); content: "--ui-text: label" }';
    assert.equal((await api('PUT', path, { customCss: css })).styleKit.customCss, css);
  });

  it('saving a legacy theme validates the retained CSS and allows clearing it', async () => {
    const path = `/api/projects/${projectId}/endpoints/${endpointId}/style-kit`;
    await api('PUT', path, { customCss: '' });
    app.db.prepare("UPDATE project_standard_overrides SET value_json=json_set(value_json,'$.customCss',?) WHERE key=? AND kind='endpoint_theme'")
      .run('.sample { --ui-text: inherit }', endpointId);
    const result = await call('update_endpoint_theme', { componentNotes: 'edit' });
    assert.equal(result.ok, false);
    assert.match(result.data.error, /--ui-text/);
    assert.equal((await request('PUT', path, { componentNotes: 'edit' })).statusCode, 400);
    assert.equal((await api('PUT', path, { customCss: '' })).styleKit.customCss, '');
  });

  it('MCP accepts an 8 MiB folder and keeps the default REST body limit', async () => {
    const files = { ...folder.files, 'padding.txt': 'x'.repeat(8 * 1024 * 1024 - Object.values(folder.files).join('').length) };
    const result = await call(importer, { ...folder, files, dryRun: true });
    assert.ok(result.ok, JSON.stringify(result.data));
    const tooLarge = await call(importer, { ...folder, files: { ...files, 'extra.txt': 'x' }, dryRun: true });
    assert.equal(tooLarge.ok, false);
    const res = await request('POST', '/api/projects', { name: 'x'.repeat(1024 * 1024) });
    assert.equal(res.statusCode, 413);
  });

  it('theme audit identifies the dev token and paired device by stable ID', async () => {
    const issued = await api('POST', `/api/projects/${projectId}/dev-tokens`, { track: 'product', label: 'fixture' });
    const pair = await api('POST', '/api/device/start', { clientName: 'Fixture' });
    const inspected = await api('POST', '/api/device/authorize', { action: 'inspect', user_code: pair.user_code });
    await api('POST', '/api/device/authorize', { action: 'approve', user_code: pair.user_code, pairId: inspected.pairId, reviewToken: inspected.reviewToken });
    const device = await api('POST', '/api/device/exchange', { device_code: pair.device_code });
    for (const [bearer, id] of [[issued.token, issued.item.id], [device.access_token, device.key_id]]) {
      assert.ok(id);
      assert.ok((await call('update_endpoint_theme', { componentNotes: 'test' }, bearer)).ok);
      const audit = app.db.prepare("SELECT actor, payload_json FROM audit_logs WHERE entity_id=? AND action='endpoint.style_kit_updated' ORDER BY rowid DESC LIMIT 1").get(endpointId)!;
      assert.equal(JSON.parse(String(audit.payload_json)).credentialId, id);
      assert.ok(!JSON.stringify(audit).includes(bearer));
    }
  });

  it('import audit records changed codes and before/after draft fingerprints', async () => {
    const first = await importDraft({ document });
    const second = await importDraft({ deleteCodes: ['test.tag'], component: component('test.next') });
    const audit = app.db.prepare("SELECT payload_json FROM audit_logs WHERE action='ui_library.imported' ORDER BY rowid DESC LIMIT 1").get()!;
    const details = JSON.parse(String(audit.payload_json));
    assert.deepEqual(details.changedCodes, { added: ['test.next'], updated: [], removed: ['test.tag'] });
    assert.equal(details.beforeDraftToken, first.library.draftToken);
    assert.equal(details.afterDraftToken, second.library.draftToken);
  });

  it('modern_saas retains its declared sidebar color', async () => {
    const result = await call('update_endpoint_theme', { presetKey: 'modern_saas', applyPreset: true });
    assert.ok(result.ok);
    assert.equal(result.data.styleKit.tokens.navBg, '#ffffff');
    assert.ok(result.data.styleKit.manualKeys.includes('navBg'));
  });
});
