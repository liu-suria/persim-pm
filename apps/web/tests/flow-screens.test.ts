import assert from 'node:assert/strict';
import test from 'node:test';
import { flowScreens } from '../src/review-site/prototype-stage/flow-links.ts';
import type { ReviewFlowNode } from '../src/review-site/types.ts';

const node = (id: string, pageId: string | null, branches: ReviewFlowNode[] = []) =>
  ({ id, pageId, branches }) as unknown as ReviewFlowNode;

test('flow screens count pages at every depth and skip entry or decision nodes', () => {
  // entry -> decision -> (branch) -> (branch) -> page at depth three
  const deep = flowScreens([node('entry', null, [node('decision', null, [node('p3', 'page-3')])])]);
  assert.equal(deep.count, 1);
  assert.equal(deep.first?.pageId, 'page-3', 'a flow whose only page is deep still opens');
  assert.ok(deep.pageIds.has('page-3'));

  const mixed = flowScreens([node('entry', null, [node('b1', 'page-b')]), node('root', 'page-root')]);
  assert.equal(mixed.first?.pageId, 'page-root', 'a top-level page opens first');
  assert.equal(mixed.count, 2);
});
