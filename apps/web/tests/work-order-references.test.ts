import assert from 'node:assert/strict';
import test from 'node:test';
import {
  referenceSelection, retargetReferences, submittedReferenceRequirementIds, toggleAllReferencePages, toggleReferenceExpanded,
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

test('expanding toggles; switching the modified requirement drops its pages and stops referencing the new one', () => {
  assert.deepEqual(toggleReferenceExpanded(toggleReferenceExpanded(referenceSelection(), 'A'), 'A').expandedIds, []);
  const before = { requirementIds: ['A'], pageIds: ['t1', 'a1', 'gone'], expandedIds: [] };
  const after = retargetReferences(before, { pages }, 'T', 'A');
  assert.deepEqual(after.pageIds, ['a1'], 'old target pages and unknown ids go; the new target page stays');
  assert.deepEqual(after.requirementIds, [], 'the new target is no longer a reference');
});

test('a work order modifying a requirement never also submits it as a reference', () => {
  const sel = { requirementIds: ['T', 'A'], pageIds: [], expandedIds: [] };
  assert.deepEqual(submittedReferenceRequirementIds(sel, { scene: 'existing', targetReqId: 'T' }), ['A']);
  assert.deepEqual(submittedReferenceRequirementIds(sel, { scene: 'new', targetReqId: 'T' }), ['T', 'A']);
});
