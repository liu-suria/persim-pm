import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

// A type the shared package exports is the API contract; an app that declares its own type of the
// same name has a second definition that drifts (the server's snapshot diff carried fields the
// shared contract never declared). Apps import the shared type, or name a different view type.
it('no app redeclares a type name that @persim/shared exports', () => {
  const repo = join(import.meta.dirname, '../../..');
  const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const shared = new Set<string>();
  for (const path of files(join(repo, 'packages/shared/src'))) {
    for (const m of readFileSync(path, 'utf8').matchAll(/^export (?:interface|type) ([A-Z]\w*)/gm)) shared.add(m[1]);
  }
  const offenders: string[] = [];
  for (const root of ['apps/server/src', 'apps/web/src']) {
    for (const path of files(join(repo, root))) {
      for (const m of readFileSync(path, 'utf8').matchAll(/^(?:export )?(?:interface|type) ([A-Z]\w*)\b/gm)) {
        if (shared.has(m[1])) offenders.push(`${path.slice(repo.length + 1)}: ${m[1]}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
