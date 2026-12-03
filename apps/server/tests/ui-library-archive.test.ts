import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

// ADR-025: deleting an endpoint archives its whole UI library on the server, in the same step.
it('a deleted endpoint\'s UI library is archived for 90 days and only admins and PMs can read it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-ula-'));
  const app = await createApp({ dbPath: join(dir, 'db.sqlite'), requireAuth: true, seedDemo: false });
  t.after(async () => { await app.close(); rmSync(dir, { force: true, recursive: true }); });
  const password = 'Only-for-local-tests-ula';
  const request = (method: HTTPMethods, url: string, payload: unknown, cookie: string) =>
    app.inject({ method, url, payload: payload as Record<string, unknown>, headers: { cookie, host: 'localhost' } });
  const ok = async (method: HTTPMethods, url: string, payload: unknown, cookie: string) => {
    const res = await request(method, url, payload, cookie);
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  };
  const login = async (url: string, username: string) => {
    const res = await request('POST', url, { username, password }, '');
    assert.ok(res.statusCode < 300, res.body);
    return [res.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_session='))!.split(';')[0]!;
  };
  const admin = await login('/api/auth/setup', 'admin');
  for (const [username, role] of [['pm1', 'pm'], ['designer1', 'designer']]) {
    await ok('POST', '/api/workbench-users', { username, password, role }, admin);
  }
  const pm = await login('/api/auth/login', 'pm1');
  const designer = await login('/api/auth/login', 'designer1');

  const project = (await ok('POST', '/api/projects', { name: 'Archive', slug: 'archive' }, admin)).id as string;
  const other = (await ok('POST', '/api/projects', { name: 'Other', slug: 'other' }, admin)).id as string;
  const base = '/api/projects/' + project;
  const ep = (await ok('POST', base + '/endpoints', { code: 'ADM', name: '运营后台', kind: 'desktop' }, admin)).id as string;
  const lib = `${base}/endpoints/${ep}/ui-library`;
  await ok('POST', lib, { templateId: 'tpl_o2o_admin' }, admin);
  await ok('POST', lib + '/publish', { expectedDraftToken: (await ok('GET', lib, undefined, admin)).draftToken }, admin);
  // Written after any browser export could have been taken, right before the delete.
  await ok('POST', lib + '/items', { kind: 'component', item: { code: 'admin.late', name: '最后一刻', html: '<div data-ui="admin.late"></div>' } }, admin);

  const deleted = await ok('DELETE', `${base}/endpoints/${ep}?withUiLibrary=archive`, undefined, pm);
  const archive = deleted.uiLibraryArchive;
  assert.equal(archive.endpointCode, 'ADM');
  assert.equal(archive.publishedVersion, 1);
  assert.ok(archive.itemCount > 0);
  assert.equal(Date.parse(archive.expiresAt) - Date.parse(archive.createdAt), 90 * 86_400_000);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM ui_libraries').get()!.n, 0, 'the library itself is gone');

  // Designers cannot read archives; PMs and admins can.
  assert.equal((await request('GET', base + '/ui-library-archives', undefined, designer)).statusCode, 403);
  const listed = await ok('GET', base + '/ui-library-archives', undefined, pm);
  assert.deepEqual(listed.archives.map((a: { id: string }) => a.id), [archive.id]);
  const download = await request('GET', `${base}/ui-library-archives/${archive.id}`, undefined, pm);
  assert.equal(download.statusCode, 200, download.body);
  assert.match(String(download.headers['content-disposition']), /ui-library-ADM-archive\.json/);
  const doc = download.json();
  assert.equal(doc.format, 'persim-ui-library-archive');
  assert.equal(doc.endpoint.code, 'ADM');
  assert.equal(doc.tables.ui_library_versions.length, 1);
  // Every column is kept, including the ones the export leaves out (publisher, publish time).
  assert.ok('published_by' in doc.tables.ui_library_versions[0] && 'published_at' in doc.tables.ui_library_versions[0]);
  assert.ok(doc.tables.ui_library_items.some((i: { code: string }) => i.code === 'admin.late'), 'the item written right before the delete is in the archive');
  const audit = app.db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action = 'ui_library_archive.downloaded' AND entity_id = ?").get(archive.id)!;
  assert.equal(audit.n, 1);

  // Another project's path never reaches this archive.
  assert.equal((await request('GET', `/api/projects/${other}/ui-library-archives/${archive.id}`, undefined, admin)).statusCode, 404);
  assert.deepEqual((await ok('GET', `/api/projects/${other}/ui-library-archives`, undefined, admin)).archives, []);

  // A stored snapshot that no longer parses is archived as stored, not dropped.
  const ep2 = (await ok('POST', base + '/endpoints', { code: 'APP', name: '小程序', kind: 'mobile' }, admin)).id as string;
  const lib2 = `${base}/endpoints/${ep2}/ui-library`;
  await ok('POST', lib2, { templateId: 'tpl_o2o_admin' }, admin);
  await ok('POST', lib2 + '/publish', { expectedDraftToken: (await ok('GET', lib2, undefined, admin)).draftToken }, admin);
  app.db.prepare("UPDATE ui_library_versions SET snapshot_json = '{broken' WHERE library_id IN (SELECT id FROM ui_libraries WHERE endpoint_id = ?)").run(ep2);
  const broken = (await ok('DELETE', `${base}/endpoints/${ep2}?withUiLibrary=archive`, undefined, admin)).uiLibraryArchive;
  const brokenDoc = (await request('GET', `${base}/ui-library-archives/${broken.id}`, undefined, admin)).json();
  assert.equal(brokenDoc.tables.ui_library_versions[0].snapshot_json, '{broken');

  // Stored text that is not valid UTF-8 (or starts with a byte-order mark) comes back byte for byte.
  const ep4 = (await ok('POST', base + '/endpoints', { code: 'BIN', name: '异常编码', kind: 'desktop' }, admin)).id as string;
  const lib4 = `${base}/endpoints/${ep4}/ui-library`;
  await ok('POST', lib4, { templateId: 'tpl_o2o_admin' }, admin);
  await ok('POST', lib4 + '/publish', { expectedDraftToken: (await ok('GET', lib4, undefined, admin)).draftToken }, admin);
  app.db.prepare("UPDATE ui_library_versions SET snapshot_json = CAST(x'7BFF7D' AS TEXT), note = CAST(x'EFBBBF6869' AS TEXT) WHERE library_id IN (SELECT id FROM ui_libraries WHERE endpoint_id = ?)").run(ep4);
  const odd = (await ok('DELETE', `${base}/endpoints/${ep4}?withUiLibrary=archive`, undefined, admin)).uiLibraryArchive;
  const oddDoc = (await request('GET', `${base}/ui-library-archives/${odd.id}`, undefined, admin)).json();
  assert.deepEqual(oddDoc.tables.ui_library_versions[0].snapshot_json, { $text_base64: Buffer.from([0x7b, 0xff, 0x7d]).toString('base64') });
  assert.equal(oddDoc.tables.ui_library_versions[0].note, '\uFEFFhi');

  // Many rows are archived in bounded batches (several gzip members) and still read back whole.
  const ep5 = (await ok('POST', base + '/endpoints', { code: 'BIG', name: '大量待补', kind: 'desktop' }, admin)).id as string;
  const now = new Date().toISOString();
  const addGap = app.db.prepare("INSERT INTO ui_library_gaps (id, project_id, endpoint_id, suggested_code, purpose, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  for (let i = 0; i < 20_000; i++) addGap.run(`gap_${i}`, project, ep5, `code.${i}`, 'x'.repeat(40), now, now);
  const big = (await ok('DELETE', `${base}/endpoints/${ep5}?withUiLibrary=archive`, undefined, admin)).uiLibraryArchive;
  assert.equal(big.gapCount, 20_000);
  assert.ok(big.sizeBytes > 2 * 1024 * 1024);
  const stored = app.db.prepare('SELECT payload_gz FROM ui_library_archives WHERE id = ?').get(big.id) as { payload_gz: Uint8Array };
  let members = 0;
  for (let i = 0; i + 1 < stored.payload_gz.length; i++) if (stored.payload_gz[i] === 0x1f && stored.payload_gz[i + 1] === 0x8b && stored.payload_gz[i + 2] === 8) members++;
  assert.ok(members >= 2, 'written in more than one batch');
  const bigDoc = (await request('GET', `${base}/ui-library-archives/${big.id}`, undefined, admin)).json();
  assert.equal(bigDoc.tables.ui_library_gaps.length, 20_000);
  assert.equal(bigDoc.tables.ui_library_gaps[19_999].suggested_code, 'code.19999');

  // Above the row cap the delete is refused and everything stays (the archive runs on the request thread).
  const ep6 = (await ok('POST', base + '/endpoints', { code: 'HUGE', name: '超量', kind: 'desktop' }, admin)).id as string;
  for (let i = 0; i < 20_001; i++) addGap.run(`huge_${i}`, project, ep6, `h.${i}`, 'x', now, now);
  const refused = await request('DELETE', `${base}/endpoints/${ep6}?withUiLibrary=archive`, undefined, admin);
  assert.equal(refused.statusCode, 413, refused.body);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM ui_library_gaps WHERE endpoint_id = ?').get(ep6)!.n, 20_001);
  assert.ok(app.db.prepare('SELECT 1 FROM endpoints WHERE id = ?').get(ep6));

  // An old endpoint whose code is stored as a blob still lists and downloads.
  const ep7 = (await ok('POST', base + '/endpoints', { code: 'BLB', name: '二进制编码', kind: 'desktop' }, admin)).id as string;
  addGap.run('blob_gap', project, ep7, 'b', 'x', now, now);
  app.db.prepare("UPDATE endpoints SET code = x'574542' WHERE id = ?").run(ep7);
  const blobArchive = (await ok('DELETE', `${base}/endpoints/${ep7}?withUiLibrary=archive`, undefined, admin)).uiLibraryArchive;
  assert.equal(blobArchive.endpointCode, 'WEB');
  const blobDownload = await request('GET', `${base}/ui-library-archives/${blobArchive.id}`, undefined, admin);
  assert.equal(blobDownload.statusCode, 200, blobDownload.body);
  assert.deepEqual(blobDownload.json().endpoint.code, { $blob_base64: Buffer.from('WEB').toString('base64') });

  // A server without archives would refuse withUiLibrary=archive; this one still archives the older '1'.
  const ep3 = (await ok('POST', base + '/endpoints', { code: 'OLD', name: '旧客户端', kind: 'desktop' }, admin)).id as string;
  await ok('POST', `${base}/endpoints/${ep3}/ui-library`, { templateId: 'tpl_o2o_admin' }, admin);
  assert.equal((await request('DELETE', `${base}/endpoints/${ep3}`, undefined, admin)).statusCode, 409, 'no confirmation, no delete');
  assert.ok((await ok('DELETE', `${base}/endpoints/${ep3}?withUiLibrary=1`, undefined, admin)).uiLibraryArchive);

  // An endpoint without a library leaves no archive.
  const plain = (await ok('POST', base + '/endpoints', { code: 'WEB', name: '官网', kind: 'desktop' }, admin)).id as string;
  assert.equal((await ok('DELETE', `${base}/endpoints/${plain}`, undefined, admin)).uiLibraryArchive, null);

  // Past its 90 days the archive is no longer listed or served, and is dropped.
  app.db.prepare('UPDATE ui_library_archives SET expires_at = ?').run('2000-01-01T00:00:00.000Z');
  assert.deepEqual((await ok('GET', base + '/ui-library-archives', undefined, admin)).archives, []);
  assert.equal((await request('GET', `${base}/ui-library-archives/${archive.id}`, undefined, admin)).statusCode, 404);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM ui_library_archives').get()!.n, 0);
});
