import test from 'node:test';
import assert from 'node:assert/strict';
import { ENV_ALIASES, envSetting, envSwitch, parsePort, publishEnvSetting } from '../src/config/env.js';

test('a setting resolves its current name before historical aliases and skips blank values', () => {
  assert.equal(envSetting('secret', { SURIA_V2_SECRET: 'legacy' }), 'legacy');
  assert.equal(envSetting('secret', { PERSIM_SECRET: 'current', SURIA_V2_SECRET: 'legacy' }), 'current');
  assert.equal(envSetting('secret', { PERSIM_SECRET: '  ', SESSION_SECRET: ' mid ' }), 'mid');
  assert.equal(envSetting('publicUrl', { WORKBENCH_URL: 'https://wb.example' }), 'https://wb.example');
  assert.equal(envSetting('opsSecret', {}), undefined);
});

test('switches accept only the literal 1', () => {
  assert.equal(envSwitch('allowHttpPush', { ALLOW_HTTP_PUSH: '1' }), true);
  assert.equal(envSwitch('allowHttpPush', { ALLOW_HTTP_PUSH: 'true' }), false);
  assert.equal(envSwitch('allowHttpPush', {}), false);
});

test('ports fall back to the default for missing or invalid values', () => {
  assert.equal(parsePort(undefined), 4200);
  assert.equal(parsePort('8080'), 8080);
  assert.equal(parsePort('70000'), 4200);
  assert.equal(parsePort('x'), 4200);
});

test('publishing a resolved value updates the product-owned names so every reader agrees', () => {
  const env: NodeJS.ProcessEnv = { SESSION_SECRET: 'from-session' };
  publishEnvSetting('secret', 'resolved', env);
  assert.equal(env.PERSIM_SECRET, 'resolved');
  assert.equal(env.SURIA_V2_SECRET, 'resolved');
  assert.equal(env.SESSION_SECRET, 'from-session');
  assert.equal(envSetting('secret', env), 'resolved');
});

test('no environment name is claimed by two settings', () => {
  const seen = new Map<string, string>();
  for (const [setting, names] of Object.entries(ENV_ALIASES)) {
    for (const name of names) {
      assert.equal(seen.get(name), undefined, `${name} is listed under ${seen.get(name)} and ${setting}`);
      seen.set(name, setting);
    }
  }
});

test('settings whose empty value had a meaning keep their raw reading', async () => {
  const { resolveBackupSchedule } = await import('../src/db/maintenance.js');
  assert.equal(resolveBackupSchedule({ SURIA_V2_BACKUP_INTERVAL_HOURS: '' }).intervalHours, 0);
  assert.equal(resolveBackupSchedule({}).intervalHours, 24);
  assert.equal(envSwitch('allowHttpPush', { ALLOW_HTTP_PUSH: ' 1' }), false);
  // PERSIM_ names are primary; the older names still work as aliases.
  assert.equal(envSwitch('allowHttpPush', { PERSIM_ALLOW_HTTP_PUSH: '1', ALLOW_HTTP_PUSH: '0' }), true);
  assert.equal(resolveBackupSchedule({ PERSIM_BACKUP_INTERVAL_HOURS: '6', SURIA_V2_BACKUP_INTERVAL_HOURS: '12' }).intervalHours, 6);
});
