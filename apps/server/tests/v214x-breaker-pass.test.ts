import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';

describe('v2.14.x circuit-breaker pass from 返工中', () => {
  let app: FastifyInstance;
  beforeEach(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  });
  afterEach(async () => {
    await app.close();
  });

  it('passes with a follow-up todo while the order is still in rework', async () => {
    const pid = (await app.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'breaker', name: 'Breaker' } })).json().id;
    const wo = (await app.inject({ method: 'POST', url: `/api/projects/${pid}/work-orders`, payload: { title: '熔断', goal: 'x' } })).json().workOrder;
    const stage = `/api/work-orders/${wo.id}/stage-action`;
    const ok = async (method: 'PATCH' | 'POST', url: string, payload: Record<string, unknown>) => {
      const res = await app.inject({ method, url, payload });
      assert.ok(res.statusCode < 300, `${url} ${res.statusCode} ${res.body}`);
      return res.json();
    };
    await ok('PATCH', `/api/work-orders/${wo.id}`, { status: 'in_progress' });
    await ok('POST', stage, { action: 'confirm_scope' });
    for (let round = 0; round < 2; round++) {
      if (round > 0) await ok('POST', stage, { action: 'start_task', taskId: 'prototype' });
      await ok('PATCH', `/api/work-orders/${wo.id}`, { status: 'awaiting_review', summary: `第 ${round + 1} 轮` });
      await ok('POST', stage, { action: 'rework', note: `第 ${round + 1} 轮返工` });
    }
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/ai-governance/work-orders/${wo.id}/state`,
      payload: { circuitBreakerAction: 'force_pass_with_todo', circuitBreakerNote: '细节下期优化' },
    });
    assert.equal(res.statusCode, 200, res.body);
    const after = (await app.inject({ method: 'GET', url: `/api/work-orders/${wo.id}` })).json();
    assert.equal((after.workOrder ?? after).status, 'awaiting_review');
  });
});
