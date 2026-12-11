import type { DatabaseSync } from 'node:sqlite';
import { hasColumn, type SchemaMigrationStep } from './helpers.js';

/**
 * Phase B: Full-lifecycle product context chain
 * - project_charters: 5 additive BRD/MRD columns
 * - requirements: appetite_days + primary_kpi_id (+ index)
 * - knowledge_rules: retro_source_ref (+ partial unique index for idempotent retro-to-rule promotion)
 */
function applyPhaseBLifecycleContext(db: DatabaseSync): void {
  if (!hasColumn(db, 'project_charters', 'business_objectives')) {
    db.exec("ALTER TABLE project_charters ADD COLUMN business_objectives TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn(db, 'project_charters', 'business_value')) {
    db.exec("ALTER TABLE project_charters ADD COLUMN business_value TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn(db, 'project_charters', 'market_opportunity')) {
    db.exec("ALTER TABLE project_charters ADD COLUMN market_opportunity TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn(db, 'project_charters', 'value_proposition')) {
    db.exec("ALTER TABLE project_charters ADD COLUMN value_proposition TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn(db, 'project_charters', 'risks_assumptions')) {
    db.exec("ALTER TABLE project_charters ADD COLUMN risks_assumptions TEXT NOT NULL DEFAULT ''");
  }

  if (!hasColumn(db, 'requirements', 'appetite_days')) {
    db.exec('ALTER TABLE requirements ADD COLUMN appetite_days INTEGER CHECK(appetite_days IS NULL OR appetite_days > 0)');
  }
  if (!hasColumn(db, 'requirements', 'primary_kpi_id')) {
    db.exec('ALTER TABLE requirements ADD COLUMN primary_kpi_id TEXT REFERENCES project_kpis(id) ON DELETE SET NULL');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_requirements_primary_kpi_id ON requirements(primary_kpi_id)');

  if (!hasColumn(db, 'knowledge_rules', 'retro_source_ref')) {
    db.exec('ALTER TABLE knowledge_rules ADD COLUMN retro_source_ref TEXT');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_rules_retro_source
      ON knowledge_rules(project_id, retro_source_ref)
      WHERE retro_source_ref IS NOT NULL
  `);
}

export const STEPS_2026_12_PHASE_B: SchemaMigrationStep[] = [
  { version: '2026_12_phase_b_lifecycle_context', apply: applyPhaseBLifecycleContext },
];
