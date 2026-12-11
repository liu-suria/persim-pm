import type { DatabaseSync } from 'node:sqlite';
import { ARCHITECTURE_DDL } from '../schema/architecture.js';
import type { SchemaMigrationStep } from './helpers.js';

/**
 * Phase C: TOGAF-Lite Enterprise Architecture Closed-Loop
 * - ux_arch_endpoint_project_id on endpoints(project_id, id)
 * - project_domain_entities + project_domain_entity_endpoints
 * - project_adrs
 * - project_actor_capabilities
 */
function applyPhaseCArchitecture(db: DatabaseSync): void {
  db.exec(ARCHITECTURE_DDL);
}

export const STEPS_2026_12_PHASE_C: SchemaMigrationStep[] = [
  { version: '2026_12_phase_c_architecture', apply: applyPhaseCArchitecture },
];
