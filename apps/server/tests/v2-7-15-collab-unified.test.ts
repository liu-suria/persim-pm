import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';

describe('Suria PM v2.7.4 Unified AI Work Orders, Multi-Endpoints & Auto Requirement Prefix', () => {
  it('auto-infers existing project requirement prefix (e.g. GM-02 -> GM-03), supports multi-endpoints and read-only reference requirements/pages', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      // 1. Create project + 2 endpoints
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: '星河测试项目', company: '星河' },
      });
      assert.equal(projRes.statusCode, 201);
      const project = projRes.json();

      const ep1Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/endpoints`,
        payload: { code: 'mp', name: '小程序', kind: 'miniprogram' },
      });
      const ep2Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/endpoints`,
        payload: { code: 'admin', name: '管理后台', kind: 'desktop' },
      });
      const ep1 = ep1Res.json();
      const ep2 = ep2Res.json();

      // 2. Seed existing requirements with GM-01, GM-02
      const r1Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/requirements`,
        payload: { code: 'GM-01', title: '首页与商品浏览', endpointIds: [ep1.id] },
      });
      assert.equal(r1Res.statusCode, 201);
      const r1 = r1Res.json();

      const r2Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/requirements`,
        payload: { code: 'GM-02', title: '订单中心', endpointIds: [ep1.id, ep2.id] },
      });
      assert.equal(r2Res.statusCode, 201);
      const r2 = r2Res.json();
      assert.deepEqual(r2.endpointIds, [ep1.id, ep2.id]);

      const pgRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${r2.id}/pages`,
        payload: { title: '订单列表页', endpointId: ep1.id },
      });
      assert.equal(pgRes.statusCode, 201);
      const pg = pgRes.json();

      // 3. Create work order with newRequirement (no explicit code) + multi-endpoints + reference context
      const woRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/work-orders`,
        payload: {
          title: '售后退款协办',
          goal: '新增售后退款申请流程',
          requirementMode: 'new',
          newRequirement: {
            title: '售后退款申请',
            endpointIds: [ep1.id, ep2.id],
          },
          linkedRequirementIds: [r1.id, r2.id],
          linkedPageIds: [pg.id],
        },
      });
      assert.equal(woRes.statusCode, 201);
      const { workOrder } = woRes.json();
      assert.ok(workOrder.requirementId);
      assert.deepEqual(workOrder.linkedRequirementIds, [r1.id, r2.id]);
      assert.deepEqual(workOrder.linkedPageIds, [pg.id]);

      // 4. Verify new requirement auto-inherited GM-03 (NOT REQ-001!) and has 0 pages
      const newReqRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/requirements/${workOrder.requirementId}`,
      });
      assert.equal(newReqRes.statusCode, 200);
      const newReq = newReqRes.json();
      assert.equal(newReq.code, 'GM-03');
      assert.deepEqual(newReq.endpointIds, [ep1.id, ep2.id]);
      assert.equal(newReq.pages.length, 0);

      // 5. Verify brief includes reference context section
      const briefRes = await app.inject({
        method: 'GET',
        url: `/api/work-orders/${workOrder.id}/brief`,
      });
      assert.equal(briefRes.statusCode, 200);
      const briefData = briefRes.json();
      assert.ok(String(briefData.fullBrief).includes('GM-01'));
      assert.ok(String(briefData.fullBrief).includes('订单列表页'));

      // 6. Verify explicit project requirementCodePrefix overrides auto-inference
      await app.inject({
        method: 'PATCH',
        url: `/api/projects/${project.id}`,
        payload: { requirementCodePrefix: 'DEMO' },
      });
      const r4Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/requirements`,
        payload: { title: '会员积分体系' },
      });
      assert.equal(r4Res.statusCode, 201);
      assert.equal(r4Res.json().code, 'DEMO-01');

      // 7. Verify DELETE work order & DELETE requirement succeed even with Content-Type: application/json and empty body
      const delWoRes = await app.inject({
        method: 'DELETE',
        url: `/api/work-orders/${workOrder.id}`,
        headers: { 'content-type': 'application/json' },
      });
      assert.equal(delWoRes.statusCode, 200);
      assert.equal(delWoRes.json().ok, true);

      const delReqRes = await app.inject({
        method: 'DELETE',
        url: `/api/requirements/${r4Res.json().id}`,
        headers: { 'content-type': 'application/json' },
      });
      assert.equal(delReqRes.statusCode, 200);
      assert.equal(delReqRes.json().ok, true);
    } finally {
      await app.close();
    }
  });
});
