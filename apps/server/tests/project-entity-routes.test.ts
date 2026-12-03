import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ENTITY_ROUTES } from '../src/modules/auth/project-scope.js';

// Authorization and the trash guard (ADR-020) find a request's project through ENTITY_ROUTES.
// A route addressed by an entity id that is missing there acts on a project nobody checks, which is
// how integration delete/test kept working on trashed projects. Every such route is either mapped
// or listed here as owned by no project.
const NOT_PROJECT_OWNED = [
  /^\/api\/(?:prompts|prototype-templates|workbench-users)\//, // global templates and accounts
  /^\/api\/system\//, // deployment operations
  /^\/api\/workbench\/standards\//, // workspace-wide standards
  /^\/api\/device\/credentials\//, // a person's paired devices
  /^\/api\/dev\//, // dev-token routes: the guard maps them through the token's own project
  /^\/api\/drafts\//, // mapped by entity type in projectIdForPath
];

test('every entity-id route of a project-owned entity maps to its project', () => {
  const snapshot = JSON.parse(readFileSync(new URL('./fixtures/route-policy-snapshot.json', import.meta.url), 'utf8')) as string[];
  const unmapped: string[] = [];
  for (const entry of snapshot) {
    const url = /^[A-Z]+ (\S+)/.exec(entry)?.[1] ?? '';
    if (!url.startsWith('/api/') || !url.includes('/:')) continue;
    if (/^\/api\/(?:agent\/|ai-governance\/)?projects\//.test(url)) continue;
    const concrete = url.replace(/:[A-Za-z]+/g, 'x');
    if (/^\/api\/[^/]+\/x/.test(concrete) || /^\/api\/[^/]+\/[^/]+\/x/.test(concrete)) {
      if (NOT_PROJECT_OWNED.some(re => re.test(concrete))) continue;
      if (!ENTITY_ROUTES.some(({ re }) => re.test(concrete))) unmapped.push(entry);
    }
  }
  assert.deepEqual(unmapped, [], 'Add the entity to ENTITY_ROUTES in auth/project-scope.ts, or list it as not project-owned');
});

// A list or bulk action narrowed to the caller's projects must also skip trashed ones (ADR-020);
// without it the knowledge cleanup deleted trashed projects' rules and the inbox showed their notes.
test('queries scoped to the caller\'s projects also leave trashed projects out', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = new URL('../src/', import.meta.url).pathname;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith('.ts')) files.push(full);
    }
  };
  walk(root);
  // Each call is checked on its own: the trash filter must sit in the same query, within the next
  // 900 characters, so an unrelated `deleted_at IS NULL` elsewhere in the file does not count.
  const missing: string[] = [];
  for (const file of files.filter(f => !f.endsWith('auth/project-scope.ts'))) {
    const text = readFileSync(file, 'utf8');
    for (const call of text.matchAll(/\bprojectScopeSql\(/g)) {
      const window = text.slice(call.index, call.index + 900);
      if (!/\bliveProjectSql\(|deleted_at IS (?:NOT )?NULL/.test(window)) {
        missing.push(`${file.slice(root.length)}:${text.slice(0, call.index).split('\n').length}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'Add liveProjectSql(column) next to projectScopeSql');
});
