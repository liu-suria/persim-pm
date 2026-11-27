import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createId, nowIso } from '../src/utils/ids.js';

test('v1.0.2: Endpoint consistency (AppShell + Golden Pages + Lint + MCP scope)', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const now = nowIso();
    const projectId = createId('proj');
    const epId = createId('ep');
    const reqId = createId('req');
    const pageOkId = createId('pg');
    const pageBadId = createId('pg');

    app.db
      .prepare(`INSERT INTO projects (id, slug, name, status, created_at, updated_at) VALUES (?, 'ep-test', 'EP Test', 'active', ?, ?)`)
      .run(projectId, now, now);
    app.db
      .prepare(`INSERT INTO endpoints (id, project_id, code, name, kind, status, created_at) VALUES (?, ?, 'EP-ADMIN', '管理后台', 'web_admin', 'active', ?)`)
      .run(epId, projectId, now);
    app.db
      .prepare(`INSERT INTO requirements (id, project_id, code, title, status, created_at, updated_at) VALUES (?, ?, 'REQ-001', '工作台', 'draft', ?, ?)`)
      .run(reqId, projectId, now, now);
    app.db
      .prepare(`INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at) VALUES (?, ?, ?, ?, 'PG-001', '仪表盘', ?, ?)`)
      .run(pageOkId, projectId, reqId, epId, now, now);
    app.db
      .prepare(`INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at) VALUES (?, ?, ?, ?, 'PG-002', '孤立空白页', ?, ?)`)
      .run(pageBadId, projectId, reqId, epId, now, now);

    app.db
      .prepare(
        `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, updated_at)
         VALUES (?, ?, 'page_html', ?, 'current', '<html><body><aside>nav</aside><header>top</header><main>ok</main></body></html>', 'h1', ?)`
      )
      .run(createId('dr'), projectId, pageOkId, now);
    app.db
      .prepare(
        `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, updated_at)
         VALUES (?, ?, 'page_html', ?, 'current', '<html><body><div>no shell</div></body></html>', 'h2', ?)`
      )
      .run(createId('dr'), projectId, pageBadId, now);

    // 1. Update AppShell contract
    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/endpoints/${epId}/shell-contract`,
      payload: { variant: 'sidebar_top', fixedRegions: ['aside', 'header'], contentSlot: 'main', notes: 'Admin shell' },
    });
    assert.equal(putRes.statusCode, 200);
    assert.equal(putRes.json().shellContract.version, 2);

    // 2. Pin golden page
    const pinRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints/${epId}/golden-pages`,
      payload: { pageId: pageOkId, note: '标准仪表盘样式' },
    });
    assert.equal(pinRes.statusCode, 200);
    assert.equal(pinRes.json().goldenPages.length, 1);
    assert.equal(pinRes.json().goldenPages[0].code, 'PG-001');

    // 3. Structural lint
    const lintRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints/${epId}/consistency/lint`,
      payload: {},
    });
    assert.equal(lintRes.statusCode, 200);
    const lint = lintRes.json();
    assert.equal(lint.totalPages, 2);
    assert.equal(lint.passedCount, 1);
    assert.equal(lint.failedCount, 1);

    // 4. Unpin golden page
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/endpoints/${epId}/golden-pages/${pageOkId}`,
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().goldenPages.length, 0);

    // 5. Reject empty version manual generation (no leak of unrelated project drafts)
    const emptyVerId = createId('ver');
    app.db
      .prepare(`INSERT INTO project_versions (id, project_id, code, title, status, created_at, updated_at) VALUES (?, ?, 'v0.0', '空版本', 'planning', ?, ?)`)
      .run(emptyVerId, projectId, now, now);
    const emptyGenRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/versions/${emptyVerId}/manuals/generate`,
      payload: { audience: 'end_user' },
    });
    assert.equal(emptyGenRes.statusCode, 400);
  } finally {
    await app.close();
  }
});

test('v1.0.2: Unified Skills catalog, built-in L1 install & SKILL.md importer (single source of truth)', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const catRes = await app.inject({ method: 'GET', url: '/api/skills/catalog' });
    assert.equal(catRes.statusCode, 200);
    const cat = catRes.json();
    assert.equal(cat.catalogCount, 220);
    assert.ok(cat.bundledCount >= 14);

    // Install bundled L1 skill
    const instRes = await app.inject({ method: 'POST', url: '/api/skills/pm-critic/install-builtin', payload: {} });
    assert.equal(instRes.statusCode, 200);
    const inst = instRes.json();
    assert.equal(inst.slug, 'pm-critic');

    // Batch install all bundled MIT L1 skills
    const batchRes = await app.inject({ method: 'POST', url: '/api/skills/install-all-builtin', payload: {} });
    assert.equal(batchRes.statusCode, 200);
    assert.equal(batchRes.json().count, cat.bundledCount);

    // SSRF guard: non-GitHub URLs must be rejected with 400
    const ssrfRes = await app.inject({
      method: 'POST',
      url: '/api/skills/import-url',
      payload: { url: 'http://127.0.0.1:4200/api/health' },
    });
    assert.equal(ssrfRes.statusCode, 400);

    // Verify single source of truth in knowledge_rules + skill_metadata
    const rule = app.db.prepare('SELECT id, category, enabled FROM knowledge_rules WHERE id = ?').get(inst.ruleId) as {
      id: string;
      category: string;
      enabled: number;
    };
    assert.equal(rule.category, 'skill');
    assert.equal(rule.enabled, 1);

    // Import custom SKILL.md
    const md = `---\nname: custom-check\ndescription: Custom checklist\nstage: review\nlicense: MIT\ntags: qa, checklist\n---\n\n# Custom Check\n\nCheck edge cases.`;
    const impRes = await app.inject({ method: 'POST', url: '/api/skills/import-markdown', payload: { markdown: md } });
    assert.equal(impRes.statusCode, 201);
    assert.equal(impRes.json().slug, 'custom-check');

    // Oversized SKILL.md rejected
    const bigRes = await app.inject({
      method: 'POST',
      url: '/api/skills/import-markdown',
      payload: { markdown: 'x'.repeat(130 * 1024) },
    });
    assert.equal(bigRes.statusCode, 400);

    // v1.0.6: SSRF guards on scan-repo and import-repo-batch
    const badScan = await app.inject({
      method: 'POST',
      url: '/api/skills/scan-repo',
      payload: { url: 'http://169.254.169.254/latest/meta-data/' },
    });
    assert.equal(badScan.statusCode, 400);

    const badRepoBatch = await app.inject({
      method: 'POST',
      url: '/api/skills/import-repo-batch',
      payload: { items: [{ rawUrl: 'https://evil.example.com/SKILL.md', slug: 'evil' }] },
    });
    assert.equal(badRepoBatch.statusCode, 400);

    // v1.0.6: batch-install-remote preserves already-installed bundled skills
    const batchRemoteRes = await app.inject({
      method: 'POST',
      url: '/api/skills/batch-install-remote',
      payload: { slugs: ['pm-critic'], preserveExisting: true },
    });
    assert.equal(batchRemoteRes.statusCode, 200);
    assert.equal(batchRemoteRes.json().skippedCount, 1);

    // v1.0.6: import-zip with stored ZIP (valid CRC-32) containing 2 valid SKILL.md + 1 path traversal entry
    const crc32 = (buf: Buffer): number => {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) {
        c ^= buf[i]!;
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    const makeStoredZip = (entries: Array<{ name: string; data: string }>): Buffer => {
      const localParts: Buffer[] = [];
      const cdParts: Buffer[] = [];
      let offset = 0;
      for (const e of entries) {
        const nameBuf = Buffer.from(e.name, 'utf8');
        const dataBuf = Buffer.from(e.data, 'utf8');
        const crc = crc32(dataBuf);
        const lh = Buffer.alloc(30 + nameBuf.length);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0, 6);
        lh.writeUInt16LE(0, 8);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(dataBuf.length, 18);
        lh.writeUInt32LE(dataBuf.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(0, 28);
        nameBuf.copy(lh, 30);
        localParts.push(lh, dataBuf);

        const cd = Buffer.alloc(46 + nameBuf.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(dataBuf.length, 20);
        cd.writeUInt32LE(dataBuf.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        nameBuf.copy(cd, 46);
        cdParts.push(cd);
        offset += lh.length + dataBuf.length;
      }
      const cdBuf = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, cdBuf, eocd]);
    };

    const zipBuf = makeStoredZip([
      { name: 'skills/zip-alpha/SKILL.md', data: '---\nname: zip-alpha\nstage: prd\nlicense: MIT\n---\n# Zip Alpha\nBody A' },
      { name: 'skills/zip-beta/SKILL.md', data: '---\nname: zip-beta\nstage: review\nlicense: Apache-2.0\n---\n# Zip Beta\nBody B' },
      { name: '../evil/SKILL.md', data: '# Should be ignored by traversal filter' },
    ]);

    const zipRes = await app.inject({
      method: 'POST',
      url: '/api/skills/import-zip',
      payload: { filename: 'test-pack.zip', zipBase64: zipBuf.toString('base64') },
    });
    assert.equal(zipRes.statusCode, 201);
    const zipBody = zipRes.json();
    assert.equal(zipBody.installedCount, 2);
    assert.equal(zipBody.skippedCount, 0);

    // Re-importing same ZIP without overwrite skips both cleanly
    const zipDupRes = await app.inject({
      method: 'POST',
      url: '/api/skills/import-zip',
      payload: { filename: 'test-pack.zip', zipBase64: zipBuf.toString('base64'), overwrite: false },
    });
    assert.equal(zipDupRes.statusCode, 201);
    assert.equal(zipDupRes.json().installedCount, 0);
    assert.equal(zipDupRes.json().skippedCount, 2);
  } finally {
    await app.close();
  }
});

test('v1.0.2: Version Manuals generate (no-AI fallback), PATCH screenshot validation, and DELETE', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const now = nowIso();
    const projectId = createId('proj');
    const verId = createId('ver');
    const reqId = createId('req');
    const pageId = createId('pg');

    app.db
      .prepare(`INSERT INTO projects (id, slug, name, status, created_at, updated_at) VALUES (?, 'man-test', 'Manual Test', 'active', ?, ?)`)
      .run(projectId, now, now);
    app.db
      .prepare(`INSERT INTO project_versions (id, project_id, code, title, status, created_at, updated_at) VALUES (?, ?, 'v1.0', '首个版本', 'ready', ?, ?)`)
      .run(verId, projectId, now, now);
    app.db
      .prepare(`INSERT INTO requirements (id, project_id, code, title, summary, status, created_at, updated_at) VALUES (?, ?, 'REQ-001', '用户登录', '支持手机号与密码登录', 'confirmed', ?, ?)`)
      .run(reqId, projectId, now, now);
    app.db
      .prepare(`INSERT INTO project_version_requirements (version_id, requirement_id) VALUES (?, ?)`)
      .run(verId, reqId);
    app.db
      .prepare(`INSERT INTO pages (id, project_id, requirement_id, code, title, created_at, updated_at) VALUES (?, ?, ?, 'PG-001', '登录页', ?, ?)`)
      .run(pageId, projectId, reqId, now, now);

    // 1. Generate manual without AI key (deterministic structured skeleton)
    const genRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/versions/${verId}/manuals/generate`,
      payload: { audience: 'end_user' },
    });
    assert.equal(genRes.statusCode, 201);
    const manual = genRes.json();
    assert.equal(manual.chunks.length, 1);
    assert.equal(manual.chunks[0].pageId, pageId);

    // 2. Reject invalid screenshot data URL
    const badPatch = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/manuals/${manual.id}`,
      payload: {
        chunks: [{ ...manual.chunks[0], screenshotDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }],
      },
    });
    assert.equal(badPatch.statusCode, 400);

    // 3. Accept valid PNG data URL
    const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const okPatch = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/manuals/${manual.id}`,
      payload: {
        title: '用户登录操作手册',
        status: 'published',
        chunks: [{ ...manual.chunks[0], screenshotDataUrl: png1x1 }],
      },
    });
    assert.equal(okPatch.statusCode, 200);
    assert.equal(okPatch.json().status, 'published');
    assert.equal(okPatch.json().chunks[0].screenshotDataUrl, png1x1);

    // 4. Delete manual
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/manuals/${manual.id}`,
    });
    assert.equal(delRes.statusCode, 200);
  } finally {
    await app.close();
  }
});
