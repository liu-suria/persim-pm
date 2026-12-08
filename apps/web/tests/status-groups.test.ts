import test from 'node:test';
import assert from 'node:assert/strict';
import { groupRequirementsByStatus, groupVersionsByStatus } from '../src/lib/requirementStatusGroups.js';

const req = (id: string, reviewStatus: string, extra: Record<string, unknown> = {}) => ({ id, code: id, title: id, reviewStatus, ...extra });

test('requirement groups: active first, then preparation, then archive; aliases join their status', () => {
  const groups = groupRequirementsByStatus([
    req('R-1', 'done'), req('R-2', 'organizing'), req('R-3', 'in_progress'), req('R-4', 'ready'), req('R-5', ''),
  ]);
  const keys = groups.map(g => g.key);
  assert.ok(keys.indexOf('in_progress') < keys.indexOf('organizing'), keys.join());
  assert.ok(keys.indexOf('organizing') < keys.indexOf('done'), keys.join());
  // An empty status reads as the default "organizing" and joins that group.
  assert.deepEqual(groups.find(g => g.key === 'organizing')!.items.map(r => r.id).sort(), ['R-2', 'R-5']);
  assert.equal(groups.find(g => g.key === 'in_progress')!.tier, 'active');
  assert.equal(groups.find(g => g.key === 'done')!.tier, 'archive');
});

test('requirement groups: only active groups open by default unless preparation is asked for', () => {
  const items = [req('R-1', 'in_progress'), req('R-2', 'organizing'), req('R-3', 'done')];
  const open = (opts?: Parameters<typeof groupRequirementsByStatus>[1]) =>
    groupRequirementsByStatus(items, opts).filter(g => g.defaultExpanded).map(g => g.key).sort();
  assert.deepEqual(open(), ['in_progress']);
  assert.deepEqual(open({ expandPrepByDefault: true }), ['in_progress', 'organizing']);
});

test('requirement groups: a list with only cold groups still opens the first one', () => {
  const groups = groupRequirementsByStatus([req('R-1', 'done'), req('R-2', 'deprecated')]);
  assert.equal(groups.filter(g => g.defaultExpanded).length, 1);
  assert.equal(groups[0]!.defaultExpanded, true);
});

test('requirement groups: pinned items lead their group, then priority in active groups', () => {
  const [group] = groupRequirementsByStatus([
    req('R-1', 'in_progress', { priority: 'p2' }),
    req('R-2', 'in_progress', { priority: 'p0' }),
    req('R-3', 'in_progress', { priority: 'p2', pinned: true }),
  ]);
  assert.deepEqual(group!.items.map(r => r.id), ['R-3', 'R-2', 'R-1']);
});

test('requirement groups: a project status keeps its own key and label', () => {
  const groups = groupRequirementsByStatus([req('R-1', 'legal_review')], {
    customStatuses: [{ key: 'legal_review', label: '法务审核', barColor: '#123456' } as never],
  });
  assert.equal(groups[0]!.key, 'legal_review');
  assert.equal(groups[0]!.label, '法务审核');
  assert.equal(groups[0]!.dotColor, '#123456');
});

test('version groups: sections without a version come back apart; released reads as published', () => {
  const sections = [
    { version: { id: 'v1', status: 'released', code: 'V1' } },
    { version: { id: 'v2', status: 'in_progress', code: 'V2' } },
    { version: null },
  ];
  const { groups, unassigned } = groupVersionsByStatus(sections);
  assert.equal(unassigned, sections[2]);
  assert.deepEqual(groups.map(g => g.key), ['in_progress', 'published']);
  assert.equal(groups.find(g => g.key === 'published')!.tier, 'archive');
});
