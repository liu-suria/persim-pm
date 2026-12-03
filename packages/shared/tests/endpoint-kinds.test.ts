import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ENDPOINT_KINDS, endpointFormFactor } from '../src/endpoint-kinds.js';

test('every endpoint kind has one device form, older free-form names included', () => {
  assert.deepEqual(ENDPOINT_KINDS.map(endpointFormFactor), ['phone', 'desktop', 'phone', 'phone', 'tablet']);
  for (const k of ['web', 'pc', 'admin', 'console', 'portal']) assert.equal(endpointFormFactor(k), 'desktop');
  assert.equal(endpointFormFactor('pad'), 'tablet');
  assert.equal(endpointFormFactor(undefined), 'phone');
});

// The form-factor rule lives only in endpointFormFactor. Comparing a kind to a form-factor name, or
// listing the phone kinds, anywhere else in the apps reintroduces the drift this removed.
const EXEMPT = new Map([
  // Owner decision pending (backlog): whether h5 endpoints get the consumer style kit.
  ['apps/server/src/modules/templates/endpoint-style-kits.ts', 2],
]);
test('no app source classifies endpoint kinds by hand', () => {
  const repo = join(import.meta.dirname, '../../..');
  const found = new Map<string, number>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.tsx?$/.test(name)) continue;
      const rel = path.slice(repo.length + 1);
      if (rel.startsWith('apps/server/src/db/')) continue; // historical migrations
      const hits = readFileSync(path, 'utf8').match(/kind\s*[!=]==\s*'(desktop|tablet|mobile|h5|pad|web|admin)'|\['mobile',\s*'miniprogram'/g);
      if (hits) found.set(rel, hits.length);
    }
  };
  walk(join(repo, 'apps/web/src'));
  walk(join(repo, 'apps/server/src'));
  assert.deepEqual([...found].sort(), [...EXEMPT].sort());
});
