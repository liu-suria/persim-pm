import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';

// Each entry point starts with an empty project. These are the persisted rows from v2.14.
for (const source of ['rest-project', 'rest-flat', 'mcp'] as const) {
  it(`preserves requirement and page writes through ${source}`, async t => {
    const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
    t.after(() => app.close());
    const isMcp = source === 'mcp';
    const isFlat = source === 'rest-flat';

    async function rest(method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown>, status?: number) {
      const res = await app.inject({ method, url, payload });
      assert.equal(res.statusCode, status ?? (method === 'POST' ? 201 : 200), res.body);
      return res.json();
    }
    const { id: projectId } = await rest('POST', '/api/projects', { name: 'Commands', slug: 'commands' });
    const project = '/api/projects/' + projectId;
    const { id: endpointId } = await rest('POST', project + '/endpoints', {
      name: 'Mobile', code: 'user', kind: 'miniprogram', codePrefix: 'C'
    });
    const { token } = await rest('POST', project + '/dev-tokens', { label: 'Commands', track: 'product' });
    async function mcp(name: string, args: Record<string, unknown>, error = false) {
      const res = await app.inject({
        method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
      });
      assert.equal(res.statusCode, 200, res.body);
      const result = res.json().result;
      assert.equal(result.isError, error ? true : undefined, result.content[0].text);
      assert.equal(result.content.length, 1);
      assert.equal(result.content[0].type, 'text');
      return JSON.parse(result.content[0].text);
    }

    function row(table: 'requirements' | 'pages', id: string) {
      const saved = app.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
      assert.ok(saved);
      const { created_at, updated_at, ...fields } = saved;
      assert.equal(new Date(String(created_at)).toISOString(), created_at);
      assert.equal(new Date(String(updated_at)).toISOString(), updated_at);
      return fields;
    }

    const sentinel = '2000-01-01T00:00:00.000Z';
    function resetProjectTime() {
      app.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(sentinel, projectId);
    }
    function checkUpdateEffects(table: 'requirements' | 'pages', id: string, from: string, to: string) {
      const updated = app.db.prepare(`SELECT updated_at FROM ${table} WHERE id = ?`).get(id)?.updated_at;
      const projectTime = app.db.prepare('SELECT updated_at FROM projects WHERE id = ?').get(projectId)?.updated_at;
      assert.equal(projectTime, isMcp ? sentinel : updated);
      const audit = app.db.prepare("SELECT actor, payload_json FROM audit_logs WHERE entity_id = ? AND action = 'review.status_changed'").all(id);
      assert.equal(audit.length, isMcp ? 0 : 1);
      if (!isMcp) {
        assert.equal(audit[0].actor, 'pm');
        const payload = JSON.parse(String(audit[0].payload_json));
        assert.deepEqual([payload.from, payload.to, payload.origin], [from, to, 'workbench']);
      }
    }

    const reqTool = 'create_or_update_requirement';
    const input = { title: ' 需求 ', summary: ' 初稿 ', status: 'draft', endpointIds: [endpointId, endpointId, ' '], jtbdJson: '{}' };
    const created = isMcp ? await mcp(reqTool, { projectId, title: input.title, summary: input.summary, endpointIds: input.endpointIds })
      : await rest('POST', project + '/requirements', input);
    const reqId = isMcp ? created.requirement.id : created.id;
    if (isMcp) {
      assert.deepEqual(created, {
        ok: true, createdNew: true, docMode: 'prd', revision: null, prdSaved: false, prdScore: null,
        requirement: {
          // Status is human-only: the agent's requested 'draft' is ignored.
          id: reqId, project_id: projectId, code: 'REQ-001', title: '需求', status: 'draft',
          priority: 'p1', doc_mode: 'prd', summary: '初稿', docMode: 'prd'
        }
      });
    }
    const expectedReq = {
      id: reqId, project_id: projectId, code: 'REQ-001', title: '需求', summary: '初稿', status: 'draft',
      review_status: 'organizing', priority: 'p1', doc_mode: 'prd',
      endpoint_id: endpointId, endpoint_ids_json: JSON.stringify([endpointId]), jtbd_json: isMcp ? null : '{}',
      confirmed_version: 0, confirmed_at: null, prd_score: null, pinned: 0, risk_flags_json: '[]', deleted_at: null, deletion_batch: null
    };
    assert.deepEqual(row('requirements', reqId), expectedReq);
    const reqPath = (isFlat ? '/api' : project) + '/requirements/' + reqId;
    const reqPatch = { title: ' 定稿 ', status: 'shipped', priority: 'p0', docMode: 'quick_spec', pinned: true };
    resetProjectTime();
    if (isMcp) await mcp(reqTool, { requirementId: reqId, title: reqPatch.title, priority: reqPatch.priority, docMode: reqPatch.docMode });
    else await rest('PATCH', reqPath, reqPatch);
    assert.deepEqual(row('requirements', reqId), {
      ...expectedReq, title: '定稿', status: isMcp ? 'draft' : 'shipped', priority: 'p0', doc_mode: 'quick_spec',
      review_status: isMcp ? 'organizing' : 'done', pinned: isMcp ? 0 : 1
    });

    checkUpdateEffects('requirements', reqId, 'organizing', 'done');

    const invalid = { title: 'Invalid', status: 'bad', priority: 'bad' };
    const error = isMcp ? await mcp(reqTool, { title: invalid.title, priority: invalid.priority, projectId }, true)
      : await rest('POST', project + '/requirements', invalid, 400);
    // MCP tools report a refusal with its status, like every other tool error.
    assert.deepEqual(error, isMcp ? { error: '无效的优先级：bad', status: 400 } : { error: '无效的需求状态：bad' });

    const pageTool = 'create_or_update_page';
    const pageInput = {
      title: ' 首页 ', menuPath: ' /home ', isReusable: true, changeRole: 'modified',
      changeNote: ' 改版 ', specMd: ' 描述 '
    };
    const pageId = isMcp
      ? (await mcp(pageTool, { requirementId: reqId, ...pageInput })).page.id
      : (await rest('POST', reqPath + '/pages', pageInput)).id;
    const expectedPage = {
      id: pageId, project_id: projectId, requirement_id: reqId, endpoint_id: endpointId, title: '首页',
      code: isMcp ? 'PG-001' : 'C-001-v1', base_code: isMcp ? '' : 'C-001', version_num: 1,
      entry_file: isMcp ? 'index.html' : 'c-001-v1.html', canonical_key: isMcp ? '' : endpointId + '::c-001',
      legacy_code: '', is_reusable: source === 'rest-project' ? 0 : 1,
      spec_md: source === 'rest-project' ? '' : '描述', change_note: source === 'rest-project' ? '' : '改版',
      change_role: source === 'rest-project' ? 'new' : 'modified', menu_path: '/home', source_page_id: null,
      review_status: 'organizing', confirmed_version: 0, confirmed_at: null, sort_order: 0,
      deleted_at: null, deletion_batch: null, change_items_json: '[]',
      ui_library_version: 0, ui_components_json: '[]', ui_library_usage_json: '{}'
    };
    assert.deepEqual(row('pages', pageId), expectedPage);
    const pagePatch = {
      title: ' 更新 ', sortOrder: 3.5, changeRole: 'context', reviewStatus: 'draft',
      endpointId: null, baseCode: 'v0', specMd: ' 新版 '
    };
    resetProjectTime();
    if (isMcp) await mcp(pageTool, { requirementId: reqId, code: expectedPage.code, title: pagePatch.title, changeRole: pagePatch.changeRole, specMd: pagePatch.specMd });
    else await rest('PATCH', '/api/pages/' + pageId, pagePatch);
    assert.deepEqual(row('pages', pageId), {
      ...expectedPage, title: '更新', change_role: 'context', spec_md: '新版', review_status: isMcp ? 'organizing' : 'draft',
      endpoint_id: isMcp ? endpointId : null, sort_order: isMcp ? 0 : 4,
      base_code: isMcp ? '' : 'V0'
    });
    checkUpdateEffects('pages', pageId, 'organizing', 'draft');
    const rejected = { title: '拒绝', changeRole: 'unknown' };
    assert.deepEqual(isMcp ? await mcp(pageTool, { pageId, ...rejected }, true)
      : await rest('PATCH', '/api/pages/' + pageId, rejected, 400), { error: '无效的页面变更角色：unknown', ...(isMcp ? { status: 400 } : {}) });
    assert.equal(row('pages', pageId).title, '更新');

    if (isMcp) {
      const { workOrder } = await rest('POST', project + '/work-orders', { title: '工单标题', goal: '来自工单', priority: 'p0' });
      const linked = await mcp(reqTool, { workOrderId: workOrder.id, prdMarkdown: '# PRD' });
      assert.equal(linked.prdSaved, true);
      assert.ok(linked.revision && linked.lint);
      const req = linked.requirement;
      assert.deepEqual([req.title, req.summary, req.priority], ['工单标题', '来自工单', 'p0']);
      const page = await mcp(pageTool, { workOrderId: workOrder.id, title: '关联页面' });
      const order = app.db.prepare('SELECT requirement_id, page_id, pipeline_json FROM work_orders WHERE id = ?').get(workOrder.id);
      assert.equal(order?.requirement_id, req.id);
      assert.equal(order?.page_id, page.page.id);
      const { outputs } = JSON.parse(String(order.pipeline_json));
      assert.deepEqual(outputs.map((o: { type: string; id: string }) => [o.type, o.id]),
        [['requirement', req.id], ['prd', req.id], ['page', page.page.id]]);
    }
  });
}
