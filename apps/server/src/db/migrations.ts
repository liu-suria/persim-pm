import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/ids.js';
import { hasColumn, type SchemaMigrationStep } from './migrations/helpers.js';
import { STEPS_2026_H1 } from './migrations/steps-2026-h1.js';
import { STEPS_2026_11A } from './migrations/steps-2026-11a.js';
import { STEPS_2026_11B } from './migrations/steps-2026-11b.js';
import { STEPS_2026_12 } from './migrations/steps-2026-12.js';
import { STEPS_2026_12_LEGACY_B } from './migrations/steps-2026-12-legacy-b.js';
import { STEPS_2026_12_LEGACY_A } from './migrations/steps-2026-12-legacy-a.js';
import { STEPS_2026_12_LEGACY_C } from './migrations/steps-2026-12-legacy-c.js';
import { STEPS_2026_12_LEGACY_D } from './migrations/steps-2026-12-legacy-d.js';
import { STEPS_2026_12_PHASE_B } from './migrations/steps-2026-12-phase-b.js';
import { STEPS_2026_12_PHASE_C } from './migrations/steps-2026-12-phase-c.js';
import { STEPS_2026_12_PHASE_D } from './migrations/steps-2026-12-phase-d.js';

/** Every upgrade step in the order it shipped; files are split by period only. */
const SCHEMA_MIGRATION_STEPS: SchemaMigrationStep[] = [
  ...STEPS_2026_H1,
  ...STEPS_2026_11A,
  ...STEPS_2026_11B,
  ...STEPS_2026_12,
  ...STEPS_2026_12_LEGACY_B,
  ...STEPS_2026_12_LEGACY_A,
  ...STEPS_2026_12_LEGACY_C,
  ...STEPS_2026_12_LEGACY_D,
  ...STEPS_2026_12_PHASE_B,
  ...STEPS_2026_12_PHASE_C,
  ...STEPS_2026_12_PHASE_D,
];

function stepChecksum(step: { version: string; apply: (db: DatabaseSync) => void }): string {
  return createHash('sha1').update(step.version).update(step.apply.toString()).digest('hex').slice(0, 16);
}

/**
 * Runs each step that this database has no record of, and records it after it succeeds (a crash mid-step
 * leaves no record, so the step runs again next start). A recorded step is skipped whatever its checksum:
 * the same source can hash differently across builds and loaders, and several historical steps rewrite
 * data when replayed (ADR-022). There is no switch to replay a recorded step: to change what a shipped
 * step did, append a new step.
 */
export function runSchemaMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  if (!hasColumn(db, 'schema_migrations', 'checksum')) {
    db.exec('ALTER TABLE schema_migrations ADD COLUMN checksum TEXT');
  }

  const appliedRows = db
    .prepare('SELECT version, checksum FROM schema_migrations')
    .all() as Array<{ version: string; checksum: string | null }>;
  const applied = new Map(appliedRows.map(r => [r.version, r.checksum]));

  const recordStmt = db.prepare(
    `INSERT INTO schema_migrations (version, applied_at, checksum) VALUES (?, ?, ?)
     ON CONFLICT(version) DO UPDATE SET checksum = excluded.checksum`
  );

  for (const step of SCHEMA_MIGRATION_STEPS) {
    const checksum = stepChecksum(step);
    if (applied.has(step.version)) continue;
    step.apply(db);
    recordStmt.run(step.version, nowIso(), checksum);
    applied.set(step.version, checksum);
  }
}
