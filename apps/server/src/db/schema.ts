import { ensureDomainTriggers } from './schema/triggers.js';
import { ensureMaterialsTables } from './materials-schema.js';
import { initializeWorkbenchStandards } from '../modules/workbench-standards/standards.js';
import type { DatabaseSync } from 'node:sqlite';
import { ensureProposalReviewTables } from './proposal-review-schema.js';
import { runSchemaMigrations } from './migrations.js';
import { ACCOUNTS_DDL } from './schema/accounts.js';
import { REQUIREMENTS_DDL } from './schema/requirements.js';
import { WORK_ORDERS_DDL } from './schema/work-orders.js';
import { REVIEW_DDL } from './schema/review.js';
import { KNOWLEDGE_DDL } from './schema/knowledge.js';
import { ATOMIC_PROTOTYPE_TABLES_DDL, ATOMIC_PROTOTYPE_TRIGGERS_DDL } from './schema/atomic-prototype.js';
import { backfillSnapshotSummaries } from './snapshot-summaries.js';
import { ensureRevisionTriggers } from './revisions.js';
import { ensurePageSpecRevisionsAndFts } from './page-storage-index.js';
import { OPERATIONS_DDL } from './schema/operations.js';
import { ARCHITECTURE_DDL } from './schema/architecture.js';
import { LIFECYCLE_PHASE_D_DDL } from './schema/lifecycle-phase-d.js';
import { PERSIM_SCHEMA_VERSION, verifyDatabaseIdentity } from './database-identity.js';
import { nowIso } from '../utils/ids.js';


/** A restore candidate must contain these tables before any upgrade can create new ones. */
export const RESTORE_CORE_TABLES = ['users', 'projects', 'endpoints', 'requirements', 'pages', 'system_settings'] as const;

export const CORE_TABLES = [
  'users',
  'sessions',
  'projects',
  'endpoints',
  'project_standard_overrides',
  'project_release_logs',
  'requirements',
  'pages',
  'working_drafts',
  'milestones',
  'assets',
  'work_orders',
  'annotations',
  'guest_links',
  'api_contracts',
  'dev_issues',
  'pm_skill_runs',
  'knowledge_rules',
  'integrations',
  'audit_logs',
  'project_members',
  'dev_tokens',
  'prompt_templates',
  'system_settings',
  'work_order_comments',
  'notifications',
  'project_versions',
  'project_version_requirements',
  'page_links',
  'page_flow_rules',
  'page_notifications',
  'requirement_page_refs',
  'custom_lint_guards'
] as const;

export function initSchema(db: DatabaseSync): void {
  verifyDatabaseIdentity(db, true);
  db.exec(ACCOUNTS_DDL);
  db.exec(REQUIREMENTS_DDL);
  db.exec(WORK_ORDERS_DDL);
  db.exec(REVIEW_DDL);
  db.exec(KNOWLEDGE_DDL);
  db.exec(ATOMIC_PROTOTYPE_TABLES_DDL);

  db.exec(OPERATIONS_DDL);
  runSchemaMigrations(db);
  db.exec(ARCHITECTURE_DDL);
  db.exec(LIFECYCLE_PHASE_D_DDL);
  ensureProposalReviewTables(db);
  ensureMaterialsTables(db);
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_projects_sync_norm_host_upd AFTER UPDATE OF public_domain ON projects
      WHEN NEW.public_domain IS NULL OR TRIM(NEW.public_domain) = ''
      BEGIN UPDATE projects SET normalized_hostname = NULL WHERE id = NEW.id; END;
    CREATE INDEX IF NOT EXISTS idx_projects_deleted_updated ON projects(deleted_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pages_canonical ON pages(project_id, canonical_key);
    CREATE INDEX IF NOT EXISTS idx_pages_base_code ON pages(endpoint_id, base_code);
    CREATE INDEX IF NOT EXISTS idx_page_links_req ON page_links(project_id, requirement_id);
    CREATE INDEX IF NOT EXISTS idx_req_flows_pf ON requirement_flows(project_flow_id);
    CREATE INDEX IF NOT EXISTS idx_page_flow_rules_parent ON page_flow_rules(parent_rule_id);
    CREATE INDEX IF NOT EXISTS ix_page_packages_index_hash ON page_packages(index_hash);
  `);
  // After migrations: table rebuilds drop triggers, so (re)create them last.
  const meta = db.prepare('INSERT INTO persim_meta (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at WHERE value!=excluded.value');
  const now = nowIso();
  meta.run('product', 'persim-pm', now);
  meta.run('schema_version', String(PERSIM_SCHEMA_VERSION), now);
  ensureRevisionTriggers(db);
  ensurePageSpecRevisionsAndFts(db);
  ensureDomainTriggers(db);
  db.exec(ATOMIC_PROTOTYPE_TRIGGERS_DDL);
  initializeWorkbenchStandards(db);
  backfillSnapshotSummaries(db);
}
