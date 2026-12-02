import assert from 'node:assert/strict';
import test from 'node:test';
import { filterGraphNodes, graphColumns, graphNeighbours } from '../src/pages/page-graph/graph-model.ts';
import type { PageGraphEdge, PageGraphNode } from '../src/lib/api.ts';

const node = (id: string, over: Partial<PageGraphNode> = {}) => ({
  id, code: id.toUpperCase(), title: '页面' + id, menuPath: '', requirementCode: 'GM-1', endpointName: '小程序',
  endpointId: 'ep1', endpointKind: 'miniprogram', canonicalKey: 'ep1::' + id,
  isOrphan: false, isDeadEnd: false, isUnfiled: false, ...over,
}) as unknown as PageGraphNode;
const edge = (source: string, target: string | null, key?: string) =>
  ({ sourcePageId: source, targetPageId: target, targetCanonicalKey: key ?? null }) as unknown as PageGraphEdge;

test('filters by health and by any searchable field', () => {
  const nodes = [node('a', { isOrphan: true }), node('b', { menuPath: '订单/支付' }), node('c')];
  assert.deepEqual(filterGraphNodes(nodes, '', 'orphan', new Set()).map(n => n.id), ['a']);
  assert.deepEqual(filterGraphNodes(nodes, '支付', 'all', new Set()).map(n => n.id), ['b']);
  assert.deepEqual(filterGraphNodes(nodes, '', 'broken', new Set(['c'])).map(n => n.id), ['c']);
});

test('neighbours include links still addressed by canonical key', () => {
  const b = node('b');
  const n = graphNeighbours([edge('a', 'b'), edge('c', null, 'ep1::b'), edge('b', 'd'), edge('b', null)], b);
  assert.deepEqual([...n.upstreamIds].sort(), ['a', 'c']);
  assert.deepEqual([...n.downstreamIds], ['d']);
  assert.equal(n.downstream.length, 2);
  assert.equal(graphNeighbours([], null).upstream.length, 0);
});

test('columns follow endpoint order with unassigned last and ungrouped pages last', () => {
  const nodes = [node('x', { endpointId: null }), node('a', { endpointId: 'ep2', menuPath: '我的' }), node('b', { endpointId: 'ep2' }), node('c', { menuPath: '首页' })];
  const cols = graphColumns(nodes, [{ id: 'ep1', name: '一端' }, { id: 'ep2', name: '二端' }]);
  assert.deepEqual(cols.map(c => c.endpointName), ['一端', '二端', '小程序']);
  assert.deepEqual(cols[1].sortedGroups.map(([dir]) => dir), ['我的', '未分组页面']);
  assert.equal(cols[1].totalCount, 2);
});
