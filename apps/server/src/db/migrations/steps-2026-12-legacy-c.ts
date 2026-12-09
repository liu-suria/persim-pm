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
];

function dropRetiredColumns(db: DatabaseSync) {
  runTransaction(db, () => {
    for (const [table, column] of RETIRED_COLUMNS) {
      if (hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
  });
}

export const STEPS_2026_12_LEGACY_C: SchemaMigrationStep[] = [
  { version: '2026_12_legacy_c_retired_columns', apply: dropRetiredColumns },
];
