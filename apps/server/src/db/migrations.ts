import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/ids.js';
import { getTableSql, hasColumn, type SchemaMigrationStep } from './migrations/helpers.js';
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

/**
 * Tables an upgrade of this database (for instance a backup) will create: those of the steps it has not
 * recorded, but only when they are all newer than every step it has. A gap in the ledger is not an
 * older release; it is damage, and then nothing is excused.
 */
export function tablesCreatedOnUpgrade(db: DatabaseSync): Set<string> {
  const applied = new Set(getTableSql(db, 'schema_migrations')
    ? db.prepare('SELECT version FROM schema_migrations').all().map(row => row.version) : []);
  const firstPending = SCHEMA_MIGRATION_STEPS.findIndex(step => !applied.has(step.version));
  if (firstPending < 0) return new Set();
  const pending = SCHEMA_MIGRATION_STEPS.slice(firstPending);
  if (pending.some(step => applied.has(step.version))) return new Set();
  return new Set(pending.flatMap(step => step.createsTables ?? []));
}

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
