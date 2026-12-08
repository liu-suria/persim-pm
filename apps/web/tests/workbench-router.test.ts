import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProjectSummary } from '@persim/shared';
import type { AppLocation } from '../src/types/nav.js';

// The router reads and writes window.location; give it one it can point anywhere.
const win = { location: { href: 'https://persim.example/', search: '' } };
(globalThis as { window?: unknown }).window = win;
const at = (href: string) => { const u = new URL(href, 'https://persim.example/'); win.location.href = u.href; win.location.search = u.search; };

const { buildWorkbenchUrl, parseWorkbenchLocationFromUrl, normalizeProjectRoute, mapNotificationTabToRoute } =
  await import('../src/lib/workbench-router.js');

const projects = [{ id: 'prj_1', slug: 'Shop' }] as unknown as ProjectSummary[];
const roundTrip = (loc: AppLocation) => {
  at('https://persim.example/');
  at(buildWorkbenchUrl(loc, projects));
  return parseWorkbenchLocationFromUrl(projects);
};

test('workbench router: a project deep link survives build → parse', () => {
  const loc = roundTrip({ scope: 'project', projectId: 'prj_1', route: 'requirements', requirementId: 'req_1', pageId: 'pg_1' } as AppLocation);
  assert.equal(loc.scope, 'project');
  assert.equal((loc as { projectId: string }).projectId, 'prj_1');
  assert.equal(loc.route, 'requirements');
  assert.equal((loc as { requirementId?: string }).requirementId, 'req_1');
  assert.equal((loc as { pageId?: string }).pageId, 'pg_1');
});

test('workbench router: a work order link keeps its order and annotation', () => {
  const loc = roundTrip({ scope: 'project', projectId: 'prj_1', route: 'work-orders', workOrderId: 'wo_1', annotationId: 'an_1' } as AppLocation);
  assert.equal(loc.route, 'work-orders');
  assert.equal((loc as { workOrderId?: string }).workOrderId, 'wo_1');
  assert.equal((loc as { annotationId?: string }).annotationId, 'an_1');
});

test('workbench router: central routes round-trip and unknown tabs fall back to home', () => {
  assert.equal(roundTrip({ scope: 'central', route: 'standards' } as AppLocation).route, 'standards');
  at('https://persim.example/?tab=nope');
  assert.deepEqual(parseWorkbenchLocationFromUrl(projects), { scope: 'central', route: 'home', target: undefined });
});

test('workbench router: a project is found by slug, case-insensitively', () => {
  at('https://persim.example/?project=shop&tab=flows');
  const loc = parseWorkbenchLocationFromUrl(projects) as { projectId: string; route: string };
  assert.equal(loc.projectId, 'prj_1');
  assert.equal(loc.route, 'flows');
});

test('workbench router: legacy tab names map to today\'s routes', () => {
  assert.deepEqual(normalizeProjectRoute('settings', 'ui-library'), { route: 'endpoints', subTab: 'ui-library' });
  assert.deepEqual(normalizeProjectRoute('snapshots-share'), { route: 'delivery', subTab: 'snapshots' });
  assert.deepEqual(normalizeProjectRoute('dev-collab'), { route: 'engineering' });
  assert.equal(mapNotificationTabToRoute('review'), 'versions');
  assert.equal(mapNotificationTabToRoute('unknown'), 'overview');
});
