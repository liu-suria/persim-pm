import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { outbound } from '../src/utils/outbound.js';
import { extractPrioritizedPrdContext } from '../src/modules/builtin-ai/prompt-context.js';
import { normalizeAcceptanceList, normalizeMetricsList, normalizeNumberedLines, normalizeTargetUsersList } from '../src/modules/builtin-ai/requirement-fields.js';

describe('v2.19 builtin AI normalizers, prompts, and endpoint business profile', () => {
  let app: FastifyInstance, root: string, projectId: string, endpointId: string, reqId: string, pageId: string;
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, payload });
  async function post(url: string, payload: Record<string, unknown>) {
    const res = await send('POST', url, payload);
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  }

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v219-ai-'));
    app = await createApp({ dbPath: join(root, 'fixture.sqlite'), seedDemo: false });
    projectId = (await post('/api/projects', { name: '服务商结算平台', slug: 'sp-settle' })).id;
    const ep = await post(`/api/projects/${projectId}/endpoints`, {
      name: '服务商经营后台',
      codePrefix: 'SP',
      kind: 'desktop',
      description: '面向入驻服务商的 PC 后台，负责对账与结算确认',
      targetUsers: ['服务商管理员', '服务商财务'],
      supportedFeatures: '1. 订单履约管理\n2. 月度对账单核对',
      navigationNotes: '左侧固定导航：工作台 / 订单 / 财务对账 / 结算单',
    });
    endpointId = ep.id;

    const req = await post(`/api/projects/${projectId}/requirements`, {
      title: '增加服务商对账单和结算单功能',
      summary: '支持平台按月生成服务商对账单与结算单并在线确认',
      endpointIds: [endpointId],
      initialPrdMarkdown:
        '# 服务商对账单 PRD\n\n## 背景\n手工 Excel 对账效率低。\n\n## 核心目标\n实现线上自动出账。\n\n## 验收标准\n1. 服务商可查看月度对账单并在线确认。',
    });
    reqId = req.id;

    const page = await post(`/api/requirements/${reqId}/pages`, {
      endpointId,
      title: '对账单列表',
      menuPath: '财务管理/对账单列表',
    });
    pageId = page.id;

    const cfg = JSON.stringify({ baseUrl: 'https://llm.invalid', apiKey: 'test', model: 'mock-cpo' });
    app.db
      .prepare(
        "INSERT INTO integrations(id, project_id, provider, name, config_json, updated_at) VALUES ('mock-llm', ?, 'llm', 'mock', ?, '2026-01-01')"
      )
      .run(projectId, cfg);
  });

  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('normalizes dirty metrics, targetUsers, numbered scope lines, and acceptance lists cleanly', () => {
    const metrics = normalizeMetricsList([
      '1. 月度对账耗时 ≤ 1 天，服务商线上确认率 ≥ 95%',
      '99.9% 请求成功，吞吐量 ≥ 1,000 单',
      '1、对账单准确率 100%',
      { name: '结算单差错率', target: '< 0.1%' },
      '**账单生成及时率 ≥ 99%** / 人工调账率 < 5%',
      '暂无',
    ], 10);
    assert.deepEqual(metrics, [
      '月度对账耗时 ≤ 1 天',
      '服务商线上确认率 ≥ 95%',
      '99.9% 请求成功',
      '吞吐量 ≥ 1,000 单',
      '对账单准确率 100%',
      '结算单差错率 < 0.1%',
      '账单生成及时率 ≥ 99%',
      '人工调账率 < 5%',
    ]);
    // Every metric item has no non-thousands separator commas/semicolons/newlines
    assert.ok(metrics.every(m => !/[，；;、\n]/.test(m)));

    const users = normalizeTargetUsersList([
      '1. 平台财务运营（负责每月1日生成对账单并处理人工调账审批）',
      '服务商管理员、服务商财务',
    ]);
    assert.deepEqual(users, ['平台财务运营', '服务商管理员', '服务商财务']);

    const scope = normalizeNumberedLines(['- **对账单自动生成**', '2. 异议申诉与调账', '3) 结算单打款确认']);
    assert.equal(scope, '1. 对账单自动生成\n2. 异议申诉与调账\n3. 结算单打款确认');

    const ac = normalizeAcceptanceList(['AC1: 财务运营点击生成对账单后系统汇总上月已完成订单', '（2）服务商确认账单后自动生成结算单']);
    assert.deepEqual(ac, [
      '财务运营点击生成对账单后系统汇总上月已完成订单',
      '服务商确认账单后自动生成结算单',
    ]);
  });

  it('guards context opt-out, invalid endpointId, project detail endpoint profile, and upstream error leakage', async t => {
    // Project detail endpoint also returns full endpoint profile fields
    const projRes = await send('GET', `/api/projects/${projectId}`);
    assert.equal(projRes.statusCode, 200);
    const detailEp = projRes.json().endpoints.find((e: { id: string }) => e.id === endpointId);
    assert.equal(detailEp.description, '面向入驻服务商的 PC 后台，负责对账与结算确认');
    assert.deepEqual(detailEp.targetUsers, ['服务商管理员', '服务商财务']);

    // Invalid endpointId returns 404
    const badEp = await send('POST', `/api/projects/${projectId}/endpoints/polish-profile`, {
      endpointId: 'ep_nonexistent',
      name: '伪造端',
    });
    assert.equal(badEp.statusCode, 404);

    // includeSpecs: false must keep selected endpoint profile out of LLM request
    const bodies: string[] = [];
    const mockFetch = t.mock.method(outbound, 'fetch', async (_url: unknown, init?: { body?: string }) => {
      bodies.push(String(init?.body ?? ''));
      return Response.json({ choices: [{ message: { content: '{"goal":"仅目标"}' } }] });
    });
    const offRes = await send('POST', `/api/projects/${projectId}/requirements/polish-definition`, {
      mode: 'fill_empty',
      requirementId: reqId,
      title: '测试隐私',
      summary: '',
      endpointIds: [endpointId],
      includeSpecs: false,
      includeRules: false,
      includePages: false,
    });
    assert.equal(offRes.statusCode, 200);
    assert.doesNotMatch(bodies.at(-1)!, /左侧固定导航/);

    // Upstream 500 body must never be leaked to client
    mockFetch.mock.mockImplementation(async () => new Response('SECRET_INTERNAL_STACK_TRACE', { status: 500 }));
    const errRes = await send('POST', `/api/projects/${projectId}/polish-summary`, {});
    assert.equal(errRes.statusCode, 502);
    assert.doesNotMatch(errRes.body, /SECRET_INTERNAL_STACK_TRACE/);
  });

  it('prioritizes key PRD sections when truncating long documents', () => {
    const filler = '细节说明。'.repeat(500);
    const longPrd = `# 标题\n\n## 背景\n痛点是人工对账。\n\n## 详细字段附录\n${filler}\n\n## 验收标准\n1. 对账单可在线确认。`;
    const excerpt = extractPrioritizedPrdContext(longPrd, 1200);
    assert.match(excerpt, /痛点是人工对账/);
    assert.match(excerpt, /对账单可在线确认/);
  });

  it('polish-definition sends explicit missingFields list and enforces fill_empty + 1. numbered scope + clean metrics', async t => {
    const capturedBodies: string[] = [];
    t.mock.method(outbound, 'fetch', async (_url: unknown, init?: { body?: string }) => {
      capturedBodies.push(String(init?.body ?? ''));
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                suggestedTitle: '',
                summary: '被忽略的重写摘要',
                background: '平台每月依赖人工导表核对服务商账单，耗时且易出错。',
                goal: '上线服务商对账单与结算单全流程在线确认。',
                targetUsers: ['平台财务运营（负责生成和审核账单的同学）', '服务商管理员'],
                metrics: ['1. 对账耗时 ≤ 1 天，线上确认率 ≥ 95%（待定基线）'],
                inScope: ['- **月度对账单自动生成**', '- 服务商线上确认与异议申诉'],
                outOfScope: '自动对接银行直连打款；税务电子发票自动开具',
                acceptance: ['AC1: 财务运营按账期生成对账单后，状态变为待确认'],
                missingQuestions: ['异议调账是否需要二级审批？'],
              }),
            },
          },
        ],
      });
    });

    const res = await send('POST', `/api/projects/${projectId}/requirements/polish-definition`, {
      mode: 'fill_empty',
      requirementId: reqId,
      title: '增加服务商对账单和结算单功能',
      summary: '已有摘要不可覆盖',
      endpointIds: [endpointId],
      currentDefinition: {
        background: '',
        goal: '',
        targetUsers: [],
        metrics: [],
        inScope: '',
        outOfScope: '',
        acceptance: [],
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    // Prompt includes explicit missingFields & endpoint business profile
    assert.match(capturedBodies[0], /本次待补填的空白字段清单/);
    assert.match(capturedBodies[0], /服务商经营后台/);
    assert.match(capturedBodies[0], /月度对账单核对/);
    // Server-side fill_empty guard protected existing summary verbatim
    assert.equal(body.definition.summary, '已有摘要不可覆盖');
    // Metrics cleaned & comma-safe
    assert.deepEqual(body.definition.metrics, ['对账耗时 ≤ 1 天', '线上确认率 ≥ 95%（待定基线）']);
    // Scope formatted with 1. numbering
    assert.equal(body.definition.inScope, '1. 月度对账单自动生成\n2. 服务商线上确认与异议申诉');
    assert.equal(body.definition.outOfScope, '1. 自动对接银行直连打款\n2. 税务电子发票自动开具');
    assert.deepEqual(body.definition.acceptance, ['财务运营按账期生成对账单后，状态变为待确认']);
  });

  it('persists endpoint profile fields and exposes them via endpoints API + polish-profile + polish-summary + release-logs + specs + page-spec', async t => {
    const epListRes = await send('GET', `/api/projects/${projectId}/endpoints`);
    assert.equal(epListRes.statusCode, 200);
    const ep = epListRes.json().endpoints[0];
    assert.equal(ep.description, '面向入驻服务商的 PC 后台，负责对账与结算确认');
    assert.deepEqual(ep.targetUsers, ['服务商管理员', '服务商财务']);
    assert.match(ep.supportedFeatures, /月度对账单核对/);
    assert.match(ep.navigationNotes, /左侧固定导航/);

    t.mock.method(outbound, 'fetch', async (_url: unknown, init?: { body?: string }) => {
      const reqStr = String(init?.body ?? '');
      if (reqStr.includes('端业务画像')) {
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  description: '服务商端 PC 经营工作台，承载履约接单、对账与结算。',
                  targetUsers: ['服务商管理员', '服务商财务'],
                  supportedFeatures: ['订单履约', '月度对账单', '结算单确认'],
                  navigationNotes: '左侧固定导航：工作台 / 订单 / 财务对账 / 结算单',
                }),
              },
            },
          ],
        });
      }
      if (reqStr.includes('项目简介')) {
        return Response.json({
          choices: [{ message: { content: '服务商结算平台覆盖服务商经营后台，支撑订单履约、月度对账单与结算确认全流程。' } }],
        });
      }
      if (reqStr.includes('发版更新日志')) {
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ title: '服务商对账单与结算单上线', content: '1. 新增对账单列表与在线确认' }) } }],
        });
      }
      if (reqStr.includes('项目规范资产')) {
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  candidates: [
                    { key: 'statement_bill', label: '对账单', value: { description: '按账期汇总已完成订单的核对单据' } },
                  ],
                }),
              },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            // v2.19.1: a page spec replaces the saved text, so the reply must end normally.
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                specMd: '### 页面定位与入口\n1. 服务商财务查看月度对账单列表',
                changeNote: '新增对账单列表与状态筛选',
              }),
            },
          },
        ],
      });
    });

    const profRes = await post(`/api/projects/${projectId}/endpoints/polish-profile`, {
      endpointId,
      mode: 'refresh_all',
    });
    assert.equal(profRes.profile.supportedFeatures, '1. 订单履约\n2. 月度对账单\n3. 结算单确认');

    const sumRes = await post(`/api/projects/${projectId}/polish-summary`, {});
    assert.match(sumRes.summary, /服务商结算平台/);

    const relRes = await post(`/api/projects/${projectId}/release-logs/polish`, {
      requirementIds: [reqId],
      audience: 'team',
    });
    assert.equal(relRes.title, '服务商对账单与结算单上线');

    const specRes = await post(`/api/projects/${projectId}/specs/extract-candidates`, {
      kind: 'glossary',
    });
    assert.equal(specRes.candidates.length, 1);
    assert.equal(specRes.candidates[0].key, 'statement_bill');

    const pageSpecRes = await post(`/api/projects/${projectId}/pages/${pageId}/polish-spec`, {});
    assert.match(pageSpecRes.specMd, /对账单列表/);
    assert.equal(pageSpecRes.changeNote, '新增对账单列表与状态筛选');
  });
});
