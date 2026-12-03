import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/ids.js';
import { envSwitch } from '../config/env.js';
import { hasColumn, type SchemaMigrationStep } from './migrations/helpers.js';
import { STEPS_2026_H1 } from './migrations/steps-2026-h1.js';
import { STEPS_2026_11A } from './migrations/steps-2026-11a.js';
import { STEPS_2026_11B } from './migrations/steps-2026-11b.js';
import { STEPS_2026_12 } from './migrations/steps-2026-12.js';

/** Every upgrade step in the order it shipped; files are split by period only. */
const SCHEMA_MIGRATION_STEPS: SchemaMigrationStep[] = [
  ...STEPS_2026_H1,
  ...STEPS_2026_11A,
  ...STEPS_2026_11B,
  ...STEPS_2026_12,
];

function stepChecksum(step: { version: string; apply: (db: DatabaseSync) => void }): string {
  return createHash('sha1').update(step.version).update(step.apply.toString()).digest('hex').slice(0, 16);
}

/**
 * Runs each idempotent migration step once per checksum. A step that was already applied
 * with the same body is skipped (fast startup on large DBs); an edited step, a legacy row
 * without checksum, or SURIA_V2_FORCE_MIGRATIONS=1 re-runs its detection logic.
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
  const force = envSwitch('forceMigrations');

  const recordStmt = db.prepare(
    `INSERT INTO schema_migrations (version, applied_at, checksum) VALUES (?, ?, ?)
     ON CONFLICT(version) DO UPDATE SET checksum = excluded.checksum`
  );

  for (const step of SCHEMA_MIGRATION_STEPS) {
    const checksum = stepChecksum(step);
    if (!force && applied.get(step.version) === checksum) continue;
    step.apply(db);
    recordStmt.run(step.version, nowIso(), checksum);
    applied.set(step.version, checksum);
  }
}
