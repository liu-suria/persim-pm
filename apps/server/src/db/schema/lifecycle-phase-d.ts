/**
 * Phase D (Product Closure): tracking plan events, VOC customer insights, and version launch readiness.
 * Executed both in the `2026_12_phase_d_product_closure` migration and in `initSchema` after `runSchemaMigrations`
 * so fresh and upgraded databases have identical tables, foreign keys, and indexes.
 */
export const LIFECYCLE_PHASE_D_DDL = `
CREATE TABLE IF NOT EXISTS project_tracking_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
  endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
  kpi_id TEXT REFERENCES project_kpis(id) ON DELETE SET NULL,
  event_key TEXT NOT NULL,
  event_name TEXT NOT NULL,
  trigger_action TEXT NOT NULL DEFAULT '',
  properties_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(properties_json) AND json_type(properties_json)='array'),
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','implemented','verified')),
  owner TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(project_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_tracking_events_project_req
  ON project_tracking_events(project_id, requirement_id);
CREATE INDEX IF NOT EXISTS idx_tracking_events_project_kpi
  ON project_tracking_events(project_id, kpi_id);

CREATE TABLE IF NOT EXISTS project_customer_insights (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_channel TEXT NOT NULL DEFAULT 'interview'
    CHECK (source_channel IN ('support','interview','store','analytics','competitor')),
  actor_role TEXT NOT NULL DEFAULT '',
  verbatim_quote TEXT NOT NULL,
  pain_summary TEXT NOT NULL DEFAULT '',
  linked_backlog_id TEXT,
  linked_requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_insights_project_created
  ON project_customer_insights(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_insights_project_req
  ON project_customer_insights(project_id, linked_requirement_id);

CREATE TABLE IF NOT EXISTS version_launch_readiness (
  version_id TEXT PRIMARY KEY REFERENCES project_versions(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  rollout_strategy TEXT NOT NULL DEFAULT '',
  rollback_plan TEXT NOT NULL DEFAULT '',
  data_compat_notes TEXT NOT NULL DEFAULT '',
  checks_json TEXT NOT NULL DEFAULT '{"rolloutReady":false,"rollbackReady":false,"dataCompatReady":false,"trackingVerified":false,"gtmSynced":false}'
    CHECK (json_valid(checks_json) AND json_type(checks_json)='object'),
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_version_launch_readiness_project
  ON version_launch_readiness(project_id);
`;
