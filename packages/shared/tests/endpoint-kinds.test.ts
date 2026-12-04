import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ENDPOINT_KINDS, endpointFormFactor, uiLibraryFamily } from '../src/endpoint-kinds.js';

test('every endpoint kind has one device form, older free-form names included', () => {
  // car_hmi, pos, dashboard and iot_screen are read as phones, as before the fixed list (form pending).
  assert.deepEqual(ENDPOINT_KINDS.map(endpointFormFactor), ['phone', 'desktop', 'phone', 'phone', 'tablet', 'phone', 'phone', 'phone', 'phone']);
  for (const k of ['web', 'pc', 'admin', 'console', 'portal']) assert.equal(endpointFormFactor(k), 'desktop');
  assert.equal(endpointFormFactor('pad'), 'tablet');
  assert.equal(endpointFormFactor(undefined), 'phone');
});

// The form-factor rule lives only in endpointFormFactor. Comparing a kind to a form-factor name, or
// listing the phone kinds, anywhere else in the apps reintroduces the drift this removed.
const EXEMPT = new Map<string, number>();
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

// Phones use the app UI library family, tablets and desktops the admin one. The server starter kit
// and the workbench's template filter, component codes and package import all ask uiLibraryFamily.
test('the UI library family follows the device form, decided in one place', () => {
  assert.deepEqual(ENDPOINT_KINDS.map(uiLibraryFamily), ['app', 'admin', 'app', 'app', 'admin', 'app', 'app', 'app', 'app']);
  const offenders: string[] = [];
  const root = join(import.meta.dirname, '../../../apps');
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.tsx?$/.test(name) || !path.includes('/src/')) continue;
      if (/'phone'\s*\?\s*'(?:app|admin)'|\?\s*'app'\s*:\s*'admin'|\?\s*'admin'\s*:\s*'app'/.test(readFileSync(path, 'utf8'))) offenders.push(path.slice(root.length + 1));
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
