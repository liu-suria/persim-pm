import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  ENV_NAMES,
  RETIRED_ENV_NAMES,
  envSetting,
  envSwitch,
  parsePort,
  publishEnvSetting,
  resolveRuntimeConfig,
  retiredEnvNotices
} from '../src/config/env.js';

test('a setting reads only its PERSIM_ name and skips blank values', () => {
  assert.equal(envSetting('secret', { PERSIM_SECRET: ' current ' }), 'current');
  assert.equal(envSetting('secret', { PERSIM_SECRET: '  ' }), undefined);
  assert.equal(envSetting('opsSecret', {}), undefined);
});

test('retired names are ignored (owner decision 2026-12-04)', () => {
  assert.equal(envSetting('secret', { SURIA_V2_SECRET: 'legacy', SESSION_SECRET: 'legacy' }), undefined);
  assert.equal(envSetting('publicUrl', { WORKBENCH_URL: 'https://wb.example' }), undefined);
  assert.equal(envSwitch('allowHttpPush', { ALLOW_HTTP_PUSH: '1' }), false);
  const cfg = resolveRuntimeConfig({ NODE_ENV: 'test', PORT: '9999', SURIA_V2_AUTH: '1', SEED_DEMO: 'true' });
  assert.equal(cfg.port, 4200);
  assert.equal(cfg.requireAuth, false);
  assert.equal(cfg.seedDemo, false);
});

test('startup names every retired variable that is still set, with its replacement', () => {
  const cfg = resolveRuntimeConfig({ NODE_ENV: 'test', SURIA_V2_SECRET: 'x'.repeat(32), PORT: '9999' });
  assert.equal(cfg.retiredEnvNotices.length, 2);
  assert.match(cfg.retiredEnvNotices.join('\n'), /SURIA_V2_SECRET[^\n]*PERSIM_SECRET/);
  assert.match(cfg.retiredEnvNotices.join('\n'), /PORT[^\n]*PERSIM_PORT/);
  assert.deepEqual(retiredEnvNotices({ PERSIM_SECRET: 'x' }), []);
  // Presence counts: an empty old backup interval used to turn backups off.
  assert.match(retiredEnvNotices({ SURIA_V2_BACKUP_INTERVAL_HOURS: '' })[0], /PERSIM_BACKUP_INTERVAL_HOURS/);
  assert.match(retiredEnvNotices({}, { OPS_SECRET: 'y' })[0], /\.env[^\n]*OPS_SECRET[^\n]*PERSIM_OPS_SECRET/);
});

test('every retired name points at a current setting and none is still a current name', () => {
  const current = new Set<string>(Object.values(ENV_NAMES));
  for (const [old, setting] of Object.entries(RETIRED_ENV_NAMES)) {
    assert.ok(setting in ENV_NAMES, `${old} -> ${setting}`);
    assert.ok(!current.has(old), `${old} is retired and current at once`);
  }
  assert.equal(new Set(Object.values(ENV_NAMES)).size, Object.keys(ENV_NAMES).length);
});

test('switches accept only the literal 1', () => {
  assert.equal(envSwitch('allowHttpPush', { PERSIM_ALLOW_HTTP_PUSH: '1' }), true);
  assert.equal(envSwitch('allowHttpPush', { PERSIM_ALLOW_HTTP_PUSH: 'true' }), false);
  assert.equal(envSwitch('allowHttpPush', { PERSIM_ALLOW_HTTP_PUSH: ' 1' }), false);
  assert.equal(envSwitch('allowHttpPush', {}), false);
});

test('ports fall back to the default for missing or invalid values', () => {
  assert.equal(parsePort(undefined), 4200);
  assert.equal(parsePort('8080'), 8080);
  assert.equal(parsePort('70000'), 4200);
  assert.equal(parsePort('x'), 4200);
});

test('publishing a resolved value writes the setting name only', () => {
  const env: NodeJS.ProcessEnv = {};
  publishEnvSetting('secret', 'resolved', env);
  assert.deepEqual(env, { PERSIM_SECRET: 'resolved' });
});

test('settings whose empty value had a meaning keep their raw reading', async () => {
  const { resolveBackupSchedule } = await import('../src/db/maintenance.js');
  assert.equal(resolveBackupSchedule({ PERSIM_BACKUP_INTERVAL_HOURS: '' }).intervalHours, 0);
  assert.equal(resolveBackupSchedule({ SURIA_V2_BACKUP_INTERVAL_HOURS: '' }).intervalHours, 24);
  assert.equal(resolveBackupSchedule({}).intervalHours, 24);
});

/**
 * Guard: retired names live only in the retirement table and this test. Generic words such as
 * PORT and HOST are checked only where they are read as variables (`env.PORT`, `PORT=`).
 */
test('no code, test, e2e or deploy file still uses a retired variable name', () => {
  const root = resolve(import.meta.dirname, '..', '..', '..');
  // env.ts may name each retired variable once: its line in the retirement table.
  const table = 'apps/server/src/config/env.ts';
  const allowed = new Set(['apps/server/tests/env-settings.test.ts']);
  const roots = ['apps/server/src', 'apps/server/tests', 'apps/web/src', 'apps/web/vite.config.ts', 'packages/shared/src', 'e2e', 'tools', '.github/workflows', 'playwright.config.ts', 'playwright.auth.config.ts', 'playwright.visual.config.ts', 'apps/web/tests', 'packages/shared/tests', 'Dockerfile', 'docker-compose.yml', '.env.example'];
  const files: string[] = [];
  const walk = (p: string) => {
    let st;
    try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) {
      for (const e of readdirSync(p)) if (e !== 'node_modules' && e !== 'dist') walk(join(p, e));
    } else if (/\.(ts|tsx|mjs|js|sh|yml|yaml)$|Dockerfile$|\.env\.example$/.test(p)) files.push(p);
  };
  for (const r of roots) walk(join(root, r));
  const generic = new Set(['PORT', 'HOST']);
  const patterns = Object.keys(RETIRED_ENV_NAMES).map((name) =>
    generic.has(name)
      ? new RegExp(`(env\\.${name}\\b|env\\[['"]${name}['"]\\]|(^|[\\s'"\`{,])${name}(=|\\s*:))`, 'm')
      : new RegExp(`\\b${name}\\b`)
  );
  const hits: string[] = [];
  for (const f of files) {
    const rel = relative(root, f);
    if (allowed.has(rel)) continue;
    const text = readFileSync(f, 'utf8');
    if (rel === table) {
      for (const name of Object.keys(RETIRED_ENV_NAMES)) {
        const count = text.split(new RegExp(`\\b${name}\\b`)).length - 1;
        if (count !== 1) hits.push(`${rel}: ${name} appears ${count} times (only its table line is allowed)`);
      }
      continue;
    }
    for (const re of patterns) if (re.test(text)) hits.push(`${rel}: ${re.source}`);
  }
  assert.deepEqual(hits, []);
});
