import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { ROUTE_POLICIES, isGuardedPath, matchRoutePolicy } from '../src/modules/isolation/route-policy.js';

/**
 * v2.7.13: every registered route resolves to an auth / review-site policy, and the full
 * route → policy table is pinned in a snapshot so a refactor (e.g. splitting a routes file)
 * cannot silently drop, add or re-police a route.
 *
 * A new route makes the snapshot test fail on purpose: check its policy in
 * `isolation/route-policy.ts`, then regenerate with
 *   UPDATE_ROUTE_POLICY_SNAPSHOT=1 npm --workspace=@persim/server test
 */
const SNAPSHOT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'route-policy-snapshot.json');
const DEFAULT_WORKBENCH = '(default: workbench)';
const UNGUARDED = '(not guarded)';

function samplePath(url: string): string {
  return url
    .split('/')
    .map(seg => (seg === ':entityType' ? 'page_html' : seg.startsWith(':') ? 'sample-id' : seg === '*' ? 'sample/file.txt' : seg))
    .join('/');
}

async function collectRoutes(): Promise<Array<{ method: string; url: string; policy: string }>> {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true });
  try {
    await app.ready();
    const seen = new Set<string>();
    const out: Array<{ method: string; url: string; policy: string }> = [];
    for (const { method, url } of app.registeredRoutes) {
      if (method === 'HEAD') continue; // Fastify adds HEAD for every GET; GET policy covers it
      const key = `${method} ${url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const path = samplePath(url);
      const match = matchRoutePolicy(method, path);
      const policy = match ? match.policy.id : isGuardedPath(path) ? DEFAULT_WORKBENCH : UNGUARDED;
      const roles = match?.policy.workbenchRoles;
      out.push({ method, url, policy: roles ? policy + ' [' + roles.join(',') + ']' : policy });
    }
    return out.sort((a, b) => (a.url === b.url ? a.method.localeCompare(b.method) : a.url.localeCompare(b.url)));
  } finally {
    await app.close();
  }
}

describe('v2.7.13 route-policy coverage', () => {
  it('every review-site route has an explicit policy entry and every policy entry is used', async () => {
    const routes = await collectRoutes();
    assert.ok(routes.length > 100, `expected the full route table, got ${routes.length}`);

    const reviewish = routes.filter(r => /^\/api\/projects\/:[^/]+\/review-/.test(r.url));
    assert.ok(reviewish.length > 10);
    const unpoliced = reviewish.filter(r => r.policy === DEFAULT_WORKBENCH).map(r => `${r.method} ${r.url}`);
    assert.deepEqual(unpoliced, [], 'review-site routes must be listed in ROUTE_POLICIES');

    for (const route of routes.filter(r => r.url.startsWith('/api/') && !['GET', 'HEAD'].includes(r.method))) {
      const policy = matchRoutePolicy(route.method, samplePath(route.url))?.policy;
      assert.ok(policy && (policy.auth === 'public' || policy.workbenchRoles?.length), route.method + ' ' + route.url);
    }
    assert.deepEqual(routes.filter(r => /^\/project-assets(?:\/|$)/.test(r.url)), [],
      'public project asset routes must stay retired');
    const guardedNamespaces = routes.filter(r => /^\/(?:api|mcp|dev-mcp)(?:\/|$)/.test(r.url));
    const leaked = guardedNamespaces.filter(r => r.policy === UNGUARDED).map(r => `${r.method} ${r.url}`);
    assert.deepEqual(leaked, [], 'API routes must fall under the guard');

    const used = new Set(routes.map(r => r.policy.split(' [')[0]));
    const stale = ROUTE_POLICIES.map(p => p.id).filter(id => !used.has(id));
    assert.deepEqual(stale, [], 'policy entries that match no registered route');
  });

  it('route → policy table matches the pinned snapshot', async () => {
    const routes = await collectRoutes();
    const lines = routes.map(r => `${r.method} ${r.url} -> ${r.policy}`);
    if (process.env.UPDATE_ROUTE_POLICY_SNAPSHOT === '1' || !existsSync(SNAPSHOT)) {
      writeFileSync(SNAPSHOT, JSON.stringify(lines, null, 2) + '\n');
      return;
    }
    const expected = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as string[];
    const added = lines.filter(l => !expected.includes(l));
    const removed = expected.filter(l => !lines.includes(l));
    assert.deepEqual(
      { added, removed },
      { added: [], removed: [] },
      'route table changed — check each route\'s policy in isolation/route-policy.ts, then set UPDATE_ROUTE_POLICY_SNAPSHOT=1'
    );
  });
});
