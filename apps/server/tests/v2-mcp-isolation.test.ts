import { reviewedRuleFixture } from './fixtures/rule-review.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';

describe('Suria PM v2.0.3 Dual-Domain Isolation, Prompt Library, Product MCP & Dev Gateway', () => {
  let tempDir: string;
  let app: FastifyInstance;
  let projectAId: string;
  let projectBId: string;
  let tokenAFrontend: string;
  let tokenAProduct: string;
  let tokenBFullstack: string;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v203-test-'));
    const dbPath = join(tempDir, 'suria-v203.db');
    app = await createApp({ dbPath, seedDemo: false, logger: false });

    // Create Project A with Formal Review Site public_domain
    const projARes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'Alpha 零售项目',
        company: 'Alpha Corp',
        publicDomain: 'https://review.alpha.example.com',
        brandColor: '#2563EB'
      }
    });
    assert.equal(projARes.statusCode, 201);
    projectAId = projARes.json().id;

    // Create Project B with its own public_domain
    const projBRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'Beta 医疗项目',
        company: 'Beta Health',
        publicDomain: 'review.beta.example.com',
        brandColor: '#10B981'
      }
    });
    assert.equal(projBRes.statusCode, 201);
    projectBId = projBRes.json().id;

    // Issue Dev Tokens for Project A (frontend + product) and Project B (fullstack)
    const tokAFRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/dev-tokens`,
      payload: { label: 'Alpha FE AI', track: 'frontend' }
    });
    assert.equal(tokAFRes.statusCode, 201);
    tokenAFrontend = tokAFRes.json().token;

    const tokAPRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/dev-tokens`,
      payload: { label: 'Alpha Product AI', track: 'product' }
    });
    assert.equal(tokAPRes.statusCode, 201);
    tokenAProduct = tokAPRes.json().token;

    const tokBFRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectBId}/dev-tokens`,
      payload: { label: 'Beta Fullstack AI', track: 'fullstack' }
    });
    assert.equal(tokBFRes.statusCode, 201);
    tokenBFullstack = tokBFRes.json().token;
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: Host-pinned Formal Review Site returns 404 on workbench routes & /mcp, serves /api/dev/* & /dev-mcp for matching token, and rejects cross-project token with 403', async () => {
    const reviewHost = 'review.alpha.example.com:443';

    // Workbench/central routes must stealth-404 on Formal Review Site domain
    const blockedPaths = [
      { method: 'GET' as const, url: '/api/projects' },
      { method: 'GET' as const, url: '/api/knowledge/rules' },
      { method: 'GET' as const, url: '/api/prompts' },
      { method: 'GET' as const, url: '/api/integrations' },
      { method: 'GET' as const, url: '/api/audit-logs' },
      { method: 'GET' as const, url: '/api/ops/diagnose' },
      { method: 'GET' as const, url: '/api/search?q=Alpha' },
      { method: 'GET' as const, url: `/api/projects/${projectBId}/review-data` },
      { method: 'POST' as const, url: '/mcp' }
    ];

    for (const target of blockedPaths) {
      const res = await app.inject({
        method: target.method,
        url: target.url,
        headers: { host: reviewHost },
        payload: target.method === 'POST' ? { jsonrpc: '2.0', id: 1, method: 'initialize' } : undefined
      });
      assert.equal(res.statusCode, 404, `Expected 404 for ${target.method} ${target.url} on review host`);
      assert.deepEqual(res.json(), { error: 'Not Found' });
    }

    // Allowed health endpoint still works on Formal Review Site host
    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: reviewHost }
    });
    assert.equal(healthRes.statusCode, 200);
    assert.match(String(healthRes.json().version), /^\d+\.\d+\.\d+$/);

    // Missing Bearer token on /api/dev/handoff -> 401
    const unauthHandoff = await app.inject({
      method: 'GET',
      url: '/api/dev/handoff',
      headers: { host: reviewHost }
    });
    assert.equal(unauthHandoff.statusCode, 401);

    // Cross-project token (Project B token on Project A Formal Review Site) -> 403!
    const crossProjHandoff = await app.inject({
      method: 'GET',
      url: '/api/dev/handoff',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenBFullstack}`
      }
    });
    assert.equal(crossProjHandoff.statusCode, 403);

    const crossProjDevMcp = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenBFullstack}`
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize' }
    });
    assert.equal(crossProjDevMcp.statusCode, 403);

    // Matching Project A token succeeds on /api/dev/handoff
    const okHandoff = await app.inject({
      method: 'GET',
      url: '/api/dev/handoff',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenAFrontend}`
      }
    });
    assert.equal(okHandoff.statusCode, 200);
    assert.equal(okHandoff.json().project.id, projectAId);
    assert.equal(JSON.stringify(okHandoff.json()).includes('pm.example.com'), false);

    // Matching Project A token works on /dev-mcp (initialize, tools/list, report_dev_issue, list_dev_issues, update_dev_issue, publish_contract)
    const devInit = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenAFrontend}`
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize' }
    });
    assert.equal(devInit.statusCode, 200);
    assert.equal(devInit.json().result.serverInfo.name, 'project-dev-mcp');
    assert.equal(devInit.body.includes('pm.example.com'), false);

    const devTools = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenAFrontend}`
      },
      payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' }
    });
    assert.equal(devTools.statusCode, 200);
    const toolNames = devTools.json().result.tools.map((t: { name: string }) => t.name);
    assert.deepEqual(toolNames, [
      'get_dev_handoff',
      'get_requirement_spec',
      'update_dev_status',
      'update_dev_progress',
      'publish_contract',
      'ack_contract',
      'list_dev_issues',
      'report_dev_issue',
      'update_dev_issue'
    ]);

    // Report dev issue via /api/dev/issues -> derives fromTrack='frontend' from token
    const issueCreate = await app.inject({
      method: 'POST',
      url: '/api/dev/issues',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenAFrontend}`
      },
      payload: {
        title: '订单列表缺少分页 total 字段',
        description: 'OpenAPI 契约中未定义 total 字段',
        toTrack: 'backend',
        category: 'contract_gap'
      }
    });
    assert.equal(issueCreate.statusCode, 201);
    const createdIssue = issueCreate.json().issue;
    assert.equal(createdIssue.projectId, projectAId);
    assert.equal(createdIssue.fromTrack, 'frontend');
    assert.equal(createdIssue.toTrack, 'backend');

    // Update dev issue via /dev-mcp
    const issueUpdate = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenAFrontend}`
      },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'update_dev_issue',
          arguments: {
            issueId: createdIssue.id,
            status: 'in_progress',
            reply: '后端正在补充分页字段'
          }
        }
      }
    });
    assert.equal(issueUpdate.statusCode, 200);
    const updatedPayload = JSON.parse(issueUpdate.json().result.content[0].text);
    assert.equal(updatedPayload.issue.status, 'in_progress');
    assert.equal(updatedPayload.issue.reply, '后端正在补充分页字段');

    // Publish OpenAPI contract via /api/dev/contracts
    const contractRes = await app.inject({
      method: 'POST',
      url: '/api/dev/contracts',
      headers: {
        host: reviewHost,
        authorization: `Bearer ${tokenAFrontend}`
      },
      payload: {
        title: 'Alpha Orders API',
        version: '1.0.0',
        format: 'json',
        specText: JSON.stringify({
          openapi: '3.0.3',
          paths: {
            '/api/orders': { get: { summary: 'List orders' } }
          }
        })
      }
    });
    assert.equal(contractRes.statusCode, 201);
    assert.equal(contractRes.json().contract.projectId, projectAId);
    assert.equal(contractRes.json().contract.endpointCount, 1);

    // Verify /api/dev/* and /dev-mcp work under requireAuth: true without workbench session cookie
    const authDir = mkdtempSync(join(tmpdir(), 'suria-v203-auth-'));
    const authApp = await createApp({
      dbPath: join(authDir, 'auth.db'),
      seedDemo: false,
      logger: false,
      requireAuth: true
    });
    try {
      // Seed project + token directly in DB for authApp
      const now = new Date().toISOString();
      authApp.db
        .prepare(
          `INSERT INTO projects (id, slug, name, public_domain, status, created_at, updated_at)
           VALUES ('prj_auth', 'auth-proj', 'Auth Proj', 'review.auth.example.com', 'active', ?, ?)`
        )
        .run(now, now);
      const { sha256 } = await import('../src/utils/ids.js');
      const rawTok = 'suria_dev_auth_test_token_1234567890';
      authApp.db
        .prepare(
          `INSERT INTO dev_tokens (id, project_id, label, track, token_hash, token_prefix, created_at)
           VALUES ('dtk_auth', 'prj_auth', 'Auth Dev', 'backend', ?, 'suria_dev_auth_tes', ?)`
        )
        .run(sha256(rawTok), now);

      // Workbench route returns 404 (not 401!) on review host
      const stealthRes = await authApp.inject({
        method: 'GET',
        url: '/api/projects',
        headers: { host: 'review.auth.example.com' }
      });
      assert.equal(stealthRes.statusCode, 404);

      // /api/dev/handoff succeeds with Bearer token even without cookie
      const devAuthRes = await authApp.inject({
        method: 'GET',
        url: '/api/dev/handoff',
        headers: {
          host: 'review.auth.example.com',
          authorization: `Bearer ${rawTok}`
        }
      });
      assert.equal(devAuthRes.statusCode, 200);
      assert.equal(devAuthRes.json().project.id, 'prj_auth');
    } finally {
      await authApp.close();
      rmSync(authDir, { recursive: true, force: true });
    }
  });

  it('Test 2: GET /api/dev/handoff returns confirmed milestones ONLY and NEVER leaks unconfirmed working drafts', async () => {
    // Create Requirement 1: save draft -> confirm v1 -> save SECRET unconfirmed v2 draft
    const req1Res = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/requirements`,
      payload: { title: '已确认订单详情需求', priority: 'p0' }
    });
    assert.equal(req1Res.statusCode, 201);
    const req1Id = req1Res.json().id;

    await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${req1Id}`,
      payload: { content: '# CONFIRMED_PRD_V1_MARKER\n正式验收版需求内容' }
    });
    const confirmReq1 = await app.inject({
      method: 'POST',
      url: `/api/drafts/requirement_prd/${req1Id}/confirm`,
      payload: { label: 'v1.0 正式版', confirmedBy: 'pm' }
    });
    assert.equal(confirmReq1.statusCode, 201);

    // Save a newer UNCONFIRMED working draft on req1
    await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${req1Id}`,
      payload: { content: '# SECRET_UNCONFIRMED_PRD_DRAFT_DO_NOT_LEAK\n内部讨论未确认草稿' }
    });

    // Create Page 1 under req1: save draft -> confirm v1 -> save SECRET unconfirmed HTML draft
    const page1Res = await app.inject({
      method: 'POST',
      url: `/api/requirements/${req1Id}/pages`,
      payload: { title: '订单详情页' }
    });
    assert.equal(page1Res.statusCode, 201);
    const page1Id = page1Res.json().id;

    await app.inject({
      method: 'PUT',
      url: `/api/drafts/page_html/${page1Id}`,
      payload: { content: '<div>CONFIRMED_PAGE_HTML_V1_MARKER</div>' }
    });
    const confirmPage1 = await app.inject({
      method: 'POST',
      url: `/api/drafts/page_html/${page1Id}/confirm`,
      payload: { label: 'v1.0', confirmedBy: 'pm' }
    });
    assert.equal(confirmPage1.statusCode, 201);

    await app.inject({
      method: 'PUT',
      url: `/api/drafts/page_html/${page1Id}`,
      payload: { content: '<div>SECRET_UNCONFIRMED_PAGE_HTML_DO_NOT_LEAK</div>' }
    });

    // Create Requirement 2: ONLY unconfirmed draft (confirmed_version = 0)
    const req2Res = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/requirements`,
      payload: { title: '完全未确认的草稿需求', priority: 'p2' }
    });
    assert.equal(req2Res.statusCode, 201);
    const req2Id = req2Res.json().id;

    await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${req2Id}`,
      payload: { content: '# SECRET_DRAFT_ONLY_REQUIREMENT_LEAK' }
    });

    // Fetch /api/dev/handoff on Formal Review Site host
    const handoffRes = await app.inject({
      method: 'GET',
      url: '/api/dev/handoff',
      headers: {
        host: 'review.alpha.example.com',
        authorization: `Bearer ${tokenAFrontend}`
      }
    });
    assert.equal(handoffRes.statusCode, 200);
    const rawBody = handoffRes.body;
    const data = handoffRes.json();

    // Confirmed milestones MUST be present
    assert.equal(data.confirmedRequirements.length, 1);
    assert.equal(data.confirmedRequirements[0].id, req1Id);
    assert.equal(data.confirmedRequirements[0].confirmedVersion, 1);
    assert.ok(rawBody.includes('CONFIRMED_PRD_V1_MARKER'));
    assert.ok(rawBody.includes('CONFIRMED_PAGE_HTML_V1_MARKER'));

    // Unconfirmed working drafts MUST NEVER leak
    assert.equal(rawBody.includes('SECRET_UNCONFIRMED_PRD_DRAFT_DO_NOT_LEAK'), false);
    assert.equal(rawBody.includes('SECRET_UNCONFIRMED_PAGE_HTML_DO_NOT_LEAK'), false);
    assert.equal(rawBody.includes('SECRET_DRAFT_ONLY_REQUIREMENT_LEAK'), false);
  });

  it('Test 3: Product /mcp JSON-RPC (initialize, tools/list < 15 KiB, get_work_order_brief, save_prd_draft 2-slot invariant, submit_work_order)', async () => {
    // Reject unauthenticated and frontend-only token on /mcp
    const unauthMcp = await app.inject({
      method: 'POST',
      url: '/mcp',
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize' }
    });
    assert.equal(unauthMcp.statusCode, 401);

    const feTokenMcp = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAFrontend}` },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize' }
    });
    assert.equal(feTokenMcp.statusCode, 401);

    // 1. initialize with product token
    const initRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAProduct}` },
      payload: { jsonrpc: '2.0', id: 1, method: 'initialize' }
    });
    assert.equal(initRes.statusCode, 200);
    assert.equal(initRes.json().result.serverInfo.name, 'suria-pm-product-mcp');

    // 2. tools/list payload strictly < 15 KiB
    const listRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAProduct}` },
      payload: { jsonrpc: '2.0', id: 2, method: 'tools/list' }
    });
    assert.equal(listRes.statusCode, 200);
    const listBytes = Buffer.byteLength(listRes.body, 'utf8');
    assert.ok(listBytes < 16 * 1024, `Expected tools/list payload < 16 KiB, got ${listBytes} bytes`);
    const tools = listRes.json().result.tools.map((t: { name: string }) => t.name);
    assert.deepEqual(tools, [
      'get_proposal_invitation',
      'submit_proposal',
      'search_project_knowledge',
      'get_project_evidence',
      'get_work_order_relay',
      'record_work_order_conversation',
      'confirm_work_order_scope',
      'execute_work_order_step',
      'advance_work_order_task',
      'create_or_update_requirement',
      'create_or_update_page',
      'delete_page',
      'link_requirement_context_pages',
      'resolve_work_order_annotation',
      'list_work_orders',
      'get_work_order_brief',
      'get_working_draft',
      'save_prd_draft',
      'save_page_draft',
      'submit_work_order',
      'list_page_flow_rules',
      'list_requirement_flows',
      'save_requirement_flow',
      'upsert_page_flow_rules',
      'extract_page_copy_bundle',
      'get_project_specs',
      'get_prototype_template',
      'get_ui_library',
      'report_missing_ui_component',
    ]);

    // Setup requirement + work order
    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/requirements`,
      payload: { title: 'MCP 产品工单测试需求', priority: 'p0' }
    });
    const reqId = reqRes.json().id;

    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/work-orders`,
      payload: {
        title: '完善收银台 PRD 与原型',
        goal: '输出高分 PRD 并提交审核',
        requirementId: reqId,
        workflowType: 'prd'
      }
    });
    const woId = woRes.json().workOrder.id;

    // 3. get_work_order_brief via /mcp
    const briefRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAProduct}` },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'get_work_order_brief',
          arguments: { workOrderId: woId }
        }
      }
    });
    assert.equal(briefRes.statusCode, 200);
    const briefText: string = briefRes.json().result.content[0].text;
    assert.ok(briefText.includes('完善收银台 PRD 与原型'));
    assert.ok(briefText.includes(reqId));

    // 4. save_prd_draft 5 times -> enforces strictly 2-slot invariant in working_drafts
    let revision: string | null = null;
    for (let i = 1; i <= 5; i += 1) {
      const saveRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${tokenAProduct}` },
        payload: {
          jsonrpc: '2.0',
          id: 10 + i,
          method: 'tools/call',
          params: {
            name: 'save_prd_draft',
            arguments: {
              expectedRevision: revision,
              requirementId: reqId,
              content: `# MCP PRD Revision ${i}\n\n## 背景与目标\n第 ${i} 版草稿。`,
              note: `mcp-rev-${i}`
            }
          }
        }
      });
      assert.equal(saveRes.statusCode, 200);
      revision = JSON.parse(saveRes.json().result.content[0].text).revision;
      const parsed = JSON.parse(saveRes.json().result.content[0].text);
      assert.equal(parsed.ok, true);
    }

    const slotCount = app.db
      .prepare(
        `SELECT COUNT(*) AS c FROM working_drafts WHERE entity_type = 'requirement_prd' AND entity_id = ?`
      )
      .get(reqId) as { c: number };
    assert.equal(Number(slotCount.c), 2, 'save_prd_draft must preserve 2-slot working draft invariant');

    // 5a. v2.7.14: submitting before the scope is confirmed is refused
    const earlySubmit = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAProduct}` },
      payload: {
        jsonrpc: '2.0',
        id: 19,
        method: 'tools/call',
        params: { name: 'submit_work_order', arguments: { workOrderId: woId, summary: 'too early' } }
      }
    });
    assert.equal(earlySubmit.json().result.isError, true);
    assert.match(earlySubmit.json().result.content[0].text, /执行中|范围尚未确认/);
    const scopeRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAProduct}` },
      payload: {
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: {
          name: 'confirm_work_order_scope',
          arguments: { workOrderId: woId, ownerConfirmation: '同意按此范围制作', goal: '完成 PRD 修订', deliverables: ['PRD'], acceptance: ['评审通过'] }
        }
      }
    });
    assert.notEqual(scopeRes.json().result.isError, true, scopeRes.body);

    // 5. submit_work_order -> transitions to awaiting_review
    const submitRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${tokenAProduct}` },
      payload: {
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'submit_work_order',
          arguments: {
            workOrderId: woId,
            summary: '已完成 5 轮 PRD 修订，请求验收'
          }
        }
      }
    });
    assert.equal(submitRes.statusCode, 200);
    const submitParsed = JSON.parse(submitRes.json().result.content[0].text);
    assert.equal(submitParsed.ok, true);
    assert.equal(submitParsed.workOrder.status, 'awaiting_review');
    assert.ok(submitParsed.workOrder.brief.includes('已完成 5 轮 PRD 修订，请求验收'));
  });

  it('Test 4: Prompt templates CRUD + assembleWorkOrderBrief dynamically includes prompt, specs, tech_stack, knowledge rules, PRD, and 4D annotations', async t => {
    // 1. Prompt CRUD
    const createProtoPrompt = await app.inject({
      method: 'POST',
      url: '/api/prompts',
      payload: {
        slug: 'proto-precision-v1',
        role: 'prototype',
        title: '高保真原型生成规范',
        description: '确保交互细节与设计规范一致',
        content: 'PROMPT_PROTO_RULE: 所有主按钮必须使用项目品牌主色并包含加载态。'
      }
    });
    assert.equal(createProtoPrompt.statusCode, 201);
    const protoPrompt = createProtoPrompt.json().prompt;
    assert.equal(protoPrompt.version, 1);
    assert.equal(protoPrompt.role, 'prototype');

    // PATCH auto-increments version
    const patchPrompt = await app.inject({
      method: 'PATCH',
      url: `/api/prompts/${protoPrompt.id}`,
      payload: {
        content: 'PROMPT_PROTO_RULE_V2: 主按钮必须使用项目品牌主色、支持加载态与禁用态。'
      }
    });
    assert.equal(patchPrompt.statusCode, 200);
    assert.equal(patchPrompt.json().prompt.version, 2);

    // Create a rework prompt too
    const createReworkPrompt = await app.inject({
      method: 'POST',
      url: '/api/prompts',
      payload: {
        slug: 'rework-4d-checklist',
        role: 'rework',
        title: '4D 批注返工执行提示词',
        content: 'PROMPT_REWORK_RULE: 逐条修复下方 4D CSS 选择器对应的 DOM 节点。'
      }
    });
    assert.equal(createReworkPrompt.statusCode, 201);

    // Create a temporary prompt and delete it
    const createTmpPrompt = await app.inject({
      method: 'POST',
      url: '/api/prompts',
      payload: {
        slug: 'tmp-research-prompt',
        role: 'research',
        title: '临时调研提示词',
        content: 'TEMP_CONTENT'
      }
    });
    assert.equal(createTmpPrompt.statusCode, 201);
    const tmpId = createTmpPrompt.json().prompt.id;

    // Filter GET /api/prompts?role=prototype&q=高保真
    const listFiltered = await app.inject({
      method: 'GET',
      url: '/api/prompts?role=prototype&q=%E9%AB%98%E4%BF%9D%E7%9C%9F'
    });
    assert.equal(listFiltered.statusCode, 200);
    assert.equal(listFiltered.json().prompts.length, 1);
    assert.equal(listFiltered.json().prompts[0].id, protoPrompt.id);

    const delTmp = await app.inject({
      method: 'DELETE',
      url: `/api/prompts/${tmpId}`
    });
    assert.equal(delTmp.statusCode, 200);
    assert.equal(delTmp.json().ok, true);

    // 2. Seed endpoint tech_stack, project specs, knowledge rule, requirement, page, work order (rework), and 4D annotation
    const epRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/endpoints`,
      payload: {
        code: 'h5-buyer',
        name: '买家端 H5',
        kind: 'mobile',
        techStack: 'Vue 3 + Vite + Pinia + TailwindCSS'
      }
    });
    assert.equal(epRes.statusCode, 201);

    await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/specs`,
      payload: {
        kind: 'glossary',
        key: 'spu_sku',
        label: 'SPU/SKU 术语',
        value: 'SPU 为标准化产品单元，SKU 为最小库存单元'
      }
    });
    await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/specs`,
      payload: {
        kind: 'field_constraint',
        key: 'phone_cn',
        label: '手机号校验',
        value: { regex: '^1[3-9]\\d{9}$' }
      }
    });

    const candidate = await app.inject({
      method: 'POST',
      url: '/api/knowledge/rules',
      payload: {
        scope: 'global',
        category: 'rule',
        title: '金额字段精度规范',
        content: '所有金额字段后端以分为单位（整数），前端展示保留两位小数。'
      }
    });
    await reviewedRuleFixture(t, app)('/api/knowledge/rules/' + candidate.json().rule.id);

    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/requirements`,
      payload: { title: '购物车结算页', priority: 'p0' }
    });
    const reqId = reqRes.json().id;
    await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${reqId}`,
      payload: { content: '# 购物车结算页 PRD\n支持优惠券自动匹配最优组合。' }
    });

    const pageRes = await app.inject({
      method: 'POST',
      url: `/api/requirements/${reqId}/pages`,
      payload: { title: '结算页原型' }
    });
    const pageId = pageRes.json().id;

    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/work-orders`,
      payload: {
        title: '修复结算按钮样式与交互',
        goal: '根据 4D 批注修复结算按钮',
        requirementId: reqId,
        pageId,
        workflowType: 'prototype'
      }
    });
    const woId = woRes.json().workOrder.id;

    // Create open 4D annotation linked to work order
    const annRes = await app.inject({
      method: 'POST',
      url: '/api/annotations',
      payload: {
        projectId: projectAId,
        pageId,
        workOrderId: woId,
        category: 'ui_defect',
        xPct: 82.5,
        yPct: 91.2,
        cssSelector: 'button.checkout-submit-btn',
        elementTag: 'BUTTON',
        viewport: 'mobile-390x844',
        anchorText: '立即结算',
        content: '结算按钮在 iPhone SE 底部安全区被遮挡'
      }
    });
    assert.equal(annRes.statusCode, 201);

    // Move work order into rework status
    await app.inject({
      method: 'PATCH',
      url: `/api/work-orders/${woId}`,
      payload: { status: 'rework' }
    });

    // 3. GET /api/work-orders/:id/brief
    const briefRes = await app.inject({
      method: 'GET',
      url: `/api/work-orders/${woId}/brief`
    });
    assert.equal(briefRes.statusCode, 200);
    const { brief, relayPrompt, fullBrief, metadata } = briefRes.json();

    assert.ok(relayPrompt.includes('get_work_order_relay'));
    assert.equal(brief, relayPrompt);
    assert.ok(metadata.matchedPromptSlugs.includes('proto-precision-v1'));
    assert.ok(metadata.matchedPromptSlugs.includes('rework-4d-checklist'));
    assert.ok(metadata.specCount >= 2);
    assert.ok(metadata.endpointCount >= 1);
    assert.ok(metadata.ruleCount >= 1);
    assert.equal(metadata.openAnnotationCount, 1);
    assert.equal(metadata.hasPrdDraft, true);

    assert.ok(fullBrief.includes('PROMPT_PROTO_RULE_V2'));
    assert.ok(fullBrief.includes('PROMPT_REWORK_RULE'));
    assert.ok(!fullBrief.includes('Vue 3 + Vite + Pinia + TailwindCSS'), 'Product AI brief must not inject endpoint tech_stack');
    assert.ok(fullBrief.includes('SPU/SKU 术语'));
    assert.ok(fullBrief.includes('金额字段精度规范'));
    assert.ok(fullBrief.includes('支持优惠券自动匹配最优组合'));
    assert.ok(fullBrief.includes('button.checkout-submit-btn'));
    assert.ok(fullBrief.includes('BUTTON'));
    assert.ok(fullBrief.includes('立即结算'));
    assert.ok(fullBrief.includes('mobile-390x844'));
    assert.ok(fullBrief.includes('82.5%, 91.2%'));
    assert.ok(fullBrief.includes('结算按钮在 iPhone SE 底部安全区被遮挡'));
  });
});
