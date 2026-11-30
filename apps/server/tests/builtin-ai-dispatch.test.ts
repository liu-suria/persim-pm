import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { outbound } from '../src/utils/outbound.js';
import { callBuiltinLlmJson, callBuiltinLlmText } from '../src/modules/builtin-ai/core.js';

test('JSON mode negotiation stays on the same model before a retryable failure moves to the backup', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE ai_usage_logs(id,project_id,integration_id,model,action,status,
    prompt_tokens,completion_tokens,total_tokens,latency_ms,error_message,created_at)`);
  const primary = { db, baseUrl: 'https://primary.example/', model: 'primary', apiKey: 'test' };
  const backup = { ...primary, baseUrl: 'https://backup.example', model: 'backup' };
  const attempts: Array<[string, boolean]> = [];
  t.mock.method(outbound, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    attempts.push([body.model, body.response_format?.type === 'json_object']);
    if (attempts.length === 1) return new Response(null, { status: 422 });
    if (attempts.length === 2) return new Response(null, { status: 503 });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"done":true}' } }] });
  });
  const result = await callBuiltinLlmJson({ ...primary, fallbackConfigs: [backup] }, {systemPrompt:'test',userPrompt:'input'});
  assert.deepEqual(result, {ok:true, parsed:{done:true}, finishReason:'stop', model:'backup', integrationId:undefined});
  assert.deepEqual(attempts, [['primary',true],['primary',false],['backup',true]]);
  const logs = db.prepare('SELECT model,action,status,error_message FROM ai_usage_logs ORDER BY rowid').all();
  assert.deepEqual(logs.map(row => Object.values(row)), [
    ['primary','builtin_llm_json_mode_retry','error','HTTP 422'],
    ['primary','builtin_llm_json','error','HTTP 503'],
    ['backup','builtin_llm_json','fallback_ok',''],
  ]);
});

test('a local request configuration error does not invoke the backup or expose upstream text', async t => {
  const primary = { baseUrl:'https://primary.example', model:'primary', apiKey:'test' };
  const fetch = t.mock.method(outbound, 'fetch', async () => { throw new Error('Invalid character in header: private-detail'); });
  const result = await callBuiltinLlmText({ ...primary, fallbackConfigs:[{...primary,model:'backup'}] }, {systemPrompt:'test',userContent:'input'});
  assert.deepEqual(result, {ok:false,status:502,model:'primary',retryable:false,error:'调用内置 AI 失败，请检查模型配置或网络状态后重试'});
  assert.equal(fetch.mock.callCount(),1);
});

test('response-body deadline is retryable, records its phase and reports the current attempt budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout','Date'], now: 0 });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE ai_usage_logs(id,project_id,integration_id,model,action,status,
    prompt_tokens,completion_tokens,total_tokens,latency_ms,error_message,created_at)`);
  const primary = { db, baseUrl:'https://primary.example', model:'primary', apiKey:'test' };
  let bodyStarted!: () => void;
  const reading = new Promise<void>(resolve => { bodyStarted = resolve; });
  t.mock.method(outbound, 'fetch', async (_url:string, init:RequestInit) => {
    if (JSON.parse(String(init.body)).model === 'primary') {
      t.mock.timers.tick(1750);
      return new Response(null, { status:503 });
    }
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"choices":'));
        init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason), {once:true});
      },
      pull() { bodyStarted(); }
    }));
  });
  const pending = callBuiltinLlmText({...primary,fallbackConfigs:[{...primary,model:'backup'}]},
    {systemPrompt:'test',userContent:'input',timeoutMs:7500});
  await reading;
  t.mock.timers.tick(5750);
  const result = await pending;
  assert.equal(result.ok,false);
  assert.equal(result.model,'backup');
  assert.match('error' in result ? result.error : '', /5\.75 秒/);
  assert.equal('retryable' in result && result.retryable, true);
  assert.deepEqual(db.prepare('SELECT error_message FROM ai_usage_logs ORDER BY rowid').all()
    .map(row=>row.error_message), ['HTTP 503','response_body_timeout']);
});

test('an invalid JSON body containing timeout wording is still a non-retryable format error', async t => {
  const primary = { baseUrl:'https://primary.example', model:'primary', apiKey:'test' };
  const fetch = t.mock.method(outbound, 'fetch', async () => new Response('timeout: invalid JSON'));
  const result = await callBuiltinLlmJson({...primary,fallbackConfigs:[{...primary,model:'backup'}]}, {systemPrompt:'test',userPrompt:'input'});
  assert.deepEqual(result,{ok:false,status:502,error:'内置 AI 上游返回非 JSON 响应，请检查接口地址与模型配置',model:'primary'});
  assert.equal(fetch.mock.callCount(),1);
});
