import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dropRequirementPages, referenceSelection, toggleAllReferencePages, toggleReferenceExpanded,
  toggleReferencePage, toggleReferenceRequirement, type ReferenceContext,
} from '../src/pages/work-orders/work-order-references.ts';

const pages = [
  { id: 'a1', requirementId: 'A' }, { id: 'a2', requirementId: 'A' },
  { id: 't1', requirementId: 'T' }, { id: 't2', requirementId: 'T' },
];
const fresh: ReferenceContext = { pages, scene: 'new', targetReqId: '' };
const modify: ReferenceContext = { pages, scene: 'existing', targetReqId: 'T' };

test('linking a requirement expands it; unlinking drops its pages but keeps the others', () => {
  let sel = toggleReferenceRequirement(referenceSelection(['t1']), modify, 'A');
  assert.deepEqual(sel, { requirementIds: ['A'], pageIds: ['t1'], expandedIds: ['A'] });
  sel = toggleReferencePage(sel, modify, 'a1', 'A');
  sel = toggleReferenceRequirement(sel, modify, 'A');
  assert.deepEqual(sel, { requirementIds: [], pageIds: ['t1'], expandedIds: ['A'] });
});

test('picking a page links its requirement, except the requirement being modified', () => {
  assert.deepEqual(toggleReferencePage(referenceSelection(), fresh, 'a1', 'A').requirementIds, ['A']);
  assert.deepEqual(toggleReferencePage(referenceSelection(), modify, 't1', 'T').requirementIds, []);
  assert.deepEqual(toggleReferencePage(referenceSelection(), modify, 'a1', 'A').requirementIds, ['A']);
  const twice = toggleReferencePage(toggleReferencePage(referenceSelection(), fresh, 'a1', 'A'), fresh, 'a2', 'A');
  assert.deepEqual(twice.requirementIds, ['A'], 'linked once');
  assert.deepEqual(toggleReferencePage(twice, fresh, 'a1', 'A').pageIds, ['a2']);
});

test('select all toggles every page of one requirement', () => {
  let sel = toggleAllReferencePages(referenceSelection(['a1']), modify, 'T');
  assert.deepEqual(sel, { requirementIds: [], pageIds: ['a1', 't1', 't2'], expandedIds: [] });
  sel = toggleAllReferencePages(sel, modify, 'T');
  assert.deepEqual(sel.pageIds, ['a1']);
  assert.deepEqual(toggleAllReferencePages(referenceSelection(), fresh, 'A').requirementIds, ['A']);
  assert.equal(toggleAllReferencePages(sel, fresh, 'none'), sel, 'no pages, no change');
});

test('expanding toggles, and switching the modified requirement drops its pages and unknown ids', () => {
  assert.deepEqual(toggleReferenceExpanded(toggleReferenceExpanded(referenceSelection(), 'A'), 'A').expandedIds, []);
  assert.deepEqual(dropRequirementPages(referenceSelection(['t1', 'a1', 'gone']), { pages }, 'T').pageIds, ['a1']);
});
