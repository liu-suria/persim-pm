import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { it } from 'node:test';
import { DEFAULT_WORKBENCH_STANDARDS, SHIPPED_STANDARD_HASHES } from '../src/modules/workbench-standards/standards.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// The defaults as this release ships them. When a default's markdown changes, add the hash it had here
// before the change to SHIPPED_STANDARD_HASHES, so projects still holding the untouched old text upgrade,
// then update this snapshot.
const CURRENT_DEFAULT_HASHES: Record<string, string> = {
  language_fields: '92c937ae42f7c4fd8557bae84b58213887f0c7a0534a7c6c8d52ab8904efe7c1',
  interaction_rules: 'dafb3579be82f4054b739298c0d69bd704f7c511128224bd55f6b1b31cfbd2aa',
  visual_components: 'ed3ee2d24aa057588b9f0556fa1002b81beb653b6097f4b4a92bee7d44938d96',
  workflow_ai: '96ed305d42a8a2d14de969e1fd751d2bbc92e175c4cf188a2ac5940a8104592d',
};

it('every changed default keeps its previous text on the upgrade list', () => {
  for (const item of DEFAULT_WORKBENCH_STANDARDS) {
    assert.equal(sha256(item.markdown), CURRENT_DEFAULT_HASHES[item.dimension],
      `${item.dimension} default changed: add ${CURRENT_DEFAULT_HASHES[item.dimension]} to SHIPPED_STANDARD_HASHES, then update this snapshot`);
  }
  // The texts production ran before the 2026-12 audit upgrade in place.
  assert.ok(SHIPPED_STANDARD_HASHES.language_fields!.includes('ce2b2ac90da6a77a84f6b2a53356a29ad8a1785495eab9d11aaf6fd1c299e9ba'));
  assert.ok(SHIPPED_STANDARD_HASHES.visual_components!.includes('66ce8013347dd06b6018f124385d4f98af27b2b655114d370457ce5774daba84'));
  // The interim text production held on 2026-12-08 (read from the live database), still naming entries.json.
  assert.ok(SHIPPED_STANDARD_HASHES.visual_components!.includes('1b743295dd83ec39109012e60d9728b19d3df138ea2cf5b8eb5ac039dd503e72'));
  assert.ok(SHIPPED_STANDARD_HASHES.workflow_ai!.includes('59c3e62f6dc0179dead03cc89452f2d66ec4933376891be9e7fb880c0082f34a'));
});
