import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

describe('v1.2.11 storage enhancements: page_spec_revisions & FTS5 trigram search', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('archives previous page specs on edit, restores revisions safely, and serves FTS5/LIKE search', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'persim-storage-enh-'));
    tempDirs.push(dir);
    const app = await createApp({ dbPath: join(dir, 'test.sqlite'), requireAuth: false });

    try {
      const proj = (
        await app.inject({
          method: 'POST',
          url: '/api/projects',
          payload: { name: 'Storage Test', slug: 'storage-test' },
        })
      ).json();
      assert.ok(proj.id);

      const req = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${proj.id}/requirements`,
          payload: { code: 'REQ-001', title: '家庭维修履约' },
        })
      ).json();

      const page = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${req.id}/pages`,
          payload: {
            code: 'C-003-v1',
            title: '预约上门',
            menuPath: '家庭维修 · 报修下单',
            specMd: '## 校验与文案\n- **上门费说明**：检测报价确认前不产生维修费用，上门费 30 元。',
          },
        })
      ).json();
      assert.ok(page.id);

      // 1. FTS5 trigram search for 3+ char Chinese phrase
      const ftsRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${proj.id}/search?q=${encodeURIComponent('上门费')}`,
      });
      assert.equal(ftsRes.statusCode, 200);
      const ftsBody = ftsRes.json();
      assert.equal(ftsBody.engine, 'fts5');
      assert.equal(ftsBody.total, 1);
      assert.equal(ftsBody.items[0].pageId, page.id);
      assert.ok(ftsBody.items[0].snippet.includes('【上门费】'));

      // 2. Short 2-char Chinese query seamlessly falls back to LIKE
      const likeRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${proj.id}/search?q=${encodeURIComponent('预约')}`,
      });
      assert.equal(likeRes.statusCode, 200);
      const likeBody = likeRes.json();
      assert.equal(likeBody.engine, 'like');
      assert.equal(likeBody.total, 1);
      assert.equal(likeBody.items[0].pageId, page.id);

      // 3. Edit spec via workbench PATCH -> archives original spec in page_spec_revisions
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/pages/${page.id}`,
        payload: {
          specMd: '## 校验与文案\n- **质保说明**：完工验收后享 90 天电子质保。',
        },
      });
      assert.equal(patchRes.statusCode, 200);

      // FTS5 trigger updated index: old phrase gone, new phrase indexed
      const oldSearch = (
        await app.inject({
          method: 'GET',
          url: `/api/projects/${proj.id}/search?q=${encodeURIComponent('上门费')}`,
        })
      ).json();
      assert.equal(oldSearch.total, 0);

      const newSearch = (
        await app.inject({
          method: 'GET',
          url: `/api/projects/${proj.id}/search?q=${encodeURIComponent('电子质保')}`,
        })
      ).json();
      assert.equal(newSearch.engine, 'fts5');
      assert.equal(newSearch.total, 1);

      // 4. List spec revisions -> contains the archived v1 spec
      const revListRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${proj.id}/pages/${page.id}/spec-revisions`,
      });
      assert.equal(revListRes.statusCode, 200);
      const revList = revListRes.json();
      assert.equal(revList.revisions.length, 1);
      assert.ok(revList.revisions[0].specMd.includes('上门费 30 元'));

      // 5. Restore the previous revision -> restores v1 spec & archives v2 before restore
      const restoreRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/pages/${page.id}/spec-revisions/${revList.revisions[0].id}/restore`,
      });
      assert.equal(restoreRes.statusCode, 200);
      assert.ok(restoreRes.json().specMd.includes('上门费 30 元'));

      const afterRestoreList = (
        await app.inject({
          method: 'GET',
          url: `/api/projects/${proj.id}/pages/${page.id}/spec-revisions`,
        })
      ).json();
      assert.equal(afterRestoreList.revisions.length, 2);
      assert.ok(afterRestoreList.revisions[0].specMd.includes('90 天电子质保'));

      // FTS5 index automatically reflects the restored spec
      const restoredSearch = (
        await app.inject({
          method: 'GET',
          url: `/api/projects/${proj.id}/search?q=${encodeURIComponent('上门费')}`,
        })
      ).json();
      assert.equal(restoredSearch.total, 1);
    } finally {
      await app.close();
    }
  });
});
