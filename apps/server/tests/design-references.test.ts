import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { outbound } from '../src/utils/outbound.js';
import { executeProductTool } from '../src/modules/mcp/server.js';
import {
  handleGetDesignReference,
  handleSearchDesignReferences
} from '../src/modules/mcp/handlers/design-reference-handlers.js';
import { ensureDefaultDesignReferenceSource } from '../src/modules/design-references/service.js';

describe('design references library & curated skills catalog', () => {
  let app: FastifyInstance;
  let projectId: string;
  let originalFetch: typeof outbound.fetch;

  before(async () => {
    originalFetch = outbound.fetch;
    app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
    const res = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Design Ref Test', slug: 'design-ref-test' }
    });
    assert.equal(res.statusCode, 201, res.body);
    projectId = res.json().id;
  });

  after(async () => {
    outbound.fetch = originalFetch;
    await app.close();
  });

  it('seeds default SpaceDesign source idempotently', async () => {
    ensureDefaultDesignReferenceSource(app.db);
    ensureDefaultDesignReferenceSource(app.db);
    const res1 = await app.inject({ method: 'GET', url: '/api/design-references/sources' });
    assert.equal(res1.statusCode, 200, res1.body);
    const sources1 = res1.json().sources;
    assert.equal(sources1.length, 1);
    assert.equal(sources1[0].id, 'src_awesome_design');
    assert.equal(sources1[0].repoOwner, 'SpaceZephyr');
    assert.equal(sources1[0].repoName, 'awesome-design-for-agents');
    assert.equal(sources1[0].branch, 'main');

    const res2 = await app.inject({ method: 'GET', url: '/api/design-references/sources' });
    assert.equal(res2.json().sources.length, 1);
  });

  it('syncs index.json and skills.json via outbound.fetch, filters, and lazily caches Markdown detail', async () => {
    const fetchCalls: string[] = [];
    outbound.fetch = (async (rawUrl: string) => {
      fetchCalls.push(rawUrl);
      if (rawUrl.endsWith('/data/index.json')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'linear-inbox',
                title: 'Linear Inbox Triage',
                category: 'Workspace',
                categoryZh: '工作台布局',
                categorySlug: 'workspace',
                creator: 'Linear',
                sourceUrl: 'https://linear.app',
                cardUrl: 'https://spacedesign.example/cards/linear-inbox',
                poster: 'https://spacedesign.example/posters/linear.png',
                video: '',
                file: 'cases/linear-inbox.md',
                tags: ['keyboard', 'triage'],
                tagsZh: ['快捷键', '分诊'],
                summary: '紧凑单行列表与键盘优先分诊流'
              },
              {
                id: 'stripe-checkout',
                title: 'Stripe Checkout Rhythm',
                category: 'Checkout',
                categoryZh: '结账与支付',
                categorySlug: 'checkout',
                creator: 'Stripe',
                sourceUrl: 'https://stripe.com',
                cardUrl: '',
                poster: '',
                video: '',
                file: 'cases/stripe-checkout.md',
                tags: ['forms', 'micro-interaction'],
                tagsZh: ['表单', '微交互'],
                summary: '渐进式表单校验与微动效反馈'
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (rawUrl.endsWith('/data/skills.json')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'skill-ui-rhythm',
                name: 'UI Motion Rhythm',
                category: 'Motion',
                categoryZh: '动效节奏',
                author: 'SpaceDesign',
                repo: 'SpaceZephyr/awesome-design-for-agents',
                url: 'https://github.com/SpaceZephyr/awesome-design-for-agents',
                summary: '微交互时序与缓动曲线指南'
              }
            ]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (rawUrl.endsWith('/cases/linear-inbox.md')) {
        return new Response('# Linear Inbox\n\n## 排版层次\n保持高密度信息对齐与明确焦点态。', {
          status: 200,
          headers: { 'content-type': 'text/markdown' }
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof outbound.fetch;

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/design-references/sources/src_awesome_design/sync'
    });
    assert.equal(syncRes.statusCode, 200, syncRes.body);
    const syncBody = syncRes.json();
    assert.equal(syncBody.syncedReferences, 2);
    assert.equal(syncBody.syncedSkills, 1);
    assert.equal(syncBody.source.lastError, null);
    assert.ok(syncBody.source.lastSyncedAt);

    // Search + category filtering (lightweight list: no detailMarkdown)
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/design-references?category=workspace&query=linear'
    });
    assert.equal(listRes.statusCode, 200, listRes.body);
    const listBody = listRes.json();
    assert.equal(listBody.total, 1);
    assert.equal(listBody.items[0].title, 'Linear Inbox Triage');
    assert.equal(listBody.items[0].detailMarkdown, undefined);
    assert.equal(listBody.items[0].hasDetail, false);
    const linearId = listBody.items[0].id as string;

    // Curated skills list
    const skillsRes = await app.inject({
      method: 'GET',
      url: '/api/design-references/curated-skills?query=motion'
    });
    assert.equal(skillsRes.statusCode, 200, skillsRes.body);
    assert.equal(skillsRes.json().total, 1);
    assert.equal(skillsRes.json().items[0].name, 'UI Motion Rhythm');

    // Lazy Markdown detail fetch + caching
    const detailCallsBefore = fetchCalls.filter((u) => u.endsWith('/cases/linear-inbox.md')).length;
    assert.equal(detailCallsBefore, 0);

    const detail1 = await app.inject({ method: 'GET', url: `/api/design-references/${linearId}` });
    assert.equal(detail1.statusCode, 200, detail1.body);
    assert.match(detail1.json().reference.detailMarkdown, /排版层次/);
    assert.ok(detail1.json().reference.detailFetchedAt);
    assert.equal(fetchCalls.filter((u) => u.endsWith('/cases/linear-inbox.md')).length, 1);

    // Second fetch uses DB cache, no extra outbound call
    const detail2 = await app.inject({ method: 'GET', url: `/api/design-references/${linearId}` });
    assert.equal(detail2.statusCode, 200, detail2.body);
    assert.match(detail2.json().reference.detailMarkdown, /排版层次/);
    assert.equal(fetchCalls.filter((u) => u.endsWith('/cases/linear-inbox.md')).length, 1);

    // Re-sync preserves cached detail_markdown
    const resync = await app.inject({
      method: 'POST',
      url: '/api/design-references/sources/src_awesome_design/sync'
    });
    assert.equal(resync.statusCode, 200, resync.body);
    const afterResync = await app.inject({ method: 'GET', url: `/api/design-references/${linearId}` });
    assert.match(afterResync.json().reference.detailMarkdown, /排版层次/);
    assert.equal(fetchCalls.filter((u) => u.endsWith('/cases/linear-inbox.md')).length, 1);
  });

  it('supports custom references CRUD, source CRUD, and project pinning', async () => {
    // Source validation & CRUD
    const badSrc = await app.inject({
      method: 'POST',
      url: '/api/design-references/sources',
      payload: { repoOwner: '../bad', repoName: 'repo' }
    });
    assert.equal(badSrc.statusCode, 400);

    const createdSrc = await app.inject({
      method: 'POST',
      url: '/api/design-references/sources',
      payload: { name: 'Team Curated', repoOwner: 'acme-design', repoName: 'refs', branch: 'main' }
    });
    assert.equal(createdSrc.statusCode, 201, createdSrc.body);
    const srcId = createdSrc.json().source.id as string;

    const dupSrc = await app.inject({
      method: 'POST',
      url: '/api/design-references/sources',
      payload: { repoOwner: 'acme-design', repoName: 'refs', branch: 'main' }
    });
    assert.equal(dupSrc.statusCode, 409);

    const delSrc = await app.inject({ method: 'DELETE', url: `/api/design-references/sources/${srcId}` });
    assert.equal(delSrc.statusCode, 200);

    // Custom reference CRUD
    const createRef = await app.inject({
      method: 'POST',
      url: '/api/design-references',
      payload: {
        title: '内部数据看板排版规范',
        category: 'Dashboard',
        categoryZh: '数据看板',
        tagsZh: ['KPI', '栅格'],
        summary: '4列 KPI 卡片与折线图留白比例参考',
        detailMarkdown: '# KPI 卡片\n保持 16px 栅格间距。'
      }
    });
    assert.equal(createRef.statusCode, 201, createRef.body);
    const refId = createRef.json().reference.id as string;
    assert.equal(createRef.json().reference.isCustom, true);

    // Pin to project
    const pinRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/design-references/${refId}`,
      payload: { pinned: true, note: '本迭代首页参考' }
    });
    assert.equal(pinRes.statusCode, 200, pinRes.body);
    assert.equal(pinRes.json().pinned, true);

    const pinnedList = await app.inject({
      method: 'GET',
      url: `/api/design-references?projectId=${projectId}&pinnedOnly=1`
    });
    assert.equal(pinnedList.statusCode, 200, pinnedList.body);
    assert.equal(pinnedList.json().total, 1);
    assert.equal(pinnedList.json().items[0].id, refId);
    assert.equal(pinnedList.json().items[0].pinned, true);
    assert.equal(pinnedList.json().items[0].pinNote, '本迭代首页参考');

    // Unpin
    const unpinRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/design-references/${refId}`,
      payload: { pinned: false }
    });
    assert.equal(unpinRes.statusCode, 200);
    const pinnedAfter = await app.inject({
      method: 'GET',
      url: `/api/design-references?projectId=${projectId}&pinnedOnly=1`
    });
    assert.equal(pinnedAfter.json().total, 0);

    // Delete custom reference
    const delRef = await app.inject({ method: 'DELETE', url: `/api/design-references/${refId}` });
    assert.equal(delRef.statusCode, 200);
    const missingRef = await app.inject({ method: 'GET', url: `/api/design-references/${refId}` });
    assert.equal(missingRef.statusCode, 404);
  });

  it('exposes search_design_references and get_design_reference MCP tools with guardrail', async () => {
    const searchRes = executeProductTool(
      app.db,
      'search_design_references',
      { query: 'Stripe', limit: 5 },
      { actor: 'mcp:test', source: 'session', workbenchRole: 'designer' },
      ''
    );
    assert.equal(searchRes.isError, undefined);
    const searchPayload = JSON.parse(searchRes.content[0].text);
    assert.equal(searchPayload.items.length, 1);
    assert.equal(searchPayload.items[0].title, 'Stripe Checkout Rhythm');
    assert.match(searchPayload.tip, /get_design_reference/);

    const directSearch = handleSearchDesignReferences(app.db, { limit: 15 });
    assert.equal(directSearch.isError, undefined);

    // Mock Markdown fetch for stripe-checkout
    outbound.fetch = (async (rawUrl: string) => {
      if (rawUrl.endsWith('/cases/stripe-checkout.md')) {
        return new Response('# Stripe Checkout\n\n微交互节奏说明。', { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof outbound.fetch;

    const stripeId = searchPayload.items[0].id as string;
    const detailRes = await handleGetDesignReference(app.db, { id: stripeId });
    assert.equal(detailRes.isError, undefined);
    const detailPayload = JSON.parse(detailRes.content[0].text);
    assert.match(detailPayload.detailMarkdown, /微交互节奏说明/);
    assert.equal(
      detailPayload.guardrail,
      '仅作排版层次、微交互节奏与避坑参考；落地时必须严格遵守当前项目的色板 Token、端控件库与 Atomic v2 门禁，严禁照搬外部裸色或外部壳结构。'
    );

    // Verify full /mcp JSON-RPC endpoint for both tools using a product token
    const tokenRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-tokens`,
      payload: { label: 'mcp-design-test', track: 'product' }
    });
    assert.equal(tokenRes.statusCode, 201, tokenRes.body);
    const bearer = tokenRes.json().token as string;

    const listToolsRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${bearer}` },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
    });
    assert.equal(listToolsRes.statusCode, 200, listToolsRes.body);
    const toolNames = (listToolsRes.json().result.tools as Array<{ name: string }>).map((t) => t.name);
    assert.ok(toolNames.includes('search_design_references'));
    assert.ok(toolNames.includes('get_design_reference'));

    const callGetRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${bearer}` },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_design_reference', arguments: { id: stripeId } }
      }
    });
    assert.equal(callGetRes.statusCode, 200, callGetRes.body);
    const rpcPayload = JSON.parse(callGetRes.json().result.content[0].text);
    assert.equal(rpcPayload.id, stripeId);
    assert.match(rpcPayload.detailMarkdown, /微交互节奏说明/);
    assert.match(rpcPayload.guardrail, /Atomic v2 门禁/);
  });

  it('serves GET /api/projects/:id/endpoints/:epId/design.md and get_endpoint_design_md MCP tool with pinned references', async () => {
    // Create an endpoint on projectId
    const epRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints`,
      payload: { name: '运营后台', code: 'admin', kind: 'desktop', brandColor: '#2f45c5' }
    });
    assert.equal(epRes.statusCode, 201, epRes.body);
    const epId = epRes.json().id as string;

    // Apply a preset style kit
    const kitRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/endpoints/${epId}/style-kit`,
      payload: { presetKey: 'mercury-fintech', componentNotes: '优先复用 ProTable 契约。' }
    });
    assert.equal(kitRes.statusCode, 200, kitRes.body);

    // Create and pin a design reference to the project
    const refRes = await app.inject({
      method: 'POST',
      url: '/api/design-references',
      payload: {
        title: '财务对账表微交互',
        category: 'Table',
        categoryZh: '表格交互',
        summary: '金额列右对齐等宽数字与行内快捷筛选'
      }
    });
    assert.equal(refRes.statusCode, 201, refRes.body);
    const pinnedRefId = refRes.json().reference.id as string;

    const pinRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/design-references/${pinnedRefId}`,
      payload: { pinned: true }
    });
    assert.equal(pinRes.statusCode, 200, pinRes.body);

    // 1. Verify REST GET /api/projects/:id/endpoints/:epId/design.md
    const mdRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/endpoints/${epId}/design.md`
    });
    assert.equal(mdRes.statusCode, 200, mdRes.body);
    assert.match(String(mdRes.headers['content-type']), /^text\/markdown; charset=utf-8/i);
    assert.equal(mdRes.headers['cache-control'], 'private, no-cache');
    assert.equal(mdRes.headers['vary'], 'Cookie, Authorization');
    assert.equal(mdRes.headers['x-content-type-options'], 'nosniff');
    assert.match(mdRes.body, /# DESIGN\.md — Design Ref Test \/ 运营后台/);
    assert.match(mdRes.body, /## 2\. Color Roles & CSS Variables/);
    assert.match(mdRes.body, /--ui-primary/);
    assert.match(mdRes.body, /## 7\. Pinned Design References/);
    assert.match(mdRes.body, /财务对账表微交互/);
    assert.match(mdRes.body, /优先复用 ProTable 契约/);

    // 2. Verify get_endpoint_design_md via /mcp JSON-RPC (product token)
    const tokenRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-tokens`,
      payload: { label: 'mcp-design-md-test', track: 'product' }
    });
    assert.equal(tokenRes.statusCode, 201, tokenRes.body);
    const bearer = tokenRes.json().token as string;

    const listToolsRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${bearer}` },
      payload: { jsonrpc: '2.0', id: 10, method: 'tools/list', params: {} }
    });
    assert.equal(listToolsRes.statusCode, 200, listToolsRes.body);
    const toolNames = (listToolsRes.json().result.tools as Array<{ name: string }>).map((t) => t.name);
    assert.ok(toolNames.includes('get_endpoint_design_md'));

    const callRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${bearer}` },
      payload: {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'get_endpoint_design_md', arguments: { projectId, endpointId: epId } }
      }
    });
    assert.equal(callRes.statusCode, 200, callRes.body);
    const rpcRes = callRes.json().result;
    assert.equal(rpcRes.isError, undefined);
    const payload = JSON.parse(rpcRes.content[0].text);
    assert.equal(payload.projectId, projectId);
    assert.equal(payload.endpointId, epId);
    assert.equal(payload.presetKey, 'mercury-fintech');
    assert.equal(payload.pinnedReferenceCount, 1);
    assert.equal(payload.designMd, mdRes.body);

    // 3. Verify work-order brief includes pinned references and DESIGN.md pointer
    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/work-orders`,
      payload: { title: '对账页改版', workflowType: 'prototype' }
    });
    assert.equal(woRes.statusCode, 201, woRes.body);
    const briefRes = await app.inject({
      method: 'GET',
      url: `/api/work-orders/${woRes.json().workOrder.id}/brief`
    });
    assert.equal(briefRes.statusCode, 200, briefRes.body);
    const fullBrief = briefRes.json().fullBrief as string;
    assert.match(fullBrief, /### 本项目推荐设计参考/);
    assert.match(fullBrief, /财务对账表微交互/);
    assert.match(fullBrief, /get_endpoint_design_md\(endpointId\)/);
  });
});
