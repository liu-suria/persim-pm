import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

describe('Suria PM v2.6.0 Experience & Governance (Quick Spec, Special Specs, Review Inline Spec Edit & Link Scope)', () => {
  it('supports quick_spec docMode, specialSpecs in review-data, inline spec edit role gating (pm/admin only), and page_links requirementId', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'v26体验测试', slug: 'v26-test', publicDomain: 'v26.example.test' }
      });
      assert.equal(projRes.statusCode, 201);
      const projectId = projRes.json().id;

      // 1. Create a quick_spec requirement
      const reqRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '列表加筛选', docMode: 'quick_spec' }
      });
      assert.equal(reqRes.statusCode, 201);
      assert.equal(reqRes.json().docMode, 'quick_spec');
      const reqId = reqRes.json().id;

      // 2. Create page
      const pageRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: '订单列表' }
      });
      assert.equal(pageRes.statusCode, 201);
      const pageId = pageRes.json().id;

      // 3. Create special_spec
      const specRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/specs`,
        payload: {
          kind: 'special_spec',
          key: 'masking_display',
          label: '敏感信息脱敏规范',
          valueJson: JSON.stringify({ markdown: '手机号中间4位脱敏展示', enabled: true })
        }
      });
      assert.equal(specRes.statusCode, 201);

      // 4. Create PM member & Frontend member to test review-pages/:pageId/spec role gating
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: { scopeType: 'project', username: 'pm_u', displayName: '产品经理', role: 'pm', password: 'Password123!' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: { scopeType: 'project', username: 'fe_u', displayName: '前端开发', role: 'frontend', password: 'Password123!' }
      });

      const pmLogin = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: 'v26.example.test' },
        payload: { username: 'pm_u', password: 'Password123!' }
      });
      assert.equal(pmLogin.statusCode, 200);
      const pmCookie = String(Array.isArray(pmLogin.headers['set-cookie']) ? pmLogin.headers['set-cookie'][0] : pmLogin.headers['set-cookie']).split(';')[0];

      const feLogin = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: 'v26.example.test' },
        payload: { username: 'fe_u', password: 'Password123!' }
      });
      assert.equal(feLogin.statusCode, 200);
      const feCookie = String(Array.isArray(feLogin.headers['set-cookie']) ? feLogin.headers['set-cookie'][0] : feLogin.headers['set-cookie']).split(';')[0];

      // Frontend member MUST be rejected with 403
      const fePatch = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-pages/${pageId}/spec`,
        headers: { host: 'v26.example.test', cookie: feCookie },
        payload: { specMd: '非法修改' }
      });
      assert.equal(fePatch.statusCode, 403);

      // PM member MUST succeed with 200
      const pmPatch = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-pages/${pageId}/spec`,
        headers: { host: 'v26.example.test', cookie: pmCookie },
        payload: { specMd: '## 校验与文案\n- **空态**：暂无订单' }
      });
      assert.equal(pmPatch.statusCode, 200);
      assert.ok(pmPatch.json().specMd.includes('暂无订单'));

      // 5. Verify review-data returns docMode, specialSpecs, and updated specMd
      const rev = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data`,
        headers: { host: 'v26.example.test', cookie: pmCookie }
      });
      assert.equal(rev.statusCode, 200);
      const revData = rev.json();
      assert.equal(revData.requirements[0].docMode, 'quick_spec');
      // External review includes three public dimensions and one project special_spec.
      const projectSpecs = revData.specialSpecs.filter((s: { key: string }) => !s.key.startsWith('wb_'));
      assert.equal(projectSpecs.length, 1);
      assert.equal(projectSpecs[0].key, 'masking_display');
      assert.equal(revData.specialSpecs.length, 4);
      assert.ok(!revData.specialSpecs.some((s: { category: string }) => s.category === 'workflow_ai'));
      assert.ok(revData.pages[0].specMd.includes('暂无订单'));
    } finally {
      await app.close();
    }
  });
});
