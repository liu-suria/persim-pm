import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { renderAtomicDocument } from '../src/modules/prototype-v2/render.js';
import { createSharedAsset, saveSharedDraft, publishSharedAsset, resolveSharedAsset } from '../src/modules/prototype-v2/shared-assets.js';
import { ensureDesktopAdminKit, readDesktopAdminAsset } from '../src/modules/prototype-v2/desktop-admin-kit.js';
import { createRequirement, ensureRequirementEndpoint } from '../src/modules/requirements/requirement-commands.js';
import { createPage } from '../src/modules/requirements/page-commands.js';
import { handleSaveRequirementFlow } from '../src/modules/mcp/handlers/requirement-flows-handlers.js';

function setupDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  const ts = '2026-12-08T14:00:00.000Z';
  db.prepare(
    `INSERT INTO projects (id, slug, name, prototype_mode, created_at, updated_at)
     VALUES ('proj_gate', 'proj-gate', 'Gate Test Project', 'atomic', ?, ?)`
  ).run(ts, ts);
  db.prepare(
    `INSERT INTO endpoints (id, project_id, code, code_prefix, name, kind, created_at)
     VALUES
       ('ep_app', 'proj_gate', 'app', 'M', 'App端', 'mobile', ?),
       ('ep_admin', 'proj_gate', 'admin', 'OP', '运营后台', 'desktop', ?),
       ('ep_h5', 'proj_gate', 'h5', 'H5', '纯H5', 'h5', ?)`
  ).run(ts, ts, ts);
  return { db, ts };
}

describe('Delivery quality gates: mobile single-view, auto dead-link check, and endpointIds sync', () => {
  it('warns with P2_MOBILE_SINGLE_VIEW on mobile multi-view pages but not on desktop admin pages', () => {
    const multiViewHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Multi</title></head><body>
      <div data-view-outlet="" data-active-view="list"></div>
      <template data-view="list" data-title="列表"><main>List</main></template>
      <template data-view="dialogs" data-title="弹窗汇总" data-review-only="true"><main>Dialogs</main></template>
    </body></html>`;

    const mobileRes = prepareAtomicPage(null, {
      projectId: 'proj_gate',
      html: multiViewHtml,
      endpointKind: 'mobile',
    });
    assert.equal(mobileRes.ok, true);
    assert.ok(
      mobileRes.report.warnings.some((w) => w.ruleId === 'P2_MOBILE_SINGLE_VIEW'),
      'mobile multi-view should emit P2_MOBILE_SINGLE_VIEW warning'
    );

    const desktopRes = prepareAtomicPage(null, {
      projectId: 'proj_gate',
      html: multiViewHtml,
      endpointKind: 'desktop',
    });
    assert.equal(desktopRes.ok, true);
    assert.equal(
      desktopRes.report.warnings.some((w) => w.ruleId === 'P2_MOBILE_SINGLE_VIEW'),
      false,
      'desktop multi-view must not trigger P2_MOBILE_SINGLE_VIEW'
    );
  });

  it('auto-loads active page catalog in prepareAtomicPage and warns when data-nav points to a deleted or missing page', () => {
    const { db, ts } = setupDb();
    try {
      const reqId = createRequirement(
        db,
        'proj_gate',
        { title: '推广优化', code: 'GM-024', endpointIds: ['ep_app'] },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const sourcePageId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_app' },
        { code: 'M-020-v1', title: '注册页', endpointId: 'ep_app' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const deletedTargetId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_app' },
        { code: 'M-053-v1', title: '已删认证页', endpointId: 'ep_app' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const activeTargetId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_app' },
        { code: 'M-063-v1', title: '注册审核中', endpointId: 'ep_app' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      assert.ok(activeTargetId);
      db.prepare('UPDATE pages SET deleted_at = ? WHERE id = ?').run(ts, deletedTargetId);

      const deadLinkHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Reg</title></head><body>
        <main><button data-nav="page:m-053">已删页</button><button data-nav="page:m-063">活跃页</button></main>
      </body></html>`;

      const prepared = prepareAtomicPage(db, {
        projectId: 'proj_gate',
        pageId: sourcePageId,
        html: deadLinkHtml,
        endpointKind: 'mobile',
      });
      assert.equal(prepared.ok, true);
      const navWarnings = prepared.report.warnings.filter((w) => w.ruleId === 'P2_NAV_RESOLVABLE');
      assert.equal(navWarnings.length, 1);
      assert.match(navWarnings[0]!.message, /page:m-053/);
    } finally {
      db.close();
    }
  });

  it('auto-syncs requirement endpoint_ids_json when pages or flows are created on additional endpoints', () => {
    const { db, ts } = setupDb();
    try {
      const reqId = createRequirement(
        db,
        'proj_gate',
        { title: '跨端需求', code: 'GM-025', endpointIds: ['ep_app'] },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );

      // Creating a desktop admin page automatically adds ep_admin to requirement endpoint_ids_json
      createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_app' },
        { code: 'OP-032-v1', title: '推广码管理', endpointId: 'ep_admin' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );

      let row = db.prepare('SELECT endpoint_ids_json FROM requirements WHERE id = ?').get(reqId) as { endpoint_ids_json: string };
      assert.deepEqual(JSON.parse(row.endpoint_ids_json), ['ep_app', 'ep_admin']);

      // Saving a flow on ep_h5 automatically adds ep_h5 to requirement endpoint_ids_json
      const h5PageId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_app' },
        { code: 'H5-001-v1', title: '扫码落点', endpointId: 'ep_h5' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      // Reset to simulate a reused flow whose pages belong to another requirement
      db.prepare('UPDATE requirements SET endpoint_ids_json = ? WHERE id = ?').run(JSON.stringify(['ep_app', 'ep_admin']), reqId);
      const res = handleSaveRequirementFlow(
        {
          db,
          auth: { actor: 'tester', role: 'admin', isAdmin: true, allowedProjectIds: null, allowedRequirementIds: null } as never,
          assetsRootDir: '/tmp',
        },
        {
          projectId: 'proj_gate',
          requirementId: reqId,
          endpointId: 'ep_h5',
          title: 'H5 扫码分流',
          nodes: [{ pageId: h5PageId, role: 'new' }],
        }
      );
      assert.equal(res.isError, undefined);
      row = db.prepare('SELECT endpoint_ids_json FROM requirements WHERE id = ?').get(reqId) as { endpoint_ids_json: string };
      assert.deepEqual(JSON.parse(row.endpoint_ids_json), ['ep_app', 'ep_admin', 'ep_h5']);

      // Idempotent repeat call does not duplicate
      assert.equal(ensureRequirementEndpoint(db, reqId, 'ep_h5', ts), false);
    } finally {
      db.close();
    }
  });

  it('hoists desktop admin shared CSS into @layer project.shared BEFORE page <style> regardless of source tag order', () => {
    const { db, ts } = setupDb();
    try {
      const reqId = createRequirement(
        db,
        'proj_gate',
        { title: 'Cascade Layer Order', code: 'GT-003', endpointIds: ['ep_admin'] },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const pageId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_admin' },
        { code: 'OP-011-v4', title: '类目管理', endpointId: 'ep_admin' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const tokens = createSharedAsset(db, {
        projectId: 'proj_gate',
        logicalPath: 'desktop/admin-tokens.css',
        endpointKind: 'desktop',
        kind: 'css',
        title: 'Admin Tokens',
      });
      saveSharedDraft(db, tokens.id, new TextEncoder().encode('button { justify-content: center; }'), 'tester');
      publishSharedAsset(db, tokens.id, 'tester');

      // Source HTML deliberately places <style data-page=""> BEFORE <link href="persim:shared/desktop/admin-tokens.css">
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>类目</title>
<style data-page="">
@layer project.shared {
.op11-tree-item { justify-content: space-between; padding: 10px 12px; }
}
</style>
<link rel="stylesheet" href="persim:shared/desktop/admin-tokens.css">
</head><body><main id="persim-root"></main><template data-view="list"><div>ok</div></template></body></html>`;

      const prepared = prepareAtomicPage(db, {
        projectId: 'proj_gate',
        pageId,
        endpointKind: 'desktop',
        html,
      });
      assert.equal(prepared.report.errors.length, 0);
      const committed = commitAtomicPage(db, prepared, {
        projectId: 'proj_gate',
        pageId,
        actor: 'tester',
        origin: 'mcp',
      });
      const rendered = renderAtomicDocument(db, {
        projectId: 'proj_gate',
        pageId,
        packageId: committed.packageId,
        mode: 'draft',
        inlineSharedAssets: true,
      });

      const sharedIdx = rendered.html.indexOf('data-shared-asset="desktop/admin-tokens.css"');
      const pageStyleIdx = rendered.html.indexOf('<style data-page');
      assert.ok(sharedIdx > 0, 'inlined admin-tokens.css must be present');
      assert.ok(pageStyleIdx > 0, 'page <style data-page> must be present');
      assert.ok(sharedIdx < pageStyleIdx, 'shared CSS must always be hoisted BEFORE page <style>');
      assert.match(
        rendered.html,
        /<style data-shared-asset="desktop\/admin-tokens\.css"[^>]*>\s*@layer project\.shared \{/,
        'desktop admin shell CSS must be wrapped in @layer project.shared, never unlayered'
      );
      assert.match(
        rendered.html,
        /@layer persim\.reset \{[\s\S]*scrollbar-width:\s*thin;[\s\S]*\}/,
        'desktop scrollbarCss must live inside @layer persim.reset'
      );
    } finally {
      db.close();
    }
  });

  it('resolves and inlines uppercase persim:shared/Desktop/Admin-Tokens.css cleanly', () => {
    const { db, ts } = setupDb();
    try {
      const reqId = createRequirement(
        db,
        'proj_gate',
        { title: 'Case Insensitive Shared', code: 'GT-004', endpointIds: ['ep_admin'] },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const pageId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_admin' },
        { code: 'OP-012-v1', title: '大小写共享资产', endpointId: 'ep_admin' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const tokens = createSharedAsset(db, {
        projectId: 'proj_gate',
        logicalPath: 'desktop/admin-tokens.css',
        endpointKind: 'desktop',
        kind: 'css',
        title: 'Admin Tokens',
        content: ':root { --brand: #1677ff; }',
      });
      publishSharedAsset(db, tokens.id, 'tester');

      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Case</title>
<style data-page="">body { color: var(--brand); }</style>
<link rel="stylesheet" href="persim:shared/Desktop/Admin-Tokens.css">
</head><body><main id="persim-root"></main><template data-view="list"><div>ok</div></template></body></html>`;

      const prepared = prepareAtomicPage(db, {
        projectId: 'proj_gate',
        pageId,
        endpointKind: 'desktop',
        html,
      });
      assert.equal(prepared.report.errors.length, 0);
      const committed = commitAtomicPage(db, prepared, {
        projectId: 'proj_gate',
        pageId,
        actor: 'tester',
        origin: 'mcp',
      });
      const rendered = renderAtomicDocument(db, {
        projectId: 'proj_gate',
        pageId,
        packageId: committed.packageId,
        mode: 'draft',
        inlineSharedAssets: true,
      });

      assert.doesNotMatch(rendered.html, /<link[^>]+persim:shared/i, 'uppercase shared link must be inlined, not left as <link>');
      assert.match(
        rendered.html,
        /<style data-shared-asset="desktop\/admin-tokens\.css" data-version="1">\s*@layer project\.shared \{\s*:root \{ --brand: #1677ff; \}\s*\}\s*<\/style>/
      );
    } finally {
      db.close();
    }
  });

  it('hoists external shared CSS as @import url(...) layer(project.shared) before <style data-page>', () => {
    const { db, ts } = setupDb();
    try {
      const reqId = createRequirement(
        db,
        'proj_gate',
        { title: 'External Shared Cascade', code: 'GT-005', endpointIds: ['ep_admin'] },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const pageId = createPage(
        db,
        { id: reqId, project_id: 'proj_gate', endpoint_id: 'ep_admin' },
        { code: 'OP-013-v1', title: '外链层叠顺序', endpointId: 'ep_admin' },
        { source: 'mcp', timestamp: ts, actor: 'tester', assetsRootDir: '/tmp' }
      );
      const tokens = createSharedAsset(db, {
        projectId: 'proj_gate',
        logicalPath: 'desktop/admin-tokens.css',
        endpointKind: 'desktop',
        kind: 'css',
        title: 'Admin Tokens',
        content: ':root { --brand: #1677ff; }',
      });
      publishSharedAsset(db, tokens.id, 'tester');

      const html = `<!doctype html><html><head><meta charset="utf-8"><title>External</title>
<style data-page="">.btn { color: red; }</style>
<link rel="stylesheet" href="persim:shared/Desktop/Admin-Tokens.css">
</head><body><main id="persim-root"></main><template data-view="list"><div>ok</div></template></body></html>`;

      const prepared = prepareAtomicPage(db, {
        projectId: 'proj_gate',
        pageId,
        endpointKind: 'desktop',
        html,
      });
      assert.equal(prepared.report.errors.length, 0);
      const committed = commitAtomicPage(db, prepared, {
        projectId: 'proj_gate',
        pageId,
        actor: 'tester',
        origin: 'mcp',
      });
      const rendered = renderAtomicDocument(db, {
        projectId: 'proj_gate',
        pageId,
        packageId: committed.packageId,
        mode: 'draft',
        inlineSharedAssets: false,
      });

      const expectedImport =
        '<style data-persim-shared="desktop/admin-tokens.css">@import url("/api/projects/proj_gate/shared/1/desktop/admin-tokens.css") layer(project.shared);</style>';
      const sharedIdx = rendered.html.indexOf(expectedImport);
      const pageStyleIdx = rendered.html.indexOf('<style data-page');
      assert.ok(sharedIdx > 0, `expected external @import layer(project.shared) tag in rendered HTML`);
      assert.ok(pageStyleIdx > 0, 'page <style data-page> must be present');
      assert.ok(sharedIdx < pageStyleIdx, 'external shared CSS @import must be hoisted BEFORE <style data-page>');
      assert.doesNotMatch(rendered.html, /<link[^>]+admin-tokens\.css/i, 'original <link> tag must be replaced');
    } finally {
      db.close();
    }
  });

  it('ensureDesktopAdminKit auto-upgrades unmodified canonical assets and skips user-customized assets', () => {
    const { db } = setupDb();
    try {
      // Seed one canonical asset with outdated v1 content
      const canonicalTokens = createSharedAsset(db, {
        projectId: 'proj_gate',
        logicalPath: 'desktop/admin-tokens.css',
        endpointKind: 'desktop',
        kind: 'css',
        title: 'Admin Tokens',
        content: ':root { --legacy-canonical: 1; }',
      });
      publishSharedAsset(db, canonicalTokens.id, 'system', { note: 'ProTable v3.1 标准资产' });

      // Seed another kit asset that the user has customized (non-canonical note)
      const customLayoutCss = '.custom-user-override { padding: 24px; }';
      const customLayout = createSharedAsset(db, {
        projectId: 'proj_gate',
        logicalPath: 'desktop/admin-layout.css',
        endpointKind: 'desktop',
        kind: 'css',
        title: 'Admin Layout',
        content: customLayoutCss,
      });
      publishSharedAsset(db, customLayout.id, 'designer', { note: '品牌定制布局' });

      const synced = ensureDesktopAdminKit(db, 'proj_gate', 'system');
      assert.ok(synced.includes('desktop/admin-tokens.css'), 'outdated canonical asset should be auto-upgraded');
      assert.equal(synced.includes('desktop/admin-layout.css'), false, 'user-customized asset must be skipped');

      // Canonical asset bumped to v2 with current on-disk content & auto-sync note; v1 stays immutable
      const latestTokens = resolveSharedAsset(db, 'proj_gate', 'desktop/admin-tokens.css', 'latest');
      assert.ok(latestTokens);
      assert.equal(latestTokens.version, 2);
      assert.equal(new TextDecoder().decode(latestTokens.bytes), readDesktopAdminAsset('desktop/admin-tokens.css'));
      const v2Row = db
        .prepare('SELECT note FROM shared_asset_versions WHERE asset_id = ? AND version = 2')
        .get(canonicalTokens.id) as { note: string } | undefined;
      assert.equal(v2Row?.note, 'ProTable v3.1 标准资产（自动同步）');

      const v1Tokens = resolveSharedAsset(db, 'proj_gate', 'desktop/admin-tokens.css', 1);
      assert.ok(v1Tokens);
      assert.equal(new TextDecoder().decode(v1Tokens.bytes), ':root { --legacy-canonical: 1; }');

      // User-customized asset stays untouched at v1
      const latestLayout = resolveSharedAsset(db, 'proj_gate', 'desktop/admin-layout.css', 'latest');
      assert.ok(latestLayout);
      assert.equal(latestLayout.version, 1);
      assert.equal(new TextDecoder().decode(latestLayout.bytes), customLayoutCss);

      // Re-running ensureDesktopAdminKit is idempotent once hashes match
      const secondSync = ensureDesktopAdminKit(db, 'proj_gate', 'system');
      assert.deepEqual(secondSync, []);
    } finally {
      db.close();
    }
  });
});
