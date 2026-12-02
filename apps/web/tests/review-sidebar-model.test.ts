import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVersionSections, filterSidebarRequirements, groupPagesByEndpoint, matchesRequirementSearch } from '../src/review-site/review-sidebar-model.ts';
import { compareRequirementListOrder } from '@persim/shared';
import type { ReviewEndpoint, ReviewPage, ReviewRequirement, ReviewVersion } from '../src/review-site/types.ts';

const req = (id: string, over: Partial<ReviewRequirement> = {}) =>
  ({ id, code: id, title: '需求' + id, summary: '', status: 'draft', priority: 'p1', ...over }) as unknown as ReviewRequirement;
const page = (id: string, requirementId: string, over: Partial<ReviewPage> = {}) =>
  ({ id, requirementId, code: id, title: '页面' + id, endpointId: 'ep', ...over }) as unknown as ReviewPage;
const version = (id: string, requirementIds: string[]) => ({ id, code: id, title: '版本' + id, requirementIds }) as unknown as ReviewVersion;

test('a requirement matches by its own fields or by any page code, base code, legacy code or menu path', () => {
  const r = req('R-1', { summary: '结算对账' });
  assert.ok(matchesRequirementSearch('', r, []));
  assert.ok(matchesRequirementSearch('对账', r, []));
  assert.ok(matchesRequirementSearch('old-7', r, [page('P-1', 'R-1', { legacyCode: 'OLD-7' })]));
  assert.ok(matchesRequirementSearch('财务/报表', r, [page('P-1', 'R-1', { menuPath: '财务/报表' })]));
  assert.ok(!matchesRequirementSearch('无关', r, [page('P-1', 'R-1')]));
});

test('pages group by endpoint in first-seen order', () => {
  const endpoints = new Map([['ep', { id: 'ep', name: 'Web' } as unknown as ReviewEndpoint]]);
  const groups = groupPagesByEndpoint([page('a', 'R'), page('b', 'R', { endpointId: null } as never), page('c', 'R')], endpoints);
  assert.deepEqual(groups.map(g => g.pages.map(p => p.id)), [['a', 'c'], ['b']]);
});

test('version sections: search narrows bound requirements, version names still match, unassigned come last', () => {
  const requirements = [req('A'), req('B', { title: '退款' }), req('C')];
  const versions = [version('V1', ['A', 'B']), version('V2', ['missing'])];
  const pagesByReqId = new Map<string, ReviewPage[]>();
  const all = buildVersionSections({ versions, requirements, pagesByReqId, versionFilter: 'all', q: '' });
  assert.deepEqual(all.map(s => [s.version?.id ?? null, s.reqs.map(r => r.id).sort()]), [['V1', ['A', 'B']], ['V2', []], [null, ['C']]]);
  assert.deepEqual(all[0].reqs, [...all[0].reqs].sort(compareRequirementListOrder));
  const searched = buildVersionSections({ versions, requirements, pagesByReqId, versionFilter: 'all', q: '退款' });
  assert.deepEqual(searched.map(s => [s.version?.id ?? null, s.reqs.map(r => r.id)]), [['V1', ['B']]]);
  assert.equal(searched[0].progress.total, 2, 'progress counts every bound requirement, not only matches');
  const byName = buildVersionSections({ versions, requirements, pagesByReqId, versionFilter: 'all', q: 'v2' });
  assert.deepEqual(byName.map(s => s.version?.id), ['V2']);
  const unassigned = buildVersionSections({ versions, requirements, pagesByReqId, versionFilter: '__unassigned__', q: '' });
  assert.deepEqual(unassigned.map(s => s.version), [null]);
});

test('requirement list filters by status (legacy alias only when no exact key exists), priority and search', () => {
  const pagesByReqId = new Map<string, ReviewPage[]>();
  const list = [req('A', { status: 'in_review' }), req('B', { status: 'draft', priority: 'P0' }), req('C', { status: 'draft' })];
  const run = (status: string, priority = 'all', q = '') => filterSidebarRequirements({ requirements: list, pagesByReqId, status, priority, q });
  const ids = (status: string, priority = 'all', q = '') => run(status, priority, q).map(r => r.id).sort();
  assert.deepEqual(run('all'), [...list].sort(compareRequirementListOrder));
  assert.deepEqual(ids('all'), ['A', 'B', 'C']);
  assert.deepEqual(ids('draft'), ['B', 'C']);
  assert.deepEqual(ids('draft', 'p0'), ['B']);
  assert.deepEqual(ids('all', 'all', '需求c'), ['C']);
});

test('flow titles split into a short group and a name; endpoint groups separate flow pages from the rest', async () => {
  const { splitFlowTitle, endpointGroupFlows, formatMenuPathTag } = await import('../src/review-site/review-sidebar-model.ts');
  assert.deepEqual(splitFlowTitle('结算 · 月度对账'), { group: '结算', label: '月度对账' });
  assert.deepEqual(splitFlowTitle('一个很长的业务分组名 · 名称'), { group: '', label: '一个很长的业务分组名 · 名称' });
  const flows = [
    { requirementId: 'R', endpointId: 'ep', nodes: [{ id: 'n', pageId: 'p1', branches: [] }] },
    { requirementId: 'R', endpointId: null, nodes: [] },
    { requirementId: 'X', endpointId: 'ep', nodes: [] },
  ] as never[];
  const pages = [page('p1', 'R'), page('p2', 'R')];
  const onEp = endpointGroupFlows(flows, 'R', 'ep', pages);
  assert.equal(onEp.flows.length, 1);
  assert.deepEqual(onEp.ungroupedPages.map(p => p.id), ['p2']);
  assert.equal(endpointGroupFlows(flows, 'R', null, pages).flows.length, 1);
  assert.deepEqual(endpointGroupFlows([], 'R', 'ep', pages).ungroupedPages, pages);
  assert.equal(formatMenuPathTag(' 财务/ 报表 /'), '财务 / 报表');
  assert.equal(formatMenuPathTag('  '), undefined);
});
