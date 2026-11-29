import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { RuleReviewDraft } from '@persim/shared';
import { pendingReview } from '../../src/modules/knowledge/rule-review.js';
import { outbound } from '../../src/utils/outbound.js';

export const caseReply = { applicable: true, sourceField: 'goal', quote: '核对凭证', before: '现状只记录处理结果',
  after: '按草稿列出检查和交付证据', cost: '需要经办人逐项核对' };

export async function realCaseFixture(app: FastifyInstance, url: string, headers?: {cookie: string}) {
  const parts = url.split('/');
  const ruleId = parts.at(-1)!;
  const override = parts.includes('rule-overrides') ? parts[3]! : null;
  const draft = pendingReview(app.db,ruleId,override) as RuleReviewDraft;
  let projectId = draft.projectId ?? app.db.prepare('SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY id LIMIT 1').get()?.id;
  if (!projectId) projectId = (await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { name:'案例项目',slug:'review-fixture' } })).json().id;
  const title = '测试工单 · ' + (draft.scene ?? 'general');
  let workOrderId = app.db.prepare('SELECT id FROM work_orders WHERE project_id=? AND title=?').get(projectId!,title)?.id;
  if (!workOrderId) {
    const response = await app.inject({method:'POST',url:'/api/projects/' + projectId + '/work-orders', headers,
      payload:{title,goal:'核对凭证，登记处理结果',ruleScene:draft.scene}});
    assert.equal(response.statusCode,201,response.body);
    workOrderId = response.json().workOrder.id;
  }
  return { example:{projectId,workOrderId,draftId:draft.draftId} };
}

/** Exercise the two public decisions with a local, deterministic model response. */
export function reviewedRuleFixture(t: TestContext, app: FastifyInstance) {
  app.db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES('review-llm','llm','test model',?,'now')")
    .run(JSON.stringify({ baseUrl: 'https://model.invalid', model: 'rule-review-test', apiKey: 'fixture' }));
  t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{
    finish_reason: 'stop', message: { content: JSON.stringify({ ...caseReply, verdict: 'supplement', reason: '项目提出了具体的补充。',
      relatedRuleIds: [], suggestedContent: '', acceptance: '检查工单能否复现所述条件。' }) }
  }] }));
  return async (url: string) => {
    const review = await app.inject({ method: 'POST', url: url + '/analyze', payload: await realCaseFixture(app,url) });
    assert.equal(review.statusCode, 200, review.body);
    const analysisId = review.json().review.analysisId;
    const confirmed = await app.inject({ method: 'POST', url: url + '/confirm', payload: { analysisId } });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    return confirmed.json();
  };
}
