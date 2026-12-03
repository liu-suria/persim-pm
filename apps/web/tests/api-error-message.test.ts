import test from 'node:test';
import assert from 'node:assert/strict';
import { apiErrorMessage } from '../src/lib/api/client.js';

test('apiErrorMessage: a route refusal shows its own sentence', () => {
  assert.equal(apiErrorMessage(409, { error: '该规范已被他人修改，请刷新后重试' }), '该规范已被他人修改，请刷新后重试');
});

test('apiErrorMessage: a status name from the shared handler never reaches the user', () => {
  for (const [status, name] of [[428, 'Precondition Required'], [423, 'Locked'], [410, 'Gone'], [429, 'Too Many Requests'], [409, 'Conflict']] as const) {
    assert.equal(apiErrorMessage(status, { statusCode: status, error: name, message: '中文说明', requestId: 'r1' }), '中文说明');
  }
});

test('apiErrorMessage: empty bodies fall back to the status, server errors carry the request id', () => {
  assert.equal(apiErrorMessage(502, null), '请求失败 (502)');
  assert.equal(apiErrorMessage(500, { error: '服务器内部错误', requestId: 'req-9' }), '服务器内部错误（Request ID: req-9）');
  assert.equal(apiErrorMessage(404, { error: 'Not found' }), 'Not found');
});

test('apiErrorMessage: a sentence in error is kept even when the body also carries a diagnostic message', () => {
  assert.equal(apiErrorMessage(409, { statusCode: 409, error: '页面已被另一人修改', message: 'upstream diagnostic' }), '页面已被另一人修改');
});

test('apiErrorMessage: an English sentence from a route stays; any status name from the handler gives way', () => {
  assert.equal(apiErrorMessage(409, { error: 'Page was modified', message: 'diagnostic' }), 'Page was modified');
  assert.equal(apiErrorMessage(418, { statusCode: 418, error: "I'm a Teapot", message: '中文说明' }), '中文说明');
});
