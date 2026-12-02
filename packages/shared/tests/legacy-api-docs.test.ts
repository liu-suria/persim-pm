import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyApiDocFields, legacyApiDocsToImport } from '../src/legacy-api-docs.ts';

const doc = (key: string, value: Record<string, unknown>, label = '') => ({ key, label, value });

test('a legacy doc is titled by type, then label, then key', () => {
  assert.equal(legacyApiDocFields(doc('k', { type: ' Swagger ' }, 'L')).title, 'Swagger');
  assert.equal(legacyApiDocFields(doc('k', { type: '' }, ' 订单接口 ')).title, '订单接口');
  assert.equal(legacyApiDocFields(doc('apifox', {})).title, 'apifox');
  assert.equal(legacyApiDocFields(doc('k', { description: '旧备注' })).note, '旧备注');
});

test('only new, non-empty docs are imported, once per key and title', () => {
  const docs = [
    doc('swagger', { type: 'Swagger', url: 'https://a' }),
    doc('yapi', { type: 'yapi' }),
    doc('dup', { type: 'SWAGGER' }),
    doc('apifox', { type: 'Apifox' }),
    doc('blank', {}, ''),
  ];
  const contracts = [
    { title: 'YApi', specText: 'openapi: 3.0.3' },
    { title: '另起名的契约', specText: JSON.stringify({ 'x-legacy-doc-key': 'APIFOX' }) },
  ];
  assert.deepEqual(legacyApiDocsToImport(docs, contracts).map(d => d.key), ['swagger', 'blank']);
});
