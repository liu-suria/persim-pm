import { legacyPagePut } from './fixtures/legacy-bundle.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveMemberAllowedRequirementIds } from '../src/modules/project-config/permissions.js';
import { activeReviewSnapshot } from '../src/modules/review-access/snapshot-store.js';
import { createApp } from '../src/app.js';
import type { FastifyInstance, HTTPMethods } from 'fastify';

let app: FastifyInstance, root: string, project: string, req: string, a: string, b: string;
async function call(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  // This file is about old legacy pages: a legacy page draft "save" seeds old data (nothing writes it any more).
  const legacy = legacyPagePut(app.db, join(root, 'assets'), method, url, payload as Record<string, unknown> | undefined);
  if (legacy) return legacy;
  const r = await app.inject({ method, url, payload });
  assert.ok(r.statusCode < 300, r.statusCode + ' ' + url + ' ' + r.body.slice(0, 160));
  return r.headers['content-type']?.includes('application/json') ? r.json() : r.body;
}
const draft = async (id: string, content: string, type = 'page_html') => {
  const url = '/api/drafts/' + type + '/' + id;
  return call('PUT', url, { content, expectedRevision: (await call('GET', url)).revision });
};
const confirm = (id: string, type = 'page_html') =>
  call('POST', '/api/drafts/' + type + '/' + id + '/confirm', {});
const snap = (name: string) => {
  confirmReleaseFixture(app, project);
  return call('POST', '/api/projects/' + project + '/snapshots', { versionLabel: name, activate: true });
};
// v2.7.14: only submitted (待验收) orders can be accepted, so the helper hands the order over first.
const order = async (title: string) => {
  const created = await call('POST', '/api/projects/' + project + '/work-orders', {
    title,
    goal: title,
    requirementId: req,
    pageId: a
  });
  await call('POST', '/api/work-orders/' + created.workOrder.id + '/stage-action', { action: 'confirm_scope' });
  return call('POST', '/api/work-orders/' + created.workOrder.id + '/stage-action', { action: 'submit_review' });
};
const version = (id: string) =>
  app.db.prepare('SELECT confirmed_version FROM pages WHERE id=?').get(id)?.confirmed_version;
const drafts = (id: string) =>
  app.db.prepare('SELECT * FROM working_drafts WHERE entity_id=? ORDER BY slot').all(id);
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'suria-release-'));
  app = await createApp({ dbPath: join(root, 'state.sqlite'), requireAuth: false, logger: false });
  project = (await call('POST', '/api/projects', { slug: 'release-test', name: '回归' })).id;
  req = (await call('POST', '/api/projects/' + project + '/requirements', { title: '同一需求', code: 'R1' }))
    .id;
  const page = async (code: string) =>
    (
      await call('POST', '/api/requirements/' + req + '/pages', {
        title: code,
        code,
        entryFile: 'index.html'
      })
    ).id;
  a = await page('A');
  b = await page('B');
  await draft(b, '<main>B</main>');
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

it('serves the frozen PRD, entry, screen manifest, CSS, page script and image after A → B → A', async () => {
  const prefix = '/api/projects/' + project,
    render = prefix + '/review-pages/' + a;
  const assets = join(root, 'assets/release-test'),
    folder = join(assets, 'pages', a);
  mkdirSync(folder, { recursive: true });
  async function change(label: string) {
    writeFileSync(join(assets, 'style.css'), '/* style-' + label + ' */');
    writeFileSync(join(assets, 'picture.png'), Buffer.from('picture-' + label));
    await draft(a, '<link rel="stylesheet" href="../../style.css"><img src="../../picture.png"><main>home-' + label + '</main>');
    await draft(req, 'PRD-' + label, 'requirement_prd');
    writeFileSync(
      join(folder, 'entries.json'),
      JSON.stringify([{ code: 's', file: 'second.html', title: 'screen-' + label }])
    );
    writeFileSync(
      join(folder, 'second.html'),
      '<head></head><body><script src="app.js"></script>screen-' + label + '</body>'
    );
    writeFileSync(join(folder, 'app.js'), '// script-' + label);
  }
  await change('A');
  await confirm(a);
  await confirm(req, 'requirement_prd');
  const first = (await snap('A')).snapshot;
  await change('B');
  assert.match(await call('GET', render + '/render'), /home-A/);
  assert.equal(
    (await call('GET', prefix + '/review-requirements/' + req + '/content')).previewMarkdown,
    'PRD-A'
  );
  await confirm(a);
  await confirm(req, 'requirement_prd');
  await snap('B');
  assert.match(await call('GET', render + '/render?entry=second.html'), /screen-B/);
  await call('POST', prefix + '/snapshots/' + first.id + '/activate', {});
  const data = await call('GET', prefix + '/review-data');
  assert.equal(data.activeSnapshot.versionLabel, 'A');
  assert.equal(data.pages.find((p: { id: string }) => p.id === a).entries[0].title, 'screen-A');
  assert.equal(data.requirements[0].previewMarkdown, 'PRD-A');
  assert.match((await call('GET', render + '/content')).previewHtml, /home-A/);
  assert.match(await call('GET', render + '/render'), /home-A/);
  assert.match(await call('GET', render + '/render?entry=second.html'), /screen-A/);
  assert.equal(await call('GET', render + '/__review/' + first.id + '/app.js'), '// script-A');
  assert.equal(
    await call('GET', '/project-assets/release-test/__review/' + first.id + '/style.css'),
    '/* style-A */'
  );
  assert.equal(
    await call('GET', '/project-assets/release-test/__review/' + first.id + '/picture.png'),
    'picture-A'
  );
  assert.equal((await app.inject({ url: render + '/render?entry=missing.html' })).statusCode, 404);
});

for (const batch of [false, true])
  it(
    (batch ? 'batch' : 'single') +
      ' acceptance freezes only page A, preserves both B draft slots and its version',
    async () => {
      await draft(a, 'A1');
      await draft(b, 'B0');
      await confirm(b);
      await draft(b, 'B1');
      await draft(req, 'unrelated PRD', 'requirement_prd');
      const before = drafts(b),
        v = version(b),
        prd = drafts(req);
      const wo = (await order('只验收 A')).workOrder;
      const path = '/api/work-orders/' + wo.id;
      await call('POST', path + '/stage-action', { action: 'submit_review' });
      const scope = await call('GET', path + '/acceptance-scope');
      assert.deepEqual(
        scope.targets.map((t: { id: string }) => t.id),
        [a]
      );
      if (batch)
        await call('POST', '/api/projects/' + project + '/work-orders/batch-accept', {
          workOrderIds: [wo.id],
          revisions: { [wo.id]: scope.revision }
        });
      else await call('POST', path + '/accept', { revision: scope.revision });
      assert.equal(version(a), 1);
      assert.equal(version(b), v);
      assert.deepEqual(drafts(b), before);
      assert.deepEqual(drafts(req), prd);
      await call('POST', path + '/accept', {});
      assert.equal(version(a), 1);
    }
  );
it('rejects stale preview and rolls back acceptance when confirmation fails', async () => {
  await draft(a, 'first');
  const wo = (await order('只验收 A')).workOrder;
  const path = '/api/work-orders/' + wo.id;
  const scope = await call('GET', path + '/acceptance-scope');
  await draft(a, 'changed');
  assert.equal(
    (await app.inject({ method: 'POST', url: path + '/accept', payload: { revision: scope.revision } }))
      .statusCode,
    409
  );
  app.db.exec(
    "CREATE TRIGGER simulated_failure BEFORE INSERT ON milestones BEGIN SELECT RAISE(ABORT,'test rollback'); END"
  );
  assert.ok((await app.inject({ method: 'POST', url: path + '/accept', payload: {} })).statusCode >= 400);
  assert.equal(version(a), 0);
  assert.equal(app.db.prepare('SELECT status FROM work_orders WHERE id=?').get(wo.id)?.status, wo.status);
});
it('honors batch acceptance with milestone confirmation disabled', async () => {
  await draft(a, 'A');
  const wo = (await order('验收状态')).workOrder;
  await call('POST', '/api/projects/' + project + '/work-orders/batch-accept', {
    workOrderIds: [wo.id],
    confirmMilestones: false
  });
  assert.equal(version(a), 0);
});

it('keeps same-code pages and manifests independent across requirements and rejects a mismatched MCP write', async () => {
  const second = (
    await call('POST', '/api/projects/' + project + '/requirements', { code: 'R2', title: '独立改版' })
  ).id;
  const next = (
    await call('POST', '/api/requirements/' + second + '/pages', {
      title: '改版 A',
      code: 'A',
      entryFile: 'index.html'
    })
  ).id;
  assert.notEqual(a, next);
  for (const [id, marker] of [
    [a, 'old'],
    [next, 'new']
  ]) {
    await draft(id, marker);
    const dir = join(root, 'assets/release-test/pages', id);
    writeFileSync(
      join(dir, 'entries.json'),
      JSON.stringify([{ code: marker, file: 'screen-1.html', title: marker }])
    );
    writeFileSync(join(dir, 'screen-1.html'), '<body>' + marker + '-screen</body>');
  }
  const token = (
    await call('POST', '/api/projects/' + project + '/dev-tokens', { label: 'QA', track: 'product' })
  ).token;
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { authorization: 'Bearer ' + token },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'create_or_update_page',
        arguments: {
          projectId: project,
          requirementId: second,
          pageId: a,
          title: '错误覆盖',
          htmlContent: 'wrong'
        }
      }
    }
  });
  assert.equal(res.json().result.isError, true);
  await snap('范围验收');
  const prefix = '/api/projects/' + project + '/review-pages/';
  assert.match(await call('GET', prefix + a + '/render?entry=screen-1.html'), /old-screen/);
  assert.match(await call('GET', prefix + next + '/render?entry=screen-1.html'), /new-screen/);
  assert.equal(drafts(a)[0].content, 'old');
  assert.throws(() => app.db.prepare('UPDATE pages SET requirement_id=? WHERE id=?').run(second, a));
});

it('aborts an incomplete candidate without deactivating A', async () => {
  await draft(a, 'stable A');
  await snap('A');
  writeFileSync(
    join(root, 'assets/release-test/pages', a, 'entries.json'),
    JSON.stringify([{ file: 'missing.html' }])
  );
  const res = await app.inject({
    method: 'POST',
    url: '/api/projects/' + project + '/snapshots',
    payload: { versionLabel: 'incomplete', activate: true }
  });
  assert.ok(res.statusCode >= 400);
  assert.equal(
    (await call('GET', '/api/projects/' + project + '/review-data?lite=1')).activeSnapshot.versionLabel,
    'A'
  );
  assert.match(await call('GET', '/api/projects/' + project + '/review-pages/' + a + '/render'), /stable A/);
});

it('keeps candidate B private until activation and serves A’s original isolated resources after deletion and rollback', async () => {
  const prefix = '/api/projects/' + project;
  const render = prefix + '/review-pages/' + a + '/render';
  const folder = join(root, 'assets/release-test/pages', a);
  await draft(a, 'main A');
  await draft(req, 'PRD-A', 'requirement_prd');
  writeFileSync(
    join(folder, 'entries.json'),
    JSON.stringify([{ code: 'A2', file: 'second.html', title: 'A2' }])
  );
  writeFileSync(
    join(folder, 'second.html'),
    '<link rel="stylesheet" href="../../shared.css"><main id="A2">原型 A 子屏</main><script src="local.js"></script>'
  );
  writeFileSync(join(folder, 'local.js'), '// A local');
  writeFileSync(join(root, 'assets/release-test', 'shared.css'), '/* A shared */');
  await call('POST', prefix + '/versions', { code: 'V-A', title: 'A 版本', requirementIds: [req] });
  const first = (await snap('A')).snapshot;
  const ascope = activeReviewSnapshot(app.db, project)!.manifest.catalog!;
  assert.deepEqual(
    [...resolveMemberAllowedRequirementIds(app.db, project, 'version', ['V-A'], ascope)!],
    [req]
  );
  const rootFor = async () => new URL((await call('GET', render + '?bootstrap=1')).assetRoot).pathname;
  const aAssets = await rootFor();
  assert.equal(await call('GET', aAssets + 'page/local.js'), '// A local');
  await draft(a, 'main B');
  await confirm(a);
  writeFileSync(join(folder, 'second.html'), '<link rel="stylesheet" href="../../shared.css"><main>B2</main>');
  writeFileSync(join(folder, 'local.js'), '// B local');
  writeFileSync(join(root, 'assets/release-test', 'shared.css'), '/* B shared */');
  const laterReq = (await call('POST', prefix + '/requirements', { code: 'REQ-NEW', title: '后续需求' })).id;
  const later = (
    await call('POST', '/api/requirements/' + laterReq + '/pages', { code: 'NEW', title: '仅 B 存在' })
  ).id;
  await draft(later, 'B only');
  await confirm(later);
  confirmReleaseFixture(app, project);
  const second = (await call('POST', prefix + '/snapshots', { versionLabel: 'B', activate: false })).snapshot;
  const dataA = await call('GET', prefix + '/review-data?lite=1');
  assert.equal(dataA.activeSnapshot.id, first.id);
  assert.ok(!dataA.pages.some((p: { id: string }) => p.id === later));
  assert.ok(
    !dataA.milestones.some(
      (m: { entityId: string; version: number }) =>
        m.entityId === later || (m.entityId === a && m.version > 1)
    )
  );
  await call('POST', prefix + '/snapshots/' + second.id + '/activate', {});
  assert.ok(
    (await call('GET', prefix + '/review-data?lite=1')).pages.some((p: { id: string }) => p.id === later)
  );
  assert.equal((await app.inject({ url: aAssets + 'page/local.js' })).statusCode, 409);
  const bAssets = await rootFor();
  assert.equal(await call('GET', bAssets + 'shared/shared.css'), '/* B shared */');
  assert.match(await call('GET', render + '?entry=second.html'), /B2/);
  await call('DELETE', '/api/requirements/' + req);
  await call('POST', prefix + '/snapshots/' + first.id + '/activate', {});
  assert.deepEqual(
    [...resolveMemberAllowedRequirementIds(app.db, project, 'requirement', ['R1'], ascope)!],
    [req]
  );
  assert.deepEqual(
    [...resolveMemberAllowedRequirementIds(app.db, project, 'version', ['V-A'], ascope)!],
    [req]
  );
  assert.deepEqual(
    [...resolveMemberAllowedRequirementIds(app.db, project, 'version', ['V-WRONG'], ascope)!],
    []
  );
  assert.equal(await call('GET', (await rootFor()) + 'page/local.js'), '// A local');
  assert.equal(await call('GET', (await rootFor()) + 'shared/shared.css'), '/* A shared */');
  assert.equal((await app.inject({ url: bAssets + 'page/local.js' })).statusCode, 409);
  assert.match(await call('GET', render + '?entry=second.html'), /原型 A 子屏/);
  assert.equal(
    (await call('GET', prefix + '/review-requirements/' + req + '/content')).previewMarkdown,
    'PRD-A'
  );
  assert.equal((await app.inject({ url: prefix + '/review-pages/' + later + '/render' })).statusCode, 404);
  const other = (await call('POST', '/api/projects', { slug: 'release-other', name: '另一个样例' })).id;
  assert.equal(
    (await app.inject({ url: '/api/projects/' + other + '/review-pages/' + a + '/render?bootstrap=1' }))
      .statusCode,
    404
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/projects/' + other + '/snapshots/' + first.id + '/activate',
        payload: {}
      })
    ).statusCode,
    404
  );
});

it('stage acceptance uses the scoped revision and leaves both B slots intact across failure and retry', async () => {
  await draft(a, 'page-A');
  await draft(b, 'B-previous');
  await confirm(b);
  await draft(b, 'B-current');
  const wo = (await order('仅 A 的阶段验收')).workOrder;
  const path = '/api/work-orders/' + wo.id;
  const scope = await call('GET', path + '/acceptance-scope');
  const before = drafts(b);
  // A same-main-HTML page bundle update still creates a new draft revision.
  await draft(a, 'page-A');
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: path + '/stage-action',
        payload: { action: 'accept', revision: scope.revision }
      })
    ).statusCode,
    409
  );
  const fresh = await call('GET', path + '/acceptance-scope');
  app.db.exec(
    "CREATE TRIGGER stage_fault BEFORE INSERT ON milestones BEGIN SELECT RAISE(ABORT,'test stage rollback'); END"
  );
  assert.ok(
    (
      await app.inject({
        method: 'POST',
        url: path + '/stage-action',
        payload: { action: 'accept', revision: fresh.revision }
      })
    ).statusCode >= 400
  );
  assert.equal(version(a), 0);
  assert.equal(version(b), 1);
  assert.deepEqual(drafts(b), before);
  assert.equal((await call('GET', path)).workOrder.status, wo.status);
  app.db.exec('DROP TRIGGER stage_fault');
  await call('POST', path + '/stage-action', { action: 'accept', revision: fresh.revision });
  assert.equal(version(a), 1);
  assert.equal(version(b), 1);
  assert.deepEqual(drafts(b), before);
});

it('batch acceptance rolls back earlier orders when a later milestone fails, including annotations and audit state', async () => {
  await draft(a, 'A');
  await draft(b, 'B');
  const wa = (await order('first')).workOrder;
  const wb = (
    await call('POST', '/api/projects/' + project + '/work-orders', {
      title: 'second',
      pageId: b,
      requirementId: req
    })
  ).workOrder;
  app.db.prepare("UPDATE work_orders SET updated_at='2026-11-25' WHERE id=?").run(wa.id);
  app.db
    .prepare(
      "INSERT INTO annotations(id,project_id,work_order_id,target_type,page_id,category,x_pct,y_pct,content,status,author_name,author_role,created_at,updated_at) VALUES('batch-qa',?,?,'page',?,'general',10,10,'示例','open','QA','pm','2026-11-23','2026-11-23')"
    )
    .run(project, wa.id, a);
  app.db.exec(
    "CREATE TRIGGER batch_fault BEFORE INSERT ON milestones WHEN NEW.entity_id='" +
      b +
      "' BEGIN SELECT RAISE(ABORT,'test batch rollback'); END"
  );
  const res = await app.inject({
    method: 'POST',
    url: '/api/projects/' + project + '/work-orders/batch-accept',
    payload: { workOrderIds: [wa.id, wb.id] }
  });
  assert.ok(res.statusCode >= 400);
  assert.equal(version(a), 0);
  assert.equal(version(b), 0);
  assert.equal(app.db.prepare("SELECT status FROM annotations WHERE id='batch-qa'").get()?.status, 'open');
  assert.equal(
    app.db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='work_order.accepted'").get()?.n,
    0
  );
  assert.equal(app.db.prepare('SELECT status FROM work_orders WHERE id=?').get(wa.id)?.status, wa.status);
});

it('reports a sub-screen-only change and a shared-asset-only change before and after freezing', async () => {
  const folder = join(root, 'assets/release-test/pages', a);
  const css = join(root, 'assets/release-test', 'theme.css');
  writeFileSync(css, '/* unchanged */');
  await draft(a, '<link rel="stylesheet" href="../../theme.css">same entry');
  writeFileSync(join(folder, 'second.html'), '<p>old sub-screen</p>');
  writeFileSync(join(folder, 'entries.json'), JSON.stringify([{ file: 'second.html', title: 'second' }]));
  await snap('A');
  const url = '/api/projects/' + project + '/snapshots/changelog-suggestions';
  assert.equal((await call('GET', url)).diff.changedPages.length, 0);
  writeFileSync(join(folder, 'second.html'), '<p>new sub-screen</p>');
  writeFileSync(css, '/* changed shared theme */');
  await confirm(a);
  const preview = await call('GET', url);
  assert.ok(preview.diff.sharedAssetsChanged);
  assert.deepEqual(
    preview.diff.changedPages.map((p: { id: string }) => p.id),
    [a]
  );
  const published = await snap('B');
  assert.deepEqual(published.snapshot.diffSummary.changedPages, preview.diff.changedPages);
  assert.equal(published.snapshot.diffSummary.sharedAssetsChanged, true);
  const unchanged = await call('GET', url);
  assert.deepEqual(unchanged.diff.changedPages, []);
  assert.equal(unchanged.diff.sharedAssetsChanged, false);
});

it('freezes scoped acceptance at candidate creation, previews criteria-only changes and preserves historical exports', async () => {
  const prefix = '/api/projects/' + project;
  const ac = prefix + '/requirements/' + req + '/acceptance-items';
  const pack = prefix + '/export/spec-pack?requirementId=' + req;
  const extra = (await call('POST', prefix + '/requirements', { title: '其他需求', code: 'R2' })).id;
  const criteria = await call('POST', ac, { title: '签收 <A>', givenText: '离线', whenText: '扫码', thenText: '保留签名' });
  await call('POST', prefix + '/requirements/' + extra + '/acceptance-items', { title: '仅供其他需求' });
  assert.doesNotMatch(await call('GET', pack), /保留签名/);
  confirmReleaseFixture(app, project);
  const publish = async (versionLabel: string, activate: boolean) =>
    (await call('POST', prefix + '/snapshots', { versionLabel, activate })).snapshot;
  const first = await publish('A', false);
  const rev = () => Number(app.db.prepare('SELECT review_rev FROM projects WHERE id=?').get(project)?.review_rev);
  const beforeEdit = rev();
  await call('PATCH', ac + '/' + criteria.id, { title: '签收 B', status: 'passed' });
  assert.ok(rev() > beforeEdit);
  await call('POST', prefix + '/snapshots/' + first.id + '/activate', {});
  const html = await call('GET', pack + '&expectedSnapshot=' + first.id);
  assert.match(html, /签收 &lt;A&gt;/);
  assert.match(html, /离线.*扫码.*保留签名/s);
  assert.doesNotMatch(html, /仅供其他需求|签收 B/);
  const preview = await call('GET', prefix + '/snapshots/changelog-suggestions');
  assert.deepEqual(preview.diff.changedRequirements.map((r: { id: string }) => r.id), [req]);
  const second = await publish('B', true);
  assert.deepEqual(second.diffSummary.changedRequirements, preview.diff.changedRequirements);
  assert.equal((await app.inject({ url: pack + '&expectedSnapshot=' + first.id })).statusCode, 409);
  assert.match(await call('GET', pack), /签收 B<\/strong> · 已通过/);
  assert.match(await call('GET', pack + '&archivedSnapshot=' + first.id), /签收 &lt;A&gt;/);
  assert.equal(activeReviewSnapshot(app.db, project)?.id, second.id);
  await call('DELETE', ac + '/' + criteria.id);
  assert.match(await call('GET', pack), /签收 B/);
  await call('POST', prefix + '/snapshots/' + first.id + '/activate', {});
  assert.match(await call('GET', pack), /签收 &lt;A&gt;/);
  // Pre-feature snapshots have no fingerprint and must never acquire later working criteria.
  app.db.prepare("UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,'$.requirements[0].acceptanceHash','$.requirements[1].acceptanceHash') WHERE id=?").run(first.id);
  assert.match(await call('GET', pack), /当时未记录/);
  app.db.prepare("UPDATE review_snapshots SET manifest_json='{}' WHERE id=?").run(first.id);
  assert.match(await call('GET', pack), /暂无需求条目/);
});

it('shows only published requirement content and currently eligible audiences, independently of planning and rollouts', async () => {
  const base = '/api/projects/' + project;
  const outcome = base + '/requirements/' + req + '/outcome';
  assert.equal((await call('GET', outcome)).reviewPublication, null);
  await draft(a, '<main>prototype only</main>');
  await confirm(a);
  const published = (await call('POST', base + '/snapshots', {versionLabel:'P', activate:true, acknowledgeUnconfirmed:true})).snapshot;
  await call('POST', base + '/guest-links', {label:'试点门店',scopeType:'requirement',scopeIds:[req]});
  await call('POST', base + '/guest-links', {label:'已关闭',scopeType:'project'});
  app.db.prepare("UPDATE guest_links SET revoked_at='2020-01-01' WHERE label='已关闭'").run();
  app.db.prepare("UPDATE guest_links SET scope_type='obsolete',revoked_at=NULL WHERE label='已关闭'").run();
  await call('POST', base + '/members', { username:'reader', displayName:'试点审核人', password:'Read-only-2026', role:'customer', scopeType:'project' });
  const result = await call('GET', outcome);
  assert.deepEqual(result.reviewPublication.audience.members, [{ name:'试点审核人', prd:false }]);
  app.db.prepare("UPDATE project_members SET role='retired_role' WHERE project_id=?").run(project);
  assert.deepEqual((await call('GET', outcome)).reviewPublication.audience.members, []);
  assert.equal(result.reviewPublication.id, published.id);
  assert.equal(result.reviewPublication.includesPrd, false);
  assert.equal(result.reviewPublication.pageCount, 1);
  assert.deepEqual(result.reviewPublication.audience.guestLinks, ['试点门店']);
  assert.deepEqual(result.rolloutChoices, []);
  const outside = (await call('POST', base + '/requirements', { title: '快照后新增' })).id;
  assert.equal((await call('GET', base + '/requirements/' + outside + '/outcome')).reviewPublication, null);
  await snap('P+PRD');
  assert.equal((await call('GET', outcome)).reviewPublication.includesPrd, true);
  await call('PATCH', base, { status:'archived' });
  assert.equal((await call('GET', outcome)).reviewPublication, null);
});
