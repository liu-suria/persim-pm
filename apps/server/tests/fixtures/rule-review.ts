import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { outbound } from '../../src/utils/outbound.js';

/** Exercise the two public decisions with a local, deterministic model response. */
export function reviewedRuleFixture(t: TestContext, app: FastifyInstance) {
  app.db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES('review-llm','llm','test model',?,'now')")
    .run(JSON.stringify({ baseUrl: 'https://model.invalid', model: 'rule-review-test', apiKey: 'fixture' }));
  t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{
    finish_reason: 'stop', message: { content: JSON.stringify({ verdict: 'supplement', reason: '项目提出了具体的补充。',
      relatedRuleIds: [], suggestedContent: '', acceptance: '检查工单能否复现所述条件。' }) }
  }] }));
  return async (url: string) => {
    const review = await app.inject({ method: 'POST', url: url + '/analyze' });
    assert.equal(review.statusCode, 200, review.body);
    const analysisId = review.json().review.analysisId;
    const confirmed = await app.inject({ method: 'POST', url: url + '/confirm', payload: { analysisId } });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    return confirmed.json();
  };
}
