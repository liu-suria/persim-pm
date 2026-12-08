import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectCardJumps,
  edgeLabelText,
  findFinalPageNodeId,
  pinPercentInRect,
  portalTargetKeywords,
} from '../src/review-site/prototype-stage/flow-canvas-cards.ts';
import {
  buildStoryboardItems,
  menuBreadcrumbSegments,
  pageRevisionMap,
  pinnedAnnotationsForEntry,
  stagePinPercent,
} from '../src/review-site/prototype-stage/prototype-stage-logic.ts';
import { matchEntryFromUrl } from '../src/review-site/prototype-stage/stage-url.ts';
import {
  computeVersionStats,
  countRequirementProgress,
  filterTimelineRecords,
  groupVersionsByRequirement,
  latestMilestoneByEntity,
} from '../src/review-site/project-home-stats.ts';

const asAny = <T,>(v: unknown) => v as T;

test('flow canvas: the final page card is the last page by row then column', () => {
  const nodes = asAny<Parameters<typeof findFinalPageNodeId>[0]>([
    { kind: 'page', row: 0, col: 0, node: { id: 'a' } },
    { kind: 'page', row: 2, col: 0, node: { id: 'b' } },
    { kind: 'page', row: 2, col: 1, node: { id: 'c' } },
    { kind: 'decision', row: 5, col: 0, node: { id: 'd' } },
  ]);
  assert.equal(findFinalPageNodeId(nodes), 'c');
  assert.equal(findFinalPageNodeId([]), null);
});

test('flow canvas: card jumps keep explicit ones, one per target flow, trailing only on the final page', () => {
  const jump = (id: string, flowId: string, source: 'explicit' | 'auto') =>
    asAny<Parameters<typeof collectCardJumps>[1] & object>([{ id, targetFlow: { id: flowId }, triggerLabel: '', source, crossEndpoint: false }])[0];
  const own = [jump('1', 'f1', 'explicit'), jump('2', 'f1', 'explicit'), jump('3', 'f2', 'auto')];
  const trailing = [jump('4', 'f3', 'explicit')];
  assert.deepEqual(collectCardJumps(own, trailing, false).map(j => j.id), ['1']);
  assert.deepEqual(collectCardJumps(own, trailing, true).map(j => j.id), ['1', '4']);
  assert.deepEqual(collectCardJumps(undefined, undefined, true), []);
});

test('flow canvas: portal keywords split the trigger label and drop arrows and one-character parts', () => {
  assert.deepEqual(portalTargetKeywords('去支付 › 确认'), ['去支付  确认', '去支付', '确认']);
  assert.deepEqual(portalTargetKeywords('A/下单'), ['A/下单', '下单']);
  assert.deepEqual(portalTargetKeywords(''), []);
});

test('flow canvas and stage: pin percentages stay 2% inside the screen', () => {
  const rect = { left: 0, top: 0, width: 200, height: 100 };
  assert.deepEqual(pinPercentInRect(100, 50, rect), { xPct: 50, yPct: 50 });
  assert.deepEqual(pinPercentInRect(-10, 500, rect), { xPct: 2, yPct: 98 });
  assert.equal(pinPercentInRect(1, 1, { ...rect, width: 0 }), null);
  assert.deepEqual(stagePinPercent(33.33, 10, { left: 0, top: 0, width: 100, height: 100 }), { xPct: 33.3, yPct: 10 });
  assert.equal(stagePinPercent(1, 1, { left: 0, top: 0, width: 10, height: 0 }), null);
});

test('flow canvas: edge pills show condition and trigger, else the merge or loop-back default', () => {
  assert.equal(edgeLabelText({ conditionLabel: '成功', triggerLabel: '点击', edgeType: 'main' }), '成功 · 点击');
  assert.equal(edgeLabelText({ conditionLabel: '', triggerLabel: '', edgeType: 'merge' }), '合流');
  assert.equal(edgeLabelText({ conditionLabel: '', triggerLabel: '', edgeType: 'loop_back' }), '返回');
  assert.equal(edgeLabelText({ conditionLabel: '', triggerLabel: '', edgeType: 'main' }), '');
});

test('prototype stage: breadcrumb ends with the page title once', () => {
  assert.deepEqual(menuBreadcrumbSegments(' 订单 / 详情 ', '详情'), ['订单', '详情']);
  assert.deepEqual(menuBreadcrumbSegments('订单', '详情'), ['订单', '详情']);
  assert.deepEqual(menuBreadcrumbSegments('', '详情'), []);
});

test('prototype stage: storyboard lists endpoint siblings, then requirement refs as context', () => {
  const page = (id: string, endpointId?: string) => asAny<Parameters<typeof buildStoryboardItems>[0]['page']>({ id, endpointId, changeRole: null, changeNote: '' });
  const items = buildStoryboardItems({
    page: page('p1', 'e1'),
    siblingPages: [page('p1', 'e1'), page('p2', 'e2')],
    allPages: [page('p1', 'e1'), page('p3', 'e1'), page('p4', 'e2')],
    endpointId: 'e1',
    requirementId: 'r1',
    requirementPageRefs: asAny([{ requirementId: 'r1', pageId: 'p3', note: '参考' }, { requirementId: 'r1', pageId: 'p4' }, { requirementId: 'r2', pageId: 'p3' }]),
  });
  assert.deepEqual(items.map(i => [i.page.id, i.effectiveRole, i.isContextRef]), [['p1', 'new', false], ['p3', 'context', true]]);
});

test('prototype stage: pins show on their sub-screen; page comments and closed pins are not pins', () => {
  const a = (id: string, extra: Record<string, unknown>) => ({ id, xPct: 10, yPct: 10, status: 'open', category: 'ui', anchorText: '', ...extra });
  const annotations = asAny<Parameters<typeof pinnedAnnotationsForEntry>[0]>([
    a('plain', {}),
    a('comment', { xPct: 0, yPct: 0 }),
    a('resolved', { status: 'resolved' }),
  ]);
  assert.deepEqual(pinnedAnnotationsForEntry(annotations, { isMultiEntry: false, activeCodes: [], currentEntryIdx: 0 }).map(x => x.id), ['plain']);
  // Legacy pins without a sub-screen scope only show on the first sub-screen.
  assert.deepEqual(pinnedAnnotationsForEntry(annotations, { isMultiEntry: true, activeCodes: ['P1-2'], currentEntryIdx: 1 }).map(x => x.id), []);
});

test('prototype stage: page revisions skip pages with neither version nor update time', () => {
  const map = pageRevisionMap({ id: 'a', confirmedVersion: 2, updatedAt: 't' }, [{ id: 'b' }, { id: 'c', confirmedVersion: 0, updatedAt: 'u' }]);
  assert.deepEqual([...map], [['a', 'r2-2-t'], ['c', 'r2-0-u']]);
});

test('prototype stage: the URL entry applies only to this page and requirement', () => {
  const pageEntries = [{ code: 'P1', title: '一', file: 'screen-1.html' }, { code: 'P1-2', title: '二', file: 'screen-2.html' }];
  const base = { page: { id: 'pg', code: 'P1' }, requirement: { id: 'rq', code: 'R1' }, pageEntries };
  assert.equal(matchEntryFromUrl({ ...base, queryParams: '?entry=P1-2', search: '' })?.file, 'screen-2.html');
  assert.equal(matchEntryFromUrl({ ...base, queryParams: '', search: '?page=p1&entry=screen-2.html' })?.file, 'screen-2.html');
  assert.equal(matchEntryFromUrl({ ...base, queryParams: '', search: '?page=other&entry=screen-2.html' }), undefined);
  assert.equal(matchEntryFromUrl({ ...base, queryParams: '', search: '?req=R2&entry=screen-2.html' }), undefined);
});

const statusLookup = {
  normalizeStatusKey: (_kind: 'requirement', raw?: string | null) => raw ?? 'draft',
  getStatusDef: (_kind: 'requirement', raw?: string | null) => ({
    key: raw ?? 'draft', label: `L:${raw}`, barColor: '#000', bgColor: `bg:${raw}`, textColor: `fg:${raw}`, isStrikethrough: raw === 'cancelled',
  }),
};

test('project home: requirement progress counts done and active, not deprecated or struck through', () => {
  const reqs = asAny<Parameters<typeof countRequirementProgress>[0]>([{ status: 'done' }, { status: 'testing' }, { status: 'deprecated' }, { status: 'cancelled' }]);
  assert.deepEqual(countRequirementProgress(reqs, statusLookup), { done: 1, active: 1 });
});

test('project home: version stats count the bound requirements and group testing statuses', () => {
  const requirements = asAny<Parameters<typeof computeVersionStats>[0]['requirements']>([
    { id: 'r1', status: 'testing' }, { id: 'r2', status: 'retest' }, { id: 'r3', status: 'done' }, { id: 'r4', status: 'odd' },
  ]);
  const pages = asAny<Parameters<typeof computeVersionStats>[0]['pages']>([{ requirementId: 'r1' }, { requirementId: 'r3' }]);
  const builtin = ['ready', 'in_progress', 'testing', 'defect', 'done'];
  const statusDefs = builtin.map(k => statusLookup.getStatusDef('requirement', k));
  const stats = computeVersionStats({
    activeVersion: asAny({ requirementIds: ['r1', 'r2', 'r4'] }), requirements, pages,
    requirementStatuses: statusDefs, builtinStatusKeys: builtin, statuses: statusLookup,
  });
  assert.deepEqual(stats.latestReqs.map(r => r.id), ['r1', 'r2', 'r4']);
  assert.equal(stats.latestPages.length, 1);
  assert.equal(stats.summaryCards.find(c => c.key === 'testing')?.count, 2);
  assert.ok(stats.barSegments.some(s => s.key === 'odd'), 'an unknown status in use gets its own bar segment');
  const custom = computeVersionStats({
    activeVersion: null, requirements, pages, requirementStatuses: statusDefs.slice(0, 2),
    builtinStatusKeys: builtin, statuses: statusLookup,
  });
  assert.deepEqual(custom.summaryCards.map(c => c.key), ['ready', 'in_progress']);
});

test('project home: timeline filters by status and search, newest first', () => {
  const requirements = asAny<Parameters<typeof filterTimelineRecords>[0]['requirements']>([
    { id: 'a', code: 'R1', title: '登录', status: 'done', updatedAt: '2026-01-01' },
    { id: 'b', code: 'R2', title: '支付', status: 'testing', updatedAt: '2026-03-01' },
    { id: 'c', code: 'R3', title: '订单', status: 'testing', updatedAt: '2026-02-01' },
  ]);
  const pagesByReqId = new Map(asAny<Array<[string, never[]]>>([['c', [{ code: 'P9', title: '收银台' }]]]));
  const run = (filter: 'all' | 'active' | 'done', search: string) =>
    filterTimelineRecords({ requirements, pagesByReqId, filter, search, statuses: statusLookup }).map(r => r.id);
  assert.deepEqual(run('all', ''), ['b', 'c', 'a']);
  assert.deepEqual(run('done', ''), ['a']);
  assert.deepEqual(run('active', ''), ['b', 'c']);
  assert.deepEqual(run('all', '收银'), ['c']);
});

test('project home: versions and latest milestones are indexed by requirement', () => {
  const byReq = groupVersionsByRequirement(asAny([{ id: 'v1', requirementIds: ['r1'] }, { id: 'v2', requirementIds: ['r1', 'r2'] }, { id: 'v3' }]));
  assert.deepEqual(byReq.get('r1')?.map(v => v.id), ['v1', 'v2']);
  const ms = latestMilestoneByEntity(asAny([
    { id: 'm1', entityId: 'r1', confirmedAt: '2026-01-01T00:00:00Z' },
    { id: 'm2', entityId: 'r1', confirmedAt: '2026-02-01T00:00:00Z' },
  ]));
  assert.equal(ms.get('r1')?.id, 'm2');
});
