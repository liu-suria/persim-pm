import type { DatabaseSync } from 'node:sqlite';
import { LIFECYCLE_PHASE_D_DDL } from '../schema/lifecycle-phase-d.js';
import type { SchemaMigrationStep } from './helpers.js';

/**
 * Phase D: Product Closure
 * - project_tracking_events
 * - project_customer_insights
 * - version_launch_readiness
 */
function applyPhaseDProductClosure(db: DatabaseSync): void {
  db.exec(LIFECYCLE_PHASE_D_DDL);
}

export const STEPS_2026_12_PHASE_D: SchemaMigrationStep[] = [
  { version: '2026_12_phase_d_product_closure', apply: applyPhaseDProductClosure },
];
