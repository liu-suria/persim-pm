import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, afterEach } from 'node:test';
import { createApp } from '../src/app.js';
import {
  ensureProjectDirectories,
  gcUnreferencedProjectBlobs,
  writePageStaticAsset
} from '../src/utils/project-assets.js';

describe('v1.2.2 project isolation, blob CAS deduplication & requirement flows', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps public blob URLs and collects only unused private cache entries', () => {
    const root = mkdtempSync(join(tmpdir(), 'persim-blobs-test-'));
    tempDirs.push(root);
    const project = ensureProjectDirectories(root,'demo-proj');
    const page = join(project,'pages','first');
    mkdirSync(page);
    writePageStaticAsset(project,join(page,'current.css'),'body{color:blue}');
    writePageStaticAsset(project,join(page,'old.css'),'body{color:red}');
    rmSync(join(page,'old.css'));
    writeFileSync(join(project,'blobs','legacy.css'),'p{color:green}');
    const dry = gcUnreferencedProjectBlobs(project);
    assert.equal(dry.retainedPublicCount,1);
    assert.equal(dry.referencedCount,1);
    assert.equal(dry.orphanFiles.length,1);
    assert.equal(dry.reclaimedBytes,0);
    assert.ok(existsSync(join(project,'blobs',dry.orphanFiles[0])));
    const cleared = gcUnreferencedProjectBlobs(project,{dryRun:false});
    assert.equal(cleared.reclaimedBytes,dry.candidateBytes);
    assert.ok(existsSync(join(project,'blobs','legacy.css')));
    assert.ok(!existsSync(join(project,'blobs',dry.orphanFiles[0])));
  });

  it('supports isolated versioned flows, clone inheritance, same-req v2->v3 upgrade, and delete guard', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'persim-flow-api-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'test.sqlite');
    const app = await createApp({ dbPath, requireAuth: false });
    try {
      // 1. Create project -> eagerly creates isolated directories
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Flow Test App', slug: 'flow-test-app' }
      });
      assert.equal(projRes.statusCode, 201);
      const proj = projRes.json();
      for (const sub of ['pages', 'blobs', 'materials', 'shared']) {
        assert.equal(existsSync(join(dir, 'assets', 'flow-test-app', sub)), true);
      }

      // 2. Create mobile endpoint + REQ-001 + REQ-002
      const epRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/endpoints`,
        payload: { name: '用户端', code: 'user', kind: 'miniprogram', codePrefix: 'C' }
      });
      assert.equal(epRes.statusCode, 201);
      const ep = epRes.json();

      const req1 = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${proj.id}/requirements`,
          payload: { code: 'REQ-001', title: '基础报修' }
        })
      ).json();
      const req2 = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${proj.id}/requirements`,
          payload: { code: 'REQ-002', title: '品牌换色升级' }
        })
      ).json();

      // 3. Create v1 pages in REQ-001
      const pHomeV1 = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${req1.id}/pages`,
          payload: { endpointId: ep.id, code: 'C-001-v1', title: '首页', canonicalKey: 'user:home' }
        })
      ).json();
      const pOrderV1 = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${req1.id}/pages`,
          payload: { endpointId: ep.id, code: 'C-002-v1', title: '下单页', canonicalKey: 'user:order' }
        })
      ).json();
      const pCancelV1 = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${req1.id}/pages`,
          payload: { endpointId: ep.id, code: 'C-003-v1', title: '取消弹窗', canonicalKey: 'user:cancel' }
        })
      ).json();

      // 4. Create Flow 1 in REQ-001 with column-anchored branch
      const flow1Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/requirements/${req1.id}/flows`,
        payload: {
          endpointId: ep.id,
          title: '报修下单主流程',
          nodes: [
            { pageId: pHomeV1.id, nodeRole: 'new' },
            {
              pageId: pOrderV1.id,
              nodeRole: 'new',
              branches: [{ pageId: pCancelV1.id, nodeRole: 'new', triggerLabel: '放弃下单' }]
            }
          ]
        }
      });
      assert.equal(flow1Res.statusCode, 201);
      const flow1 = flow1Res.json().flow;
      assert.equal(flow1.nodes.length, 2);
      assert.equal(flow1.nodes[1].branches.length, 1);

      // 5. Clone Flow 1 into REQ-002 -> all nodes become 'reused'
      const cloneRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/requirements/${req2.id}/flows/clone`,
        payload: { sourceFlowId: flow1.id }
      });
      assert.equal(cloneRes.statusCode, 201);
      const flow2 = cloneRes.json().flow;
      assert.equal(flow2.nodes[0].nodeRole, 'reused');
      assert.equal(flow2.nodes[0].pageId, pHomeV1.id);

      // 6. Deleting pHomeV1 is blocked (409) because REQ-002's flow references it
      const delBlocked = await app.inject({ method: 'DELETE', url: `/api/pages/${pHomeV1.id}` });
      assert.equal(delBlocked.statusCode, 409);

      // 7. Upgrade node 0 in REQ-002 -> generates v2 and switches node to 'modified'
      const upgV2Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/requirements/${req2.id}/flows/${flow2.id}/nodes/${flow2.nodes[0].id}/upgrade`,
        payload: { expectedSourcePageId:pHomeV1.id,requestId:'first-upgrade',changeNote: '品牌换色 v2' }
      });
      assert.equal(upgV2Res.statusCode, 201);
      const upgV2 = upgV2Res.json();
      assert.equal(upgV2.versionNum, 2);

      // 8. Same-requirement milestone upgrade in REQ-002 -> generates v3 while preserving v2 in versionChain
      const upgV3Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/requirements/${req2.id}/flows/${flow2.id}/nodes/${flow2.nodes[0].id}/upgrade`,
        payload: { expectedSourcePageId:upgV2.pageId,requestId:'second-upgrade',changeNote: '二次评审改版 v3' }
      });
      assert.equal(upgV3Res.statusCode, 201);
      const upgV3 = upgV3Res.json();
      assert.equal(upgV3.versionNum, 3);
      assert.equal(upgV3.flow.nodes[0].page.versionNum, 3);
      assert.equal(upgV3.flow.nodes[0].versionChain.length, 3);
      assert.equal(upgV3.flow.nodes[0].previousVersion.versionNum, 2);

      // 9. REQ-001 still strictly shows v1, and its latestVersion badge points to v3 in REQ-002!
      const req1Flows = (
        await app.inject({
          method: 'GET',
          url: `/api/projects/${proj.id}/requirements/${req1.id}/flows`
        })
      ).json().flows;
      assert.equal(req1Flows[0].nodes[0].page.versionNum, 1);
      assert.equal(req1Flows[0].nodes[0].latestVersion.versionNum, 3);
      assert.equal(req1Flows[0].nodes[0].latestVersion.requirementCode, 'REQ-002');

      // 10. v1.2.3: Project-level main flow blueprint + multi-requirement bind & auto-inheritance
      const pfRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/project-flows`,
        payload: { endpointId: ep.id, title: '家庭维修 · 评价服务' }
      });
      assert.equal(pfRes.statusCode, 201);
      const pf = pfRes.json().projectFlow;
      assert.equal(pf.code, 'F-C-01');

      // Bind to REQ-001 and populate 1 node
      const bind1Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/requirements/${req1.id}/flows/bind`,
        payload: { projectFlowId: pf.id }
      });
      assert.equal(bind1Res.statusCode, 201);
      const boundFlow1 = bind1Res.json().flow;
      const boardSaved = await app.inject({
        method: 'PUT',
        url: `/api/projects/${proj.id}/requirements/${req1.id}/flows/${boundFlow1.id}`,
        payload: { expectedUpdatedAt: boundFlow1.updatedAt, nodes: [{ pageId: pHomeV1.id, nodeRole: 'new' }] }
      });

      assert.equal(boardSaved.statusCode, 200, boardSaved.body);

      // Bind SAME project flow to REQ-002 -> auto-inherits REQ-001's node as 'reused'
      const bind2Res = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/requirements/${req2.id}/flows/bind`,
        payload: { projectFlowId: pf.id, inheritLatest: true }
      });
      assert.equal(bind2Res.statusCode, 201);
      assert.equal(bind2Res.json().inheritedCount, 1);
      assert.equal(bind2Res.json().flow.nodes[0].nodeRole, 'reused');
      assert.equal(bind2Res.json().flow.projectFlowCode, 'F-C-01');

      // Project flow blueprint now lists both REQ-001 and REQ-002 in its bindings timeline
      const pfList = (
        await app.inject({ method: 'GET', url: `/api/projects/${proj.id}/project-flows` })
      ).json().projectFlows;
      assert.equal(pfList[0].bindings.length, 2);
    } finally {
      await app.close();
    }
  });
});
