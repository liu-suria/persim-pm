import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

describe('Suria PM v2.4.0 Unique Versioned Page Codes, Milestone Auto-Bump & Context Page Refs', () => {
  it('auto-allocates C-001-v1, bumps to v2 on re-confirm, bumps to v3 on clone, supports context refs & legacy search', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      // 1. Create project & endpoint with codePrefix 'C'
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: '星河服务管家测试', slug: 'demo-v24-test' }
      });
      assert.equal(projRes.statusCode, 201);
      const projectId = projRes.json().id;

      const epRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints`,
        payload: { name: '星河服务管家', code: 'user', kind: 'miniprogram', codePrefix: 'C' }
      });
      assert.equal(epRes.statusCode, 201);
      assert.equal(epRes.json().codePrefix, 'C');
      const epId = epRes.json().id;

      // 2. Create two requirements
      const r1 = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '一期基础', endpointId: epId }
      });
      const r2 = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '二期改版', endpointId: epId }
      });
      const req1Id = r1.json().id;
      const req2Id = r2.json().id;

      // 3. Create page without code -> auto-generates C-001-v1
      const p1Res = await app.inject({
        method: 'POST',
        url: `/api/requirements/${req1Id}/pages`,
        payload: {
          title: '首页',
          endpointId: epId,
          legacyCode: 'U-C00',
          initialHtml: '<html><body>Home v1</body></html>'
        }
      });
      assert.equal(p1Res.statusCode, 201);
      const p1 = p1Res.json();
      assert.equal(p1.code, 'C-001-v1');
      assert.equal(p1.baseCode, 'C-001');
      assert.equal(p1.versionNum, 1);
      assert.equal(p1.legacyCode, 'U-C00');

      // 4. First milestone confirm -> keeps C-001-v1
      const c1 = await app.inject({
        method: 'POST',
        url: `/api/milestones`,
        payload: { projectId, entityType: 'page_html', entityId: p1.id, label: 'v1', note: '首次定稿' }
      });
      assert.equal(c1.statusCode, 201);
      const afterC1 = await app.inject({ method: 'GET', url: `/api/requirements/${req1Id}/pages` });
      assert.equal(afterC1.json().pages[0].code, 'C-001-v1');

      // 5. Update draft & second milestone confirm -> auto-bumps to C-001-v2
      // v2.7.14: an unchanged draft would reuse v1, so the update must actually land (base revision).
      const baseRev = (await app.inject({ method: 'GET', url: `/api/drafts/page_html/${p1.id}` })).json().revision;
      const put2 = await app.inject({
        method: 'PUT',
        url: `/api/drafts/page_html/${p1.id}`,
        payload: { projectId, content: '<html><body>Home v2</body></html>', note: '调整Banner', expectedRevision: baseRev }
      });
      assert.equal(put2.statusCode, 200);
      const c2 = await app.inject({
        method: 'POST',
        url: `/api/milestones`,
        payload: { projectId, entityType: 'page_html', entityId: p1.id, label: 'v2', note: '二次定稿' }
      });
      assert.equal(c2.statusCode, 201);
      const afterC2 = await app.inject({ method: 'GET', url: `/api/requirements/${req1Id}/pages` });
      assert.equal(afterC2.json().pages[0].code, 'C-001-v2');
      assert.equal(afterC2.json().pages[0].versionNum, 2);

      // 6. Clone into req2 -> auto-bumps to C-001-v3 with changeRole = 'modified'
      const cloneRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${req2Id}/pages/clone`,
        payload: { sourcePageId: p1.id, changeNote: '二期新增优惠券入口' }
      });
      assert.equal(cloneRes.statusCode, 201);
      const p2 = cloneRes.json().page;
      assert.equal(p2.code, 'C-001-v3');
      assert.equal(p2.baseCode, 'C-001');
      assert.equal(p2.versionNum, 3);
      assert.equal(p2.changeRole, 'modified');
      assert.equal(p2.changeNote, '二期新增优惠券入口');

      // 7. Create a second page in req1 (C-002-v1) and reference it in req2 as context-only (无需开发)
      const pLoginRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${req1Id}/pages`,
        payload: { title: '登录注册', endpointId: epId }
      });
      assert.equal(pLoginRes.statusCode, 201);
      const pLogin = pLoginRes.json();
      assert.equal(pLogin.code, 'C-002-v1');

      const refAdd = await app.inject({
        method: 'POST',
        url: `/api/requirements/${req2Id}/page-refs`,
        payload: { pageId: pLogin.id, role: 'context', note: '未登录时弹出登录' }
      });
      assert.equal(refAdd.statusCode, 201);

      const refList = await app.inject({
        method: 'GET',
        url: `/api/requirements/${req2Id}/page-refs`
      });
      assert.equal(refList.statusCode, 200);
      assert.equal(refList.json().refs.length, 1);
      assert.equal(refList.json().refs[0].page.code, 'C-002-v1');

      // 8. Verify review-data returns requirementPageRefs, pageLinks, and new page fields
      const rev = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data`
      });
      assert.equal(rev.statusCode, 200);
      assert.equal(rev.json().requirementPageRefs.length, 1);
      assert.ok(Array.isArray(rev.json().pageLinks));

      // 9. Verify global search finds page by legacyCode 'U-C00' AND by 'C-001-v3'
      const searchLegacy = await app.inject({
        method: 'GET',
        url: `/api/search?q=U-C00&projectId=${projectId}`
      });
      assert.equal(searchLegacy.statusCode, 200);
      assert.ok(searchLegacy.json().pages.length >= 1);

      const searchNew = await app.inject({
        method: 'GET',
        url: `/api/search?q=C-001-v3&projectId=${projectId}`
      });
      assert.equal(searchNew.statusCode, 200);
      assert.equal(searchNew.json().pages[0].code, 'C-001-v3');
    } finally {
      await app.close();
    }
  });
});
