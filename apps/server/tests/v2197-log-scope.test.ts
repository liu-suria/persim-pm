import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';

// v2.19.7: who can read a release log follows the requirements and pages it names.
describe('v2.19.7 release-log scope', () => {
  let app: FastifyInstance, root: string, projectId: string, reqA: string, reqB: string;
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => app.inject({ method, url, payload });
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
    const res = await send(method, url, payload);
    assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json();
  }
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v2197-'));
    app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    projectId = (await ok('POST', '/api/projects', { name: 'Scope', slug: 'scope' })).id;
    reqA = (await ok('POST', `/api/projects/${projectId}/requirements`, { title: '财务对账' })).id;
    reqB = (await ok('POST', `/api/projects/${projectId}/requirements`, { title: '客户门户' })).id;
  });
  after(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

  it('removing linked requirements from a published log needs an explicit confirmation', async () => {
    const log = (await ok('POST', `/api/projects/${projectId}/specs`, {
      kind: 'release_log', key: 'rel_scope', label: '合刊', value: { title: '合刊', content: 'A 规则：五万元须财务总监审批', requirementIds: [reqA, reqB], pageIds: [] }
    })).spec;
    const url = `/api/projects/${projectId}/specs/${log.id}`;
    const narrowed = await send('PATCH', url, { value: { requirementIds: [reqB] } });
    assert.equal(narrowed.statusCode, 409, narrowed.body);
    assert.equal(narrowed.json().code, 'scope_narrowed');
    assert.equal((await send('PATCH', url, { value: { title: '订正标题' } })).statusCode, 200, 'other edits need no confirmation');
    assert.equal((await send('PATCH', url, { value: { requirementIds: [reqB], content: '客户门户新增短信提醒' }, acknowledgeScopeNarrowing: true })).statusCode, 200);
  });

  it('acceptance retains referenced requirements on the work order without publishing its private content', async () => {
    const accept = async (payload: Record<string, unknown>) => {
      const wo = await ok('POST', `/api/projects/${projectId}/work-orders`, payload);
      const id = (wo.workOrder ?? wo).id;
      await ok('POST', `/api/work-orders/${id}/stage-action`, { action: 'confirm_scope' });
      await ok('POST', `/api/work-orders/${id}/stage-action`, { action: 'submit_review' });
      const scope = await ok('GET', `/api/work-orders/${id}/acceptance-scope`);
      await ok('POST', `/api/work-orders/${id}/accept`, { revision: scope.revision });
      return id;
    };
    const releaseCount = () => app.db.prepare('SELECT count(*) AS n FROM project_release_logs WHERE project_id=?').get(projectId)!.n;
    const before = releaseCount();
    const id = await accept({ title: '门户工单', requirementId: reqB, linkedRequirementIds: [reqA], goal: '参照 A 的审批规则' });
    const { workOrder } = await ok('GET', '/api/work-orders/'+id);
    assert.equal(workOrder.status, 'accepted');
    assert.equal(workOrder.requirementId, reqB);
    assert.deepEqual(workOrder.linkedRequirementIds, [reqA]);
    assert.equal(releaseCount(), before);
    await accept({ title: '项目整理工单', goal: '整理全部目录' });
    assert.equal(releaseCount(), before);
  });
});
