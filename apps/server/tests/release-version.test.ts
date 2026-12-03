import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

it('release metadata matches the CI tag across all workspaces and Compose', () => {
  const cwd = new URL('../../../', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('package.json', cwd), 'utf8'));
  const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : 'v' + manifest.version;
  const check = (name: string | undefined) => spawnSync(process.execPath, ['tools/release-version.mjs', 'check'], {
    cwd, encoding: 'utf8', env: { ...process.env, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: name },
  });
  const result = check(tag);
  assert.equal(result.status, 0, result.stderr);
  assert.match(check(tag + '-mismatch').stderr, /Git tag does not match/);
});
