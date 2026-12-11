import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'node:test';
import { STEPS_2026_H1 } from '../src/db/migrations/steps-2026-h1.js';
import { STEPS_2026_11A } from '../src/db/migrations/steps-2026-11a.js';
import { STEPS_2026_11B } from '../src/db/migrations/steps-2026-11b.js';
import { STEPS_2026_12_LEGACY_B } from '../src/db/migrations/steps-2026-12-legacy-b.js';
import { STEPS_2026_12_LEGACY_A } from '../src/db/migrations/steps-2026-12-legacy-a.js';
import { STEPS_2026_12_LEGACY_C } from '../src/db/migrations/steps-2026-12-legacy-c.js';
import { STEPS_2026_12_LEGACY_D } from '../src/db/migrations/steps-2026-12-legacy-d.js';
import { STEPS_2026_12_PHASE_B } from '../src/db/migrations/steps-2026-12-phase-b.js';
import { STEPS_2026_12_PHASE_C } from '../src/db/migrations/steps-2026-12-phase-c.js';
import { STEPS_2026_12_PHASE_D } from '../src/db/migrations/steps-2026-12-phase-d.js';
import { STEPS_2026_12 } from '../src/db/migrations/steps-2026-12.js';

/**
 * A shipped migration step never runs again on a database that recorded it, so editing one changes
 * nothing in production while fresh databases get the new behaviour: the two drift apart. New behaviour
 * goes in a new step. This test pins each step's source as the test loader sees it.
 *
 * Adding a step (or a tooling upgrade that changes how every step prints) refreshes the list:
 *   UPDATE_MIGRATION_FREEZE=1 npx --workspace=@persim/server tsx --test tests/migration-step-freeze.test.ts
 */
const FIXTURE = new URL('./fixtures/migration-step-freeze.json', import.meta.url);
const steps = [...STEPS_2026_H1, ...STEPS_2026_11A, ...STEPS_2026_11B, ...STEPS_2026_12, ...STEPS_2026_12_LEGACY_B, ...STEPS_2026_12_LEGACY_A, ...STEPS_2026_12_LEGACY_C, ...STEPS_2026_12_LEGACY_D, ...STEPS_2026_12_PHASE_B, ...STEPS_2026_12_PHASE_C, ...STEPS_2026_12_PHASE_D];
const current = steps.map(step => [step.version, createHash('sha256').update(step.apply.toString()).digest('hex').slice(0, 16)] as const);

it('shipped migration steps are append-only and never edited', () => {
  if (process.env.UPDATE_MIGRATION_FREEZE === '1') {
    writeFileSync(FIXTURE, JSON.stringify(Object.fromEntries(current), null, 2) + '\n');
    return;
  }
  const frozen = Object.entries(JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, string>);
  assert.deepEqual(current.slice(0, frozen.length).map(([version]) => version), frozen.map(([version]) => version),
    'steps were removed or reordered; only append new ones');
  const edited = frozen.filter(([version, hash]) => current.find(([v]) => v === version)?.[1] !== hash).map(([v]) => v);
  assert.deepEqual(edited, [], 'shipped steps changed; put the change in a new step instead');
  assert.ok(current.length >= frozen.length);
});
