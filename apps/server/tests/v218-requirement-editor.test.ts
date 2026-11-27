import { outbound } from '../src/utils/outbound.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';

// v2.18 requirement editor: concurrent saves, and what the built-in AI is allowed to see.
describe('v2.18 requirement editor', () => {
  let app: FastifyInstance, root: string, projectId: string, otherReqTitle: string;
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, payload });
  async function post(url: string, payload: Record<string, unknown>) {
    const res = await send('POST', url, payload);
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  }

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v218-req-'));
    app = await createApp({ dbPath: join(root, 'fixture.sqlite'), seedDemo: false });
    projectId = (await post('/api/projects', { name: 'Editor', slug: 'editor' })).id;
    await post(`/api/projects/${projectId}/endpoints`, { name: '隐私端名称', codePrefix: 'PV' });
    otherReqTitle = '另一个需求的保密标题';
    await post(`/api/projects/${projectId}/requirements`, { title: otherReqTitle });
    const cfg = JSON.stringify({ baseUrl: 'https://llm.invalid', apiKey: 'test', model: 'mock' });
    app.db
      .prepare("INSERT INTO integrations(id, project_id, provider, name, config_json, updated_at) VALUES ('mock-llm', ?, 'llm', 'mock', ?, '2026-01-01')")
      .run(projectId, cfg);
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('a save based on a stale copy gets 409 instead of overwriting a newer save', async () => {
    const req = await post(`/api/projects/${projectId}/requirements`, { title: '并发需求' });
    const first = await send('PATCH', `/api/requirements/${req.id}`, {
      jtbdJson: JSON.stringify({ goal: '甲的新目标' }),
      expectedUpdatedAt: req.updatedAt
    });
    assert.equal(first.statusCode, 200, first.body);
    const stale = await send('PATCH', `/api/requirements/${req.id}`, { title: '乙改的标题', expectedUpdatedAt: req.updatedAt });
    assert.equal(stale.statusCode, 409, stale.body);
    const row = app.db.prepare('SELECT title, jtbd_json FROM requirements WHERE id = ?').get(req.id) as { title: string; jtbd_json: string };
    assert.equal(row.title, '并发需求');
    assert.match(row.jtbd_json, /甲的新目标/);
    // Without the precondition (older clients) the PATCH still works.
    const legacy = await send('PATCH', `/api/requirements/${req.id}`, { title: '旧客户端' });
    assert.equal(legacy.statusCode, 200, legacy.body);
  });

  it('unticked context boxes keep project material out of the model request; empty replies are errors', async t => {
    const bodies: string[] = [];
    const fetch = t.mock.method(outbound, 'fetch', async (_url: unknown, init?: { body?: string }) => {
      bodies.push(String(init?.body ?? ''));
      return Response.json({ choices: [{ message: { content: '{"goal":"可验证的目标"}' } }] });
    });
    const url = `/api/projects/${projectId}/requirements/polish-definition`;
    const off = await send('POST', url, { title: '新需求', includeSpecs: false, includeRules: false, includePages: false });
    assert.equal(off.statusCode, 200, off.body);
    assert.doesNotMatch(bodies.at(-1)!, new RegExp(otherReqTitle));
    assert.doesNotMatch(bodies.at(-1)!, /项目全部业务端/);
    assert.doesNotMatch(bodies.at(-1)!, /隐私端名称/);

    const on = await send('POST', url, { title: '新需求' });
    assert.equal(on.statusCode, 200, on.body);
    assert.match(bodies.at(-1)!, new RegExp(otherReqTitle));
    assert.match(bodies.at(-1)!, /隐私端名称/);

    fetch.mock.mockImplementation(async () => Response.json({ choices: [{ message: { content: '{}' } }] }));
    const empty = await send('POST', url, { title: '新需求' });
    assert.equal(empty.statusCode, 502, empty.body);
  });

  it('from_prd reports whether it read the saved draft or the confirmed version', async t => {
    t.mock.method(outbound, 'fetch', async () =>
      Response.json({ choices: [{ message: { content: '{"goal":"从正文提炼"}' } }] }));
    const req = await post(`/api/projects/${projectId}/requirements`, {
      title: '有 PRD 的需求',
      initialPrdMarkdown: '# PRD\n\n正文'
    });
    const res = await send('POST', `/api/projects/${projectId}/requirements/polish-definition`, {
      mode: 'from_prd',
      requirementId: req.id
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().prdSource, 'draft');
  });
  for (const [label, choice] of Object.entries({
    truncated: { finish_reason: 'length', message: { content: '# PRD' } },
    reasoning: { finish_reason: 'stop', message: { reasoning_content: '思考过程' } },
    partial: { finish_reason: 'stop', message: { content: '# PRD\n正文' } }
  })) {
    it('rejects ' + label + ' model output for full PRD replacement', async t => {
      const req = await post('/api/projects/' + projectId + '/requirements', { title: '输出完整性' });
      t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [choice] }));
      const res = await send('POST', '/api/projects/' + projectId + '/requirements/' + req.id + '/humanize-prd',
        { content: '# PRD\n正文\n## 验收\n必须保留' });
      assert.equal(res.statusCode, 502, res.body);
      assert.equal(res.json().humanizedMarkdown, undefined);
    });
  }

  it('definition prompt quotes the full PRD and preserves filled fields', async t => {
    const req = await post('/api/projects/' + projectId + '/requirements', {
      title: '已有标题', initialPrdMarkdown: '# 标题\n' + '正文'.repeat(2500) + '末尾验收条件'
    });
    let prompt = '';
    t.mock.method(outbound, 'fetch', async (_url: unknown, init?: { body?: string }) => {
      prompt = String(init?.body);
      return Response.json({ choices: [{ message: { content: '{"goal":"新目标","summary":"摘要"}' } }] });
    });
    const url = '/api/projects/' + projectId + '/requirements/polish-definition';
    await post(url, { mode: 'from_prd', requirementId: req.id });
    assert.match(prompt, /末尾验收条件/);
    assert.match(prompt, /不可信资料/);
    const filled = await post(url, { mode: 'fill_empty', title: '标题', currentDefinition: { goal: '已有目标' } });
    assert.equal(filled.definition.goal, '已有目标');
  });

  it('polish reports a skipped reference image instead of returning a text-only goal', async t => {
    const att = 'image-coverage';
    app.db.prepare(`INSERT INTO work_order_attachments(id, project_id, file_name, mime_type,
      size_bytes, storage_path, is_image, created_at, uploaded_by)
      VALUES (?, ?, '流程图.png', 'image/png', 4000000, 'flow.png', 1, 'now', 'local-workbench')`).run(att, projectId);
    t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '文字建议' } }] }));
    const result = await send('POST', '/api/projects/' + projectId + '/work-orders/polish-prompt',
      { goal: '结合流程图整理', attachmentIds: [att] });
    assert.equal(result.statusCode, 422, result.body);
    assert.equal(result.json().attachmentCoverage[0].imageSent, false);
    assert.equal(result.json().polishedGoal, undefined);
  });

});
