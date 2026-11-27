import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

type Node = {
  id: string;
  healthMode?: 'menu' | 'links';
  isOrphan: boolean;
  isDeadEnd: boolean;
  isUnfiled?: boolean;
};

/** v2.7.14 P2-9: 页面关系网巡检按终端类型区分，降低误报。 */
describe('v2.7.14 page-graph health check', () => {
  it('desktop pages use menu filing; mobile keeps island/dead-end except a requirement’s only page', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projectId = (
        await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '巡检降噪' } })
      ).json().id as string;

      const mkEndpoint = async (name: string, code: string, kind: string) => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/endpoints`,
          payload: { name, code, kind }
        });
        assert.equal(res.statusCode, 201);
        return res.json().id as string;
      };
      const desktopId = await mkEndpoint('运营后台', 'admin', 'desktop');
      const mobileId = await mkEndpoint('用户 App', 'app', 'mobile');

      const mkReq = async (title: string, endpointId: string) =>
        (
          await app.inject({
            method: 'POST',
            url: `/api/projects/${projectId}/requirements`,
            payload: { title, endpointId }
          })
        ).json().id as string;
      const mkPage = async (reqId: string, payload: Record<string, unknown>) => {
        const res = await app.inject({ method: 'POST', url: `/api/requirements/${reqId}/pages`, payload });
        assert.equal(res.statusCode, 201);
        return res.json().id as string;
      };

      // 桌面：一页有菜单路径，一页没有
      const deskReq = await mkReq('后台管理', desktopId);
      const filed = await mkPage(deskReq, { title: '订单列表', endpointId: desktopId, menuPath: '订单/订单列表' });
      const unfiled = await mkPage(deskReq, { title: '订单详情', endpointId: desktopId });

      // 移动：单页需求 + 双页需求（A→B）
      const singleReq = await mkReq('单页需求', mobileId);
      const single = await mkPage(singleReq, { title: '活动页', endpointId: mobileId });
      const flowReq = await mkReq('多页需求', mobileId);
      const a = await mkPage(flowReq, { title: '首页', endpointId: mobileId });
      const b = await mkPage(flowReq, { title: '详情', endpointId: mobileId });
      const link = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/page-links`,
        payload: { sourcePageId: a, targetPageId: b, linkType: 'same_end' }
      });
      assert.equal(link.statusCode, 201);

      const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/page-graph` });
      assert.equal(res.statusCode, 200);
      const body = res.json() as {
        nodes: Node[];
        health: {
          orphanCount: number;
          deadEndCount: number;
          unfiledCount: number;
          orphanPageIds: string[];
          deadEndPageIds: string[];
          unfiledPageIds: string[];
        };
      };
      const byId = new Map(body.nodes.map(n => [n.id, n]));

      // 桌面：不报孤岛/死胡同，只报未归档
      for (const id of [filed, unfiled]) {
        const n = byId.get(id)!;
        assert.equal(n.healthMode, 'menu');
        assert.equal(n.isOrphan, false);
        assert.equal(n.isDeadEnd, false);
      }
      assert.equal(byId.get(filed)!.isUnfiled, false);
      assert.equal(byId.get(unfiled)!.isUnfiled, true);
      assert.deepEqual(body.health.unfiledPageIds, [unfiled]);
      assert.equal(body.health.unfiledCount, 1);

      // 移动：单页需求的唯一页是孤岛但不是死胡同
      const s = byId.get(single)!;
      assert.equal(s.healthMode, 'links');
      assert.equal(s.isOrphan, true);
      assert.equal(s.isDeadEnd, false);
      assert.equal(s.isUnfiled, false);

      // 移动：A 无入口为孤岛，B 无出口为死胡同
      assert.equal(byId.get(a)!.isOrphan, true);
      assert.equal(byId.get(a)!.isDeadEnd, false);
      assert.equal(byId.get(b)!.isOrphan, false);
      assert.equal(byId.get(b)!.isDeadEnd, true);

      assert.deepEqual(new Set(body.health.orphanPageIds), new Set([single, a]));
      assert.deepEqual(body.health.deadEndPageIds, [b]);
      assert.equal(body.health.orphanCount, 2);
      assert.equal(body.health.deadEndCount, 1);
    } finally {
      await app.close();
    }
  });
});
