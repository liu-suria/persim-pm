import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../connection.js';
import { hasColumn, type SchemaMigrationStep } from './helpers.js';

/**
 * Columns only the removed legacy prototype pipeline read: a project's prototype mode (every project is v2),
 * a page's entry file name (a v2 page is one index.html; screens are view keys) and its pre-rename page code.
 */
const RETIRED_COLUMNS: Array<[table: string, column: string]> = [
  ['projects', 'prototype_mode'],
  ['pages', 'entry_file'],
  ['pages', 'legacy_code'],
  ['project_release_logs', 'visibility_scope'],
  ['project_release_logs', 'snapshot_id'],
  ['project_release_logs', 'version_id'],
];

/**
 * Release logs are read only from value_json (scope, references, text). Older writers also filled three columns
 * no reader uses; the version link is kept in value_json, the snapshot link (old-format releases) is dropped.
 */
function foldReleaseLogColumns(db: DatabaseSync) {
  if (!hasColumn(db, 'project_release_logs', 'version_id')) return;
  db.exec(`UPDATE project_release_logs SET value_json = json_set(value_json, '$.versionId', version_id)
    WHERE version_id IS NOT NULL AND trim(version_id) != '' AND json_valid(value_json)
      AND json_type(value_json) = 'object' AND json_type(value_json, '$.versionId') IS NULL`);
}

function dropRetiredColumns(db: DatabaseSync) {
  runTransaction(db, () => {
    foldReleaseLogColumns(db);
    for (const [table, column] of RETIRED_COLUMNS) {
      if (hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
  });
}

export const STEPS_2026_12_LEGACY_C: SchemaMigrationStep[] = [
  { version: '2026_12_legacy_c_retired_columns', apply: dropRetiredColumns },
  {
    // A finalized version's package is what it froze: it is written with the version and never pointed elsewhere.
    version: '2026_12_legacy_c_milestone_package_frozen',
    apply(db) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS trg_milestone_package_frozen
        BEFORE UPDATE OF package_id ON milestones
        WHEN NEW.package_id IS NOT NULL AND NEW.package_id IS NOT OLD.package_id
        BEGIN SELECT RAISE(ABORT, 'milestone package is frozen'); END`);
    }
  },
];
