import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { nowIso } from '../src/utils/ids.js';

describe('Flow Canvas 2.0: migration, multi-level legacy edge projection & canvas persistence', () => {
  it('applies idempotent migration, projects legacy multi-level branches (M-007 -> M-012 -> M-015), persists DAG canvas & resets positions', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      await app.ready();

      // 1. Migration idempotency check
      runSchemaMigrations(app.db);
      const edgeTable = app.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='requirement_flow_edges'")
        .get() as { name: string } | undefined;
      assert.equal(edgeTable?.name, 'requirement_flow_edges');

      // 2. Create project, endpoint, requirement, and 4 pages (M-007, M-008, M-012, M-015)
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Flow Canvas 2 Demo', slug: 'flow-canvas-2-demo' }
      });
      assert.equal(projRes.statusCode, 201, projRes.body);
      const projectId = projRes.json().id as string;

      const epRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints`,
        payload: { name: '移动端', code: 'mobile', kind: 'mobile', codePrefix: 'M' }
      });
      assert.equal(epRes.statusCode, 201, epRes.body);
      const endpointId = epRes.json().id as string;

      const reqRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { code: 'REQ-001', title: '实名核验与风控流程', endpointId }
      });
      assert.equal(reqRes.statusCode, 201, reqRes.body);
      const requirementId = reqRes.json().id as string;

      const createPage = async (code: string, title: string, specMd: string) => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/requirements/${requirementId}/pages`,
          payload: { code, title, endpointId, html: `<div>${title}</div>`, specMd }
        });
        assert.equal(res.statusCode, 201, res.body);
        return res.json().id as string;
      };

      const p007 = await createPage(
        'M-007',
        '订单确认页',
        '## 交互规则\n- 提交前校验实名认证状态\n- 未实名用户进入人工核验分支'
      );
      const p008 = await createPage('M-008', '支付成功页', '- 展示订单号与回执\n- 支持返回首页');
      const p012 = await createPage('M-012', '实名认证弹窗', '- 仅支持二代身份证拍照\n- 失败可转人工复核');
      const p015 = await createPage('M-015', '人工复核提交页', '- 填写申诉理由并上传凭证');

      // 3. Create flow with root nodes M-007 -> M-008 and first-level branch M-012 under M-007
      const flowRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements/${requirementId}/flows`,
        payload: {
          title: '下单支付主流程',
          endpointId,
          nodes: [
            {
              id: 'node-m007',
              pageId: p007,
              nodeRole: 'modified',
              triggerLabel: '',
              sortOrder: 0,
              branches: [
                {
                  id: 'node-m012',
                  pageId: p012,
                  nodeRole: 'new',
                  triggerLabel: '未实名触发',
                  sortOrder: 0
                }
              ]
            },
            {
              id: 'node-m008',
              pageId: p008,
              nodeRole: 'reused',
              triggerLabel: '实名通过',
              sortOrder: 1
            }
          ]
        }
      });
      assert.equal(flowRes.statusCode, 201, flowRes.body);
      const flowId = flowRes.json().flow.id as string;
      const boardRev = () => (app.db.prepare('SELECT updated_at FROM requirement_flows WHERE id = ?').get(flowId) as { updated_at: string }).updated_at;

      // Insert a 2nd-level child node M-015 under M-012 directly in DB to simulate multi-level parent_node_id hierarchy
      const ts = nowIso();
      app.db
        .prepare(
          `INSERT INTO requirement_flow_nodes
             (id, flow_id, page_id, parent_node_id, node_role, trigger_label, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run('node-m015', flowId, p015, 'node-m012', 'new', '认证失败转人工', 0, ts, ts);

      // 4. Verify backward-compatible virtual edge projection & multi-level nested branches
      const listRes1 = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/flows`
      });
      assert.equal(listRes1.statusCode, 200);
      const legacyFlow = listRes1.json().flows.find((f: { id: string }) => f.id === flowId);
      assert.ok(legacyFlow, 'flow should be returned');
      assert.equal(legacyFlow.layoutDirection, 'horizontal');

      // Multi-level nesting: M-007 -> M-012 -> M-015
      const node007 = legacyFlow.nodes.find((n: { id: string }) => n.id === 'node-m007');
      assert.equal(node007.branches.length, 1);
      assert.equal(node007.branches[0].id, 'node-m012');
      assert.equal(node007.branches[0].branches.length, 1);
      assert.equal(node007.branches[0].branches[0].id, 'node-m015');
      assert.ok(Array.isArray(node007.page.specBullets) && node007.page.specBullets.length >= 2);

      // Virtual edges synthesized when requirement_flow_edges is empty
      assert.equal(legacyFlow.edges.length, 3);
      assert.ok(
        legacyFlow.edges.some(
          (e: { sourceNodeId: string; targetNodeId: string; edgeType: string }) =>
            e.sourceNodeId === 'node-m007' && e.targetNodeId === 'node-m008' && e.edgeType === 'main'
        )
      );
      assert.ok(
        legacyFlow.edges.some(
          (e: { sourceNodeId: string; targetNodeId: string; edgeType: string }) =>
            e.sourceNodeId === 'node-m007' && e.targetNodeId === 'node-m012' && e.edgeType === 'branch'
        )
      );
      assert.ok(
        legacyFlow.edges.some(
          (e: { sourceNodeId: string; targetNodeId: string; edgeType: string }) =>
            e.sourceNodeId === 'node-m012' && e.targetNodeId === 'node-m015' && e.edgeType === 'branch'
        )
      );

      // 5. Persist 2D Canvas state via PUT /api/projects/:id/requirement-flows/:flowId/canvas
      const canvasRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: {
          expectedUpdatedAt: boardRev(),
          layoutDirection: 'vertical',
          nodes: [
            { id: 'node-m007', posX: 64, posY: 80, laneId: 'lane-main', laneLabel: '主交易链路' },
            { id: 'node-m008', posX: 480, posY: 80, laneId: 'lane-main', laneLabel: '主交易链路', isTerminal: true },
            { id: 'node-m012', posX: 256, posY: 560, laneId: 'lane-risk', laneLabel: '风控补件链路' },
            { id: 'node-m015', posX: 592, posY: 560, laneId: 'lane-risk', laneLabel: '风控补件链路' }
          ],
          edges: [
            {
              sourceNodeId: 'node-m007',
              targetNodeId: 'node-m008',
              edgeType: 'main',
              conditionLabel: '已实名',
              triggerLabel: '点击去支付'
            },
            {
              sourceNodeId: 'node-m007',
              targetNodeId: 'node-m012',
              edgeType: 'branch',
              conditionLabel: '未实名',
              triggerLabel: '弹窗拦截'
            },
            {
              sourceNodeId: 'node-m012',
              targetNodeId: 'node-m015',
              edgeType: 'branch',
              conditionLabel: 'OCR失败',
              triggerLabel: '转人工复核'
            },
            {
              sourceNodeId: 'node-m015',
              targetNodeId: 'node-m008',
              edgeType: 'merge',
              conditionLabel: '审核通过',
              triggerLabel: '合流回支付成功'
            },
            {
              sourceNodeId: 'node-m012',
              targetNodeId: 'node-m007',
              edgeType: 'loop_back',
              conditionLabel: '用户取消',
              triggerLabel: '返回订单确认'
            }
          ]
        }
      });
      assert.equal(canvasRes.statusCode, 200, canvasRes.body);
      const savedFlow = canvasRes.json().flow;
      assert.equal(savedFlow.layoutDirection, 'vertical');
      assert.equal(savedFlow.edges.length, 5);
      assert.ok(savedFlow.edges.some((e: { edgeType: string; conditionLabel: string }) => e.edgeType === 'merge' && e.conditionLabel === '审核通过'));
      assert.ok(savedFlow.edges.some((e: { edgeType: string; triggerLabel: string }) => e.edgeType === 'loop_back' && e.triggerLabel === '返回订单确认'));

      const saved007 = savedFlow.nodes.find((n: { id: string }) => n.id === 'node-m007');
      const saved008 = savedFlow.nodes.find((n: { id: string }) => n.id === 'node-m008');
      assert.equal(saved007.posX, 64);
      assert.equal(saved007.posY, 80);
      assert.equal(saved007.laneLabel, '主交易链路');
      assert.equal(saved008.isTerminal, true);
      assert.equal(saved007.branches[0].branches[0].posX, 592);
      assert.equal(saved007.branches[0].branches[0].laneLabel, '风控补件链路');

      // 6. Test resetPositions clears posX/posY while preserving edges, lanes, isTerminal, layoutDirection
      const resetRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: { resetPositions: true }
      });
      assert.equal(resetRes.statusCode, 200, resetRes.body);
      const resetFlow = resetRes.json().flow;
      assert.equal(resetFlow.layoutDirection, 'vertical');
      assert.equal(resetFlow.edges.length, 5);
      const reset007 = resetFlow.nodes.find((n: { id: string }) => n.id === 'node-m007');
      const reset008 = resetFlow.nodes.find((n: { id: string }) => n.id === 'node-m008');
      assert.equal(reset007.posX, null);
      assert.equal(reset007.posY, null);
      assert.equal(reset007.laneLabel, '主交易链路');
      assert.equal(reset008.isTerminal, true);
      assert.equal(reset007.branches[0].branches[0].posX, null);

      // 7. Create entry & decision nodes via createNodes with tempId and wire edges in one request
      const entryDecisionRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: {
          expectedUpdatedAt: boardRev(),
          createNodes: [
            { tempId: 'tmp-entry-1', nodeKind: 'entry', nodeLabel: '我的服务包入口', posX: 128, posY: 32 },
            { tempId: 'tmp-dec-1', nodeKind: 'decision', nodeLabel: '是否已实名认证？', posX: 128, posY: 160 }
          ],
          edges: [
            {
              sourceNodeId: 'tmp-entry-1',
              targetNodeId: 'node-m007',
              edgeType: 'main',
              conditionLabel: '',
              triggerLabel: '点击去预约'
            },
            {
              sourceNodeId: 'node-m007',
              targetNodeId: 'tmp-dec-1',
              edgeType: 'main',
              conditionLabel: '',
              triggerLabel: '提交订单'
            },
            {
              sourceNodeId: 'tmp-dec-1',
              targetNodeId: 'node-m008',
              edgeType: 'main',
              conditionLabel: '已实名',
              triggerLabel: ''
            },
            {
              sourceNodeId: 'tmp-dec-1',
              targetNodeId: 'node-m012',
              edgeType: 'branch',
              conditionLabel: '未实名',
              triggerLabel: ''
            },
            {
              sourceNodeId: 'node-m012',
              targetNodeId: 'node-m015',
              edgeType: 'branch',
              conditionLabel: 'OCR失败',
              triggerLabel: ''
            },
            {
              sourceNodeId: 'node-m015',
              targetNodeId: 'node-m008',
              edgeType: 'merge',
              conditionLabel: '人工通过',
              triggerLabel: ''
            }
          ]
        }
      });
      assert.equal(entryDecisionRes.statusCode, 200, entryDecisionRes.body);
      const edFlow = entryDecisionRes.json().flow;
      const entryNode = edFlow.nodes.find((n: { nodeKind?: string }) => n.nodeKind === 'entry');
      const decisionNode = edFlow.nodes.find((n: { nodeKind?: string }) => n.nodeKind === 'decision');
      assert.ok(entryNode, 'entry node should be returned via LEFT JOIN');
      assert.ok(decisionNode, 'decision node should be returned via LEFT JOIN');
      assert.equal(entryNode.pageId, null);
      assert.equal(entryNode.page, null);
      assert.equal(entryNode.nodeLabel, '我的服务包入口');
      assert.equal(decisionNode.pageId, null);
      assert.equal(decisionNode.page, null);
      assert.equal(decisionNode.nodeLabel, '是否已实名认证？');
      assert.ok(
        edFlow.edges.some(
          (e: { sourceNodeId: string; targetNodeId: string }) =>
            e.sourceNodeId === entryNode.id && e.targetNodeId === 'node-m007'
        ),
        'tempId edge from entry node should be wired to real node ID'
      );
      assert.ok(
        edFlow.edges.some(
          (e: { sourceNodeId: string; targetNodeId: string; conditionLabel: string }) =>
            e.sourceNodeId === decisionNode.id && e.targetNodeId === 'node-m012' && e.conditionLabel === '未实名'
        ),
        'tempId edge from decision node should be wired to real node ID'
      );

      // Update nodeLabel and delete entry node via deleteNodeIds
      const updateDeleteRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: {
          expectedUpdatedAt: boardRev(),
          nodes: [{ id: decisionNode.id, nodeLabel: '是否完成实名？' }],
          deleteNodeIds: [entryNode.id]
        }
      });
      assert.equal(updateDeleteRes.statusCode, 200, updateDeleteRes.body);
      const afterDelFlow = updateDeleteRes.json().flow;
      assert.equal(
        afterDelFlow.nodes.some((n: { id: string }) => n.id === entryNode.id),
        false,
        'deleted entry node should no longer exist'
      );
      const renamedDec = afterDelFlow.nodes.find((n: { id: string }) => n.id === decisionNode.id);
      assert.equal(renamedDec?.nodeLabel, '是否完成实名？');

      // Edge and delete saves must carry the board revision they were based on.
      const missingRev = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: { edges: [] }
      });
      assert.equal(missingRev.statusCode, 428, missingRev.body);
      const staleRev = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: { expectedUpdatedAt: '2000-01-01T00:00:00.000Z', deleteNodeIds: [decisionNode.id] }
      });
      assert.equal(staleRev.statusCode, 409, staleRev.body);
      assert.ok(afterDelFlow.edges.length > 0);
      assert.equal(
        (app.db.prepare('SELECT COUNT(*) AS n FROM requirement_flow_edges WHERE flow_id = ?').get(flowId) as { n: number }).n,
        afterDelFlow.edges.length,
        'refused saves leave the edges as they were'
      );

      // 8. Validation checks (self-loop & invalid edgeType)
      const badEdgeRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/requirement-flows/${flowId}/canvas`,
        payload: {
          expectedUpdatedAt: boardRev(),
          edges: [{ sourceNodeId: 'node-m007', targetNodeId: 'node-m007', edgeType: 'loop_back' }]
        }
      });
      assert.equal(badEdgeRes.statusCode, 400);
    } finally {
      await app.close();
    }
  });
});
