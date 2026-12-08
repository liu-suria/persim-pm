import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import {
  commitAtomicPage,
  EpochMismatchError,
  GateRejectedError,
} from '../src/modules/prototype-v2/commit.js';
import { HeadConflictError, restorePrevious } from '../src/modules/prototype-v2/heads.js';
import { listPackageNavRefs } from '../src/modules/prototype-v2/package-store.js';
import { renderAtomicDocument } from '../src/modules/prototype-v2/render.js';
import {
  createSharedAsset,
  publishSharedAsset,
  saveSharedDraft,
  SharedAssetError,
} from '../src/modules/prototype-v2/shared-assets.js';

const NOW = '2026-12-07T00:00:00Z';

function openFreshDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  return db;
}

function seedProjectAndPages(db: DatabaseSync) {
  db.exec(`
    INSERT INTO projects (id, slug, name, prototype_mode, prototype_epoch, created_at, updated_at)
    VALUES ('prj_v2', 'v2-demo', 'V2 Demo', 'atomic', 1, '${NOW}', '${NOW}');

    INSERT INTO endpoints (id, project_id, code, name, kind, created_at)
    VALUES
      ('ep_mob', 'prj_v2', 'APP', 'Mobile App', 'mobile', '${NOW}'),
      ('ep_mp', 'prj_v2', 'MP', 'MiniProgram', 'miniprogram', '${NOW}');

    INSERT INTO requirements (id, project_id, endpoint_id, code, title, created_at, updated_at)
    VALUES ('req_1', 'prj_v2', 'ep_mob', 'R-001', 'Core Flow', '${NOW}', '${NOW}');

    INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at)
    VALUES
      ('pg_1', 'prj_v2', 'req_1', 'ep_mob', 'C-001', 'Home', '${NOW}', '${NOW}'),
      ('pg_2', 'prj_v2', 'req_1', 'ep_mob', 'C-002', 'Detail', '${NOW}', '${NOW}');
  `);
}

function wrapHtml(opts: { head?: string; body?: string }): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Test Page</title>
  ${opts.head ?? ''}
</head>
<body>
  ${opts.body ?? '<main><h1>Hello</h1></main>'}
</body>
</html>`;
}

function assertRejectedWithRule(
  report: { ok: boolean; errors: Array<{ ruleId: string; message: string }> },
  expectedRuleId: string
): void {
  assert.equal(report.ok, false, `Expected gate to reject with ${expectedRuleId}, but report.ok was true`);
  assert.ok(
    report.errors.some((e) => e.ruleId === expectedRuleId),
    `Expected error rule ${expectedRuleId}, got: ${report.errors.map((e) => `${e.ruleId} (${e.message})`).join('; ')}`
  );
}

describe('Atomic Prototype v2 Write Kernel, 17-Rule Hard Gate & Violation Fixtures', () => {
  describe('1. Historical violation fixture rejections', () => {
    it('rejects simulated .device-status chrome (P2_NO_DEVICE_CHROME)', () => {
      const html = wrapHtml({
        body: '<div class="device-status"><span>9:41</span><span>5G 100%</span></div><main>Content</main>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_DEVICE_CHROME');
    });

    it('rejects nested .phone > .status chrome (P2_NO_DEVICE_CHROME)', () => {
      const html = wrapHtml({
        body: '<div class="phone"><div class="status"><span>9:41</span></div><main>Content</main></div>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_DEVICE_CHROME');
    });

    it('rejects capsule markup on mobile endpoint (P2_NO_CAPSULE_OUTSIDE_MINIPROGRAM)', () => {
      const html = wrapHtml({
        body: '<header><div class="wx-capsule">••• | ◎</div></header><main>Mobile</main>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_CAPSULE_OUTSIDE_MINIPROGRAM');
    });

    it('rejects file-based JS navigation location.href="activity.html" (P2_NO_FILE_NAV)', () => {
      const html = wrapHtml({
        body: `<button id="go">Go</button><script>document.getElementById('go').onclick = function() { location.href = 'activity.html'; };</script>`,
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_FILE_NAV');
    });

    it('rejects hardcoded /project-assets/gome-manager/... path (P2_NO_ABS_PROJECT_PATH)', () => {
      const html = wrapHtml({
        body: '<img src="/project-assets/gome-manager/banner.png" alt="banner">',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_ABS_PROJECT_PATH');
    });

    it('rejects local-only URLs: loopback hosts and v1 __prototype-assets/ paths (P2_NO_ABS_PROJECT_PATH)', () => {
      const fixtures = [
        { head: '', body: '<img src="http://127.0.0.1:4297/__prototype-assets/tok/shared/a.png" alt="">' },
        { head: '', body: '<img src="http://localhost/a.png" alt="">' },
        { head: '', body: '<img src="//localhost:5173/a.png" alt="">' },
        { head: '', body: '<img src="./assets/a.png" srcset="./assets/a.png 1x, http://127.0.0.1:4297/a@2x.png 2x" alt="">' },
        { head: '', body: '<a href="https://0.0.0.0:8080/">x</a>' },
        { head: '', body: '<video poster="http://[::1]:3000/p.png"></video>' },
        { head: '', body: '<div style="background-image:url(\'http://localhost:4297/x.png\')"></div>' },
        { head: '<style data-page>.hero{background:url("http://[::1]:8080/a.png")}</style>', body: '<main class="hero"></main>' },
        { head: '', body: '<img src="https://cdn.example.com/__prototype-assets/tok/a.png" alt="">' },
        { head: '', body: '<img src="__prototype-assets/tok/a.png" alt="">' },
        { head: '', body: '<script>var u = "http://127.0.0.1:4297/x.png";</script>' },
      ];
      for (const fixture of fixtures) {
        const prepared = prepareAtomicPage(null, { projectId: 'prj_v2', html: wrapHtml(fixture), endpointKind: 'mobile' });
        assert.ok(
          prepared.report.errors.some((e) => e.ruleId === 'P2_NO_ABS_PROJECT_PATH'),
          `${fixture.head}${fixture.body}: ${JSON.stringify(prepared.report.errors)}`
        );
      }
      // Ordinary remote hosts, including ones that merely start with "localhost", stay allowed.
      for (const body of [
        '<img src="https://cdn.example.com/a.png" alt="">',
        '<img src="https://localhost-tools.example.com/a.png" alt="">',
        '<img src="https://127.example.com/a.png" alt="">',
      ]) {
        const prepared = prepareAtomicPage(null, { projectId: 'prj_v2', html: wrapHtml({ body }), endpointKind: 'mobile' });
        assert.ok(!prepared.report.errors.some((e) => e.ruleId === 'P2_NO_ABS_PROJECT_PATH'), body);
      }
    });

    it('rejects <meta http-equiv="refresh"> redirect (P2_NO_META_REFRESH)', () => {
      const html = wrapHtml({
        head: '<meta http-equiv="refresh" content="0;url=next.html">',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_META_REFRESH');
    });

    it('rejects !important in page CSS (P2_NO_IMPORTANT)', () => {
      const html = wrapHtml({
        head: '<style data-page>.cta { color: #ff0000 !important; }</style>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_IMPORTANT');
    });

    it('rejects !important in shared CSS on publishSharedAsset (P2_NO_IMPORTANT)', () => {
      const db = openFreshDb();
      try {
        seedProjectAndPages(db);
        const asset = createSharedAsset(db, {
          projectId: 'prj_v2',
          logicalPath: 'mobile/bad.css',
          endpointKind: 'mobile',
          kind: 'css',
          content: '.btn { background: #1677ff !important; }',
        });

        assert.throws(
          () => publishSharedAsset(db, asset.id, 'tester'),
          (err: unknown) => {
            assert.ok(err instanceof SharedAssetError);
            assert.equal(err.statusCode, 422);
            assert.equal(err.code, 'SHARED_ASSET_GATE_FAILED');
            assert.ok(err.issues?.some((i) => i.ruleId === 'P2_NO_IMPORTANT'));
            return true;
          }
        );
      } finally {
        db.close();
      }
    });

    it('rejects :root { --ui-primary: red } token override (P2_NO_ROOT_TOKEN_OVERRIDE)', () => {
      const html = wrapHtml({
        head: '<style data-page>:root { --ui-primary: red; }</style>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_NO_ROOT_TOKEN_OVERRIDE');
    });

    it('rejects duplicate view keys (P2_VIEW_CONTRACT)', () => {
      const html = wrapHtml({
        body: `
          <div data-view-outlet></div>
          <template data-view="main" data-default><section>View 1</section></template>
          <template data-view="main"><section>View 1 Duplicate</section></template>
        `,
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_VIEW_CONTRACT');
    });

    it('rejects duplicate DOM IDs inside a view (P2_VIEW_CONTRACT)', () => {
      const html = wrapHtml({
        body: `
          <div data-view-outlet></div>
          <template data-view="main" data-default>
            <button id="submit-btn">Save</button>
            <button id="submit-btn">Confirm</button>
          </template>
        `,
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_VIEW_CONTRACT');
    });

    it('rejects a second HTML file in package assets (P2_SINGLE_HTML)', () => {
      const html = wrapHtml({
        body: '<main>Primary</main>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        assets: {
          'assets/extra.html': new TextEncoder().encode('<html><body>Extra</body></html>'),
        },
        endpointKind: 'mobile',
      });
      assertRejectedWithRule(prepared.report, 'P2_SINGLE_HTML');
    });

    it('rejects miniprogram header missing --persim-capsule-inset (P2_CAPSULE_INSET)', () => {
      const html = wrapHtml({
        head: '<style data-page>.mp-header { height: 44px; padding: 0 16px; }</style>',
        body: '<header class="mp-header"><h1>Store</h1></header><main>Body</main>',
      });
      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html,
        endpointKind: 'miniprogram',
      });
      assertRejectedWithRule(prepared.report, 'P2_CAPSULE_INSET');
    });

    it('refuses commitAtomicPage with GateRejectedError when prepared page failed gate', () => {
      const db = openFreshDb();
      try {
        seedProjectAndPages(db);
        const prepared = prepareAtomicPage(db, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          html: wrapHtml({ head: '<meta http-equiv="refresh" content="1;url=a.html">' }),
          endpointKind: 'mobile',
        });
        assert.equal(prepared.ok, false);
        assert.throws(
          () =>
            commitAtomicPage(db, prepared, {
              projectId: 'prj_v2',
              pageId: 'pg_1',
              actor: 'tester',
              origin: 'editor',
            }),
          (err: unknown) => {
            assert.ok(err instanceof GateRejectedError);
            assert.equal(err.statusCode, 422);
            assert.equal(err.code, 'ATOMIC_GATE_REJECTED');
            return true;
          }
        );
      } finally {
        db.close();
      }
    });
  });

  describe('2. Deterministic sanitization before gate', () => {
    it('normalizes data-page-code="C-041-v5" to data-nav="page:c-041" and strips legacy mobile-clean style and viewport meta', () => {
      const rawHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <title>Sanitize Test</title>
  <style data-suria-mobile-clean>.legacy { display: none !important; }</style>
  <style data-page>.card { padding: 12px; }</style>
</head>
<body>
  <main>
    <button data-page-code="C-041-v5">Open Activity</button>
  </main>
</body>
</html>`;

      const prepared = prepareAtomicPage(null, {
        projectId: 'prj_v2',
        html: rawHtml,
        endpointKind: 'mobile',
      });

      assert.equal(prepared.ok, true, `Unexpected gate errors: ${JSON.stringify(prepared.report.errors)}`);
      assert.ok(
        prepared.sanitizedHtml.includes('data-nav="page:c-041"'),
        `Expected normalized data-nav="page:c-041", got:\n${prepared.sanitizedHtml}`
      );
      assert.ok(!prepared.sanitizedHtml.includes('data-page-code'), 'Legacy data-page-code must be removed');
      assert.ok(!prepared.sanitizedHtml.includes('data-suria-mobile-clean'), '<style data-suria-mobile-clean> must be stripped');
      assert.ok(!/name=["']viewport["']/i.test(prepared.sanitizedHtml), 'Viewport meta must be stripped');

      assert.ok(prepared.sanitizationActions.includes('stripped_viewport_meta'));
      assert.ok(prepared.sanitizationActions.includes('stripped_style_suria_mobile_clean'));
      assert.ok(prepared.sanitizationActions.includes('normalized_data_page_code:C-041-v5'));

      assert.equal(prepared.navRefs.length, 1);
      assert.equal(prepared.navRefs[0]!.kind, 'page');
      assert.equal(prepared.navRefs[0]!.targetPageKey, 'c-041');
    });
  });

  describe('3. End-to-end happy path (publish shared -> prepare -> commit -> idempotency -> rev 2 -> restorePrevious -> render)', () => {
    it('executes full atomic v2 write & render lifecycle cleanly', () => {
      const db = openFreshDb();
      try {
        seedProjectAndPages(db);

        // 1. Create, update draft, and publish a shared CSS asset (mobile/base.css)
        const shared = createSharedAsset(db, {
          projectId: 'prj_v2',
          logicalPath: 'mobile/base.css',
          endpointKind: 'mobile',
          kind: 'css',
          title: 'Mobile Base',
          content: '.m-card { padding: 8px; }',
        });
        saveSharedDraft(
          db,
          shared.id,
          '@layer project.shared { .m-card { border-radius: 12px; padding: 16px; } }'
        );
        const published = publishSharedAsset(db, shared.id, 'designer', { note: 'v1 base' });
        assert.equal(published.version, 1);

        // 2. Prepare clean <template data-view> page referencing persim:shared/mobile/base.css and data-nav="page:c-002"
        const makePageHtml = (heading: string) => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Home</title>
  <link rel="stylesheet" href="persim:shared/mobile/base.css">
  <style data-page>.hero { padding: 16px; }</style>
</head>
<body>
  <div data-view-outlet></div>
  <template data-view="main" data-view-title="Main" data-default>
    <section class="m-card hero">
      <h1>${heading}</h1>
      <button type="button" data-nav="page:c-002" data-nav-id="btn-detail">Go Detail</button>
      <button type="button" data-nav="view:empty">Show Empty</button>
    </section>
  </template>
  <template data-view="empty" data-view-title="Empty">
    <section class="m-card">
      <p>No items yet</p>
      <button type="button" data-nav="view:main">Back</button>
    </section>
  </template>
</body>
</html>`;

        const prep1 = prepareAtomicPage(db, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          html: makePageHtml('Home v1'),
          endpointKind: 'mobile',
        });
        assert.equal(prep1.ok, true, `Expected clean page to pass gate, errors: ${JSON.stringify(prep1.report.errors)}`);
        assert.equal(prep1.defaultView, 'main');
        assert.equal(prep1.views.length, 2);
        assert.equal(prep1.sharedRefs.length, 1);
        assert.equal(prep1.sharedRefs[0]!.logicalPath, 'mobile/base.css');

        // 3. Commit revision 1
        const commit1 = commitAtomicPage(db, prep1, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          expectedRevision: 0,
          expectedEpoch: 1,
          actor: 'alice',
          origin: 'editor',
        });
        assert.equal(commit1.unchanged, false);
        assert.equal(commit1.revision, 1);
        assert.equal(commit1.head.draft_package_id, commit1.packageId);
        assert.equal(commit1.head.previous_package_id, null);
        const navRows = listPackageNavRefs(db, commit1.packageId);
        assert.ok(navRows.some((r) => r.kind === 'page' && r.target_page_key === 'c-002'));

        // 4. Idempotent re-commit returns unchanged: true
        const commit1Again = commitAtomicPage(db, prep1, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          expectedRevision: 1,
          expectedEpoch: 1,
          actor: 'alice',
          origin: 'editor',
        });
        assert.equal(commit1Again.unchanged, true);
        assert.equal(commit1Again.revision, 1);
        assert.equal(commit1Again.packageId, commit1.packageId);

        // 5. Commit revision 2 (and verify CAS + epoch guards)
        const prep2 = prepareAtomicPage(db, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          html: makePageHtml('Home v2'),
          endpointKind: 'mobile',
        });
        assert.equal(prep2.ok, true);

        assert.throws(
          () =>
            commitAtomicPage(db, prep2, {
              projectId: 'prj_v2',
              pageId: 'pg_1',
              expectedRevision: 99,
              actor: 'alice',
              origin: 'editor',
            }),
          HeadConflictError
        );
        assert.throws(
          () =>
            commitAtomicPage(db, prep2, {
              projectId: 'prj_v2',
              pageId: 'pg_1',
              expectedRevision: 1,
              expectedEpoch: 2,
              actor: 'alice',
              origin: 'editor',
            }),
          EpochMismatchError
        );

        const commit2 = commitAtomicPage(db, prep2, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          expectedRevision: 1,
          expectedEpoch: 1,
          actor: 'bob',
          origin: 'editor',
        });
        assert.equal(commit2.unchanged, false);
        assert.equal(commit2.revision, 2);
        assert.notEqual(commit2.packageId, commit1.packageId);
        assert.equal(commit2.head.draft_package_id, commit2.packageId);
        assert.equal(commit2.head.previous_package_id, commit1.packageId);

        // 6. restorePrevious swaps draft <-> previous with revision: 3
        const restored = restorePrevious(db, 'pg_1', 2, 'alice');
        assert.equal(restored.revision, 3);
        assert.equal(restored.draftPackageId, commit1.packageId);
        assert.equal(restored.previousPackageId, commit2.packageId);
        assert.equal(restored.head.draft_package_id, commit1.packageId);
        assert.equal(restored.head.previous_package_id, commit2.packageId);

        // 7. renderAtomicDocument verifies CSS cascade layers, rewritten shared URL, and L4 runtime window.persim
        const rendered = renderAtomicDocument(db, {
          projectId: 'prj_v2',
          pageId: 'pg_1',
          packageId: restored.draftPackageId,
          mode: 'draft',
          frameId: 'frame-1',
        });

        assert.equal(rendered.viewKey, 'main');
        assert.equal(rendered.packageHash, commit1.packageHash);
        assert.ok(
          rendered.html.includes('@layer persim.reset, persim.tokens, persim.library, project.shared;'),
          'Rendered document must declare canonical @layer order'
        );
        assert.ok(
          rendered.html.includes('/api/projects/prj_v2/shared/1/mobile/base.css'),
          'Rendered document must rewrite persim:shared/mobile/base.css to versioned URL'
        );
        assert.ok(
          !rendered.html.includes('persim:shared/mobile/base.css'),
          'Raw persim:shared/* URI must not leak into rendered HTML'
        );
        assert.ok(
          rendered.html.includes('<script data-persim-runtime="l4">') &&
            rendered.html.includes('window.persim = persimApi;'),
          'Rendered document must inject L4 runtime exposing window.persim'
        );
        assert.ok(rendered.html.includes('Home v1'), 'Rendered document should reflect restored revision 1 content');
      } finally {
        db.close();
      }
    });
  });
});
