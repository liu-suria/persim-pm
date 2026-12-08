import { reviewedRuleFixture } from './fixtures/rule-review.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { resolveAssetsRootDir } from '../src/utils/assets-root.js';
import { lintPageHtmlDraft } from '../src/modules/drafts/lint.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';

describe('Suria PM Multi-Model Collaboration & AI Governance Engine', () => {
  it('copy edits change visible occurrences and preserve attributes and scripts', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const post = async (url: string, payload: Record<string, unknown>) =>
        (await app.inject({ method: 'POST', url, payload })).json();
      const project = await post('/api/projects', { name: '文案', slug: 'copy-locations' });
      const req = await post('/api/projects/' + project.id + '/requirements', { title: '编辑' });
      const page = await post('/api/requirements/' + req.id + '/pages', { title: '页面' });
      const html = '<button data-state="确认">确认</button><p>确认</p><script>let label="确认"</script>';
      saveAtomicPage(app.db, page.id, html);
      const head = readHead(app.db, page.id);
      const route = '/api/ai-governance/pages/' + page.id;
      const bundle = (await app.inject({ url: route + '/copy-bundle' })).json();
      const preview = await post(route + '/apply-copy', { expectedRevision: bundle.revision, preview: true,
        replacements: [{ from: '确认', to: '确定' }] });
      assert.equal(preview.replacedCount, 2);
      // Applying copy saves a new v2 revision with exactly the previewed replacements.
      const applied = await app.inject({ method: 'POST', url: route + '/apply-copy', payload: { expectedRevision: bundle.revision,
        replacements: [{ from: '确认', to: '确定' }] } });
      assert.equal(applied.statusCode, 200, applied.body);
      assert.equal(applied.json().replacedCount, 2);
      assert.equal(readHead(app.db, page.id)!.revision, head!.revision + 1);
      const saved = (await app.inject({ url: '/api/drafts/page_html/' + page.id })).json().current.content as string;
      assert.match(saved, /data-state="确认"/);
      assert.match(saved, /let label="确认"/);
      // A second apply against the old revision is refused.
      const stale = await app.inject({ method: 'POST', url: route + '/apply-copy', payload: { expectedRevision: bundle.revision,
        replacements: [{ from: '确认', to: '确定' }] } });
      assert.equal(stale.statusCode, 409, stale.body);
    } finally {
      await app.close();
    }
  });

  it('1. Anti-manual UI copy sniffer, custom lint guards with baseline debt ratchet, and rule auto-slimming', async t => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: '棘轮守卫测试项目', slug: 'ratchet-test' }
      });
      const projectId = projRes.json().id as string;

      const reqRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '订单中心' }
      });
      const reqId = reqRes.json().id as string;

      // Create legacy page WITH a violation BEFORE guard is enabled
      const legacyPageRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: '存量老页面' }
      });
      const legacyPageId = legacyPageRes.json().id as string;

      // Old legacy content (page HTML is v2 only now; legacy rows stay as migration input). Lint guards run on
      // page markup directly: the legacy draft save that used to return them is gone.
      const legacyHtml = '<div><div class="fake-ios-statusbar">9:41</div><p>通过本页面，您可以方便地查看和管理您的所有历史报修记录</p><button>创建订单</button></div>';
      writeLegacyBundle(app.db, resolveAssetsRootDir(app.db.location()), { projectId, pageId: legacyPageId }, { content: legacyHtml });
      const lint = (pageId: string, content: string) => lintPageHtmlDraft(content, { db: app.db, projectId, entityId: pageId });
      const legacySave1 = { json: () => ({ lint: lint(legacyPageId, legacyHtml) }) };
      // Verify built-in AI manual copy smell sniffer caught the verbose filler!
      assert.ok(
        legacySave1.json().lint.issues.some((i: { code: string }) => i.code === 'COPY_AI_MANUAL_SMELL')
      );

      // Create a verbose text rule, then link a new mechanical guard to it!
      const ruleRes = await app.inject({
        method: 'POST',
        url: '/api/knowledge/rules',
        payload: {
          title: '禁止自建假状态栏长篇规则',
          content: '这是一段非常啰嗦的历史踩坑长文说明，一旦转成机械守卫就应该自动从上下文里折叠瘦身。',
          category: 'rule'
        }
      });
      const ruleId = ruleRes.json().rule.id as string;
      await reviewedRuleFixture(t, app)('/api/knowledge/rules/' + ruleId);

      const guardRes = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards',
        payload: {
          code: 'NO_FAKE_STATUSBAR',
          title: '禁止在原型内硬写 fake-ios-statusbar 假状态栏',
          targetType: 'page_html',
          matchMode: 'forbidden_regex',
          pattern: 'fake-ios-statusbar',
          severity: 'error',
          fixHint: '直接删除 .fake-ios-statusbar 节点，预览壳会自动提供外框',
          linkedRuleId: ruleId,
          scanBaselineNow: true
        }
      });
      assert.equal(guardRes.statusCode, 201);
      // Legacy page was automatically scanned and recorded as baseline debt!
      assert.ok(guardRes.json().guard.baselineExemptEntityIds.includes(legacyPageId));

      // A guard with exempt pages cannot stand in for the full business rule.
      const order = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/work-orders`,
        payload: { title: '验收范围', requirementId: reqId } });
      assert.equal(order.statusCode, 201, order.body);
      const brief = await app.inject({ url: `/api/work-orders/${order.json().workOrder.id}/brief` });
      assert.equal(brief.statusCode, 200);
      assert.match(brief.json().fullBrief, /这是一段非常啰嗦的历史踩坑长文说明/);
      assert.match(brief.json().fullBrief, /NO_FAKE_STATUSBAR/);

      // Create a BRAND NEW page with the same violation -> ZERO TOLERANCE (passed === false)!
      const newPageRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: '新开发页面' }
      });
      const newPageId = newPageRes.json().id as string;
      // The consistency check lints draft-row markup, so this page is seeded as old legacy data.
      writeLegacyBundle(app.db, resolveAssetsRootDir(app.db.location()), { projectId, pageId: newPageId }, { content: '<div><div class="fake-ios-statusbar">9:41</div><h1>新页面</h1></div>' });

      const newPageSave = { json: () => ({ lint: lint(newPageId, '<div><div class="fake-ios-statusbar">9:41</div><h1>新页面</h1></div>') }) };
      assert.equal(newPageSave.json().lint.passed, false);
      assert.ok(
        newPageSave.json().lint.issues.some((i: { code: string }) => i.code === 'NO_FAKE_STATUSBAR')
      );

      // Legacy page still exempted as warning until fixed; once fixed, debt ratchets DOWN permanently!
      const legacyCleanSave = { json: () => ({ lint: lint(legacyPageId, '<div><h1>已清理假状态栏</h1><button>新建报修</button></div>') }) };
      assert.equal(legacyCleanSave.json().lint.passed, true);

      const legacyRegressSave = { json: () => ({ lint: lint(legacyPageId, '<div><div class="fake-ios-statusbar">回退违规</div></div>') }) };
      // Ratchet locked! Cannot regress back to exempted debt!
      assert.equal(legacyRegressSave.json().lint.passed, false);

      // Reject catastrophic ReDoS regex pattern with 400
      const redosRes = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards',
        payload: {
          code: 'BAD_REDOS',
          title: '危险嵌套量词测试',
          targetType: 'page_html',
          matchMode: 'forbidden_regex',
          pattern: '(a+)+$',
          severity: 'error',
          fixHint: '不应通过'
        }
      });
      assert.equal(redosRes.statusCode, 400);

      // Snapshot consistency check ALSO enforces custom lint guards!
      const consistencyRes = await app.inject({
        method: 'GET',
        url: `/api/requirements/${reqId}/consistency-check`
      });
      assert.equal(consistencyRes.statusCode, 200);
      const newPageCheck = consistencyRes
        .json()
        .pageLints.find((p: { pageId: string }) => p.pageId === newPageId);
      assert.ok(newPageCheck);
      assert.equal(newPageCheck.lint.passed, false);

      // Copy Humanizer bundle still reads old legacy content.
      const copyBundle = await app.inject({
        method: 'GET',
        url: `/api/ai-governance/pages/${legacyPageId}/copy-bundle`
      });
      assert.equal(copyBundle.statusCode, 200);
      assert.ok(copyBundle.json().advisorPrompt.includes('去说明书味'));

      const applyCopy = await app.inject({
        method: 'POST',
        url: `/api/ai-governance/pages/${legacyPageId}/apply-copy`,
        payload: {
          expectedRevision: copyBundle.json().revision,
          specMd: '## 校验与文案\n- **未选服务项**：「请先选择报修家电品类」',
          replacements: [{ from: '创建订单', to: '服务预约' }]
        }
      });
      // Applying converts the legacy page to v2; this old HTML fails the v2 gate, so nothing is written.
      assert.equal(applyCopy.statusCode, 422, applyCopy.body);
      const specAfter = app.db.prepare('SELECT spec_md FROM pages WHERE id=?').get(legacyPageId) as { spec_md: string };
      assert.ok(!specAfter.spec_md.includes('未选服务项'), 'the spec in the refused request is not saved either');
      const verifyDraftAfterCopy = await app.inject({
        method: 'GET',
        url: `/api/drafts/page_html/${legacyPageId}`
      });
      assert.equal(verifyDraftAfterCopy.json().current.content, legacyHtml);
    } finally {
      await app.close();
    }
  });

  it('3. Graph sibling impact checklist, 2-round rework circuit breaker, dialect brief, and 3-sentence human delivery card via MCP', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: '图谱与熔断测试', slug: 'breaker-test' }
      });
      const projectId = projRes.json().id as string;

      const epMobile = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/endpoints`,
          payload: { code: 'MP', name: '用户小程序', kind: 'miniprogram' }
        })
      ).json();
      const epAdmin = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/endpoints`,
          payload: { code: 'ADM', name: '运营管理后台', kind: 'desktop' }
        })
      ).json();

      const reqA = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/requirements`,
          payload: { title: '售后退款申请', endpointId: epMobile.id }
        })
      ).json();
      const reqB = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/requirements`,
          payload: { title: '后台退款审核', endpointId: epAdmin.id }
        })
      ).json();

      const pageTarget = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${reqA.id}/pages`,
          payload: { title: '退款申请页', endpointId: epMobile.id }
        })
      ).json();
      const pageDownstream = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${reqB.id}/pages`,
          payload: { title: '退款进度结果页', endpointId: epMobile.id }
        })
      ).json();
      await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqB.id}/pages`,
        payload: { title: '退款审核列表', endpointId: epAdmin.id }
      });

      // Link target -> downstream
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/page-links`,
        payload: {
          sourcePageId: pageTarget.id,
          targetPageId: pageDownstream.id,
          triggerLabel: '提交退款申请'
        }
      });

      const wo = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/work-orders`,
          payload: {
            title: '新增部分退款原因与凭证',
            requirementId: reqA.id,
            riskFlags: ['financial', 'auth_permission']
          }
        })
      ).json().workOrder;

      // Verify Sibling Impact Checklist finds both downstream page AND cross-end admin page!
      const state1 = await app.inject({
        method: 'GET',
        url: `/api/ai-governance/work-orders/${wo.id}/state`
      });
      assert.equal(state1.statusCode, 200);
      const checklist = state1.json().siblingChecklist as Array<{ category: string; label: string }>;
      assert.ok(checklist.some(i => i.category === 'downstream' && i.label.includes('退款进度结果页')));
      assert.ok(checklist.some(i => i.category === 'cross_end' && i.label.includes('退款审核列表')));

      // Verify dialect-aware brief (?dialect=codex vs ?dialect=gemini)
      const codexBrief = await app.inject({
        method: 'GET',
        url: `/api/work-orders/${wo.id}/brief?dialect=codex`
      });
      assert.ok(codexBrief.json().fullBrief.includes('工单执行约定'));
      assert.ok(codexBrief.json().fullBrief.includes('资损与计费计算'));

      const stage = `/api/work-orders/${wo.id}/stage-action`;
      await app.inject({ method: 'POST', url: stage, payload: { action: 'confirm_scope' } });
      // Trigger 2 rounds of rework -> Circuit Breaker fires! (v2.7.14: rework needs a submitted order)
      await app.inject({
        method: 'PATCH',
        url: `/api/work-orders/${wo.id}`,
        payload: { status: 'awaiting_review' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/work-orders/${wo.id}/stage-action`,
        payload: { action: 'rework', note: '第 1 轮返工' }
      });
      await app.inject({ method: 'POST', url: stage, payload: { action: 'start_task', taskId: 'prototype' } });
      await app.inject({
        method: 'PATCH',
        url: `/api/work-orders/${wo.id}`,
        payload: { status: 'awaiting_review' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/work-orders/${wo.id}/stage-action`,
        payload: { action: 'rework', note: '第 2 轮返工' }
      });
      // v2.14.x: the PM can pass from the breaker while the order still sits in 返工中.
      const fromRework = (await app.inject({ method: 'GET', url: `/api/work-orders/${wo.id}` })).json();
      assert.equal((fromRework.workOrder ?? fromRework).status, 'rework');
      await app.inject({ method: 'POST', url: stage, payload: { action: 'start_task', taskId: 'prototype' } });

      const stateAfter2 = (
        await app.inject({
          method: 'GET',
          url: `/api/ai-governance/work-orders/${wo.id}/state`
        })
      ).json();
      assert.equal(stateAfter2.reworkCount, 2);
      assert.equal(stateAfter2.circuitBreakerTriggered, true);

      // Resolve circuit breaker with force_pass_with_todo
      const resolveBreaker = await app.inject({
        method: 'PATCH',
        url: `/api/ai-governance/work-orders/${wo.id}/state`,
        payload: {
          circuitBreakerAction: 'force_pass_with_todo',
          circuitBreakerNote: '圆角细节下期优化'
        }
      });
      assert.equal(resolveBreaker.statusCode, 200);

      assert.equal((await app.inject({ method: 'POST', url: stage, payload: { action: 'rework', note: '补充交付卡' } })).statusCode, 200);
      assert.equal((await app.inject({ method: 'POST', url: stage, payload: { action: 'start_task', taskId: 'prototype' } })).statusCode, 200);

      // Create product dev token & submit 3-sentence Human Delivery Card via Product MCP!
      const tokRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/dev-tokens`,
        payload: { label: 'mcp-gov', track: 'product' }
      });
      const tokBody = tokRes.json();
      const token = (tokBody.token ?? tokBody.rawToken) as string;

      const mcpSubmit = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'submit_work_order',
            arguments: {
              workOrderId: wo.id,
              visibleChanges: '退款申请页新增了 4 类部分退款原因单选与最多 3 张凭证图上传。',
              alignedSiblings: '已同步核对下游退款进度结果页与运营后台退款审核列表字段一致。',
              pendingDecisions: ''
            }
          }
        }
      });
      assert.equal(mcpSubmit.statusCode, 200);
      const stateFinal = (
        await app.inject({
          method: 'GET',
          url: `/api/ai-governance/work-orders/${wo.id}/state`
        })
      ).json();
      assert.ok(stateFinal.humanDeliveryCard.visibleChanges.includes('部分退款原因'));
      assert.ok(stateFinal.humanDeliveryCard.alignedSiblings.includes('退款审核列表'));

      // Verify strict cross-project isolation on ALL new Product MCP governance tools!
      const otherProj = (
        await app.inject({
          method: 'POST',
          url: '/api/projects',
          payload: { name: '隔离外部项目', slug: 'isolated-other-proj' }
        })
      ).json();
      const otherReq = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${otherProj.id}/requirements`,
          payload: { title: '机密需求' }
        })
      ).json();
      const otherPage = (
        await app.inject({
          method: 'POST',
          url: `/api/requirements/${otherReq.id}/pages`,
          payload: { title: '机密页面' }
        })
      ).json();

      for (const callParams of [
        { name: 'extract_page_copy_bundle', arguments: { pageId: otherPage.id } }
      ]) {
        const crossRes = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: { authorization: `Bearer ${token}` },
          payload: { jsonrpc: '2.0', id: 101, method: 'tools/call', params: callParams }
        });
        assert.equal(crossRes.statusCode, 200);
        assert.equal(crossRes.json().result.isError, true, `${callParams.name} must block cross-project token`);
      }
    } finally {
      await app.close();
    }
  });
});
