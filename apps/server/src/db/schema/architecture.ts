/**
 * Phase C (TOGAF-Lite Enterprise Architecture): domain entities, endpoint bindings, ADRs, and actor capabilities.
 * Executed both in the `2026_12_phase_c_architecture` migration and in `initSchema` after `runSchemaMigrations`
 * so fresh and upgraded databases have identical tables, foreign keys, and indexes.
 */
export const ARCHITECTURE_DDL = `
CREATE UNIQUE INDEX IF NOT EXISTS ux_arch_endpoint_project_id
  ON endpoints(project_id, id);

CREATE TABLE IF NOT EXISTS project_domain_entities (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_key TEXT NOT NULL,
  name TEXT NOT NULL,
  id_prefix TEXT NOT NULL,
  id_pattern TEXT NOT NULL,
  id_example TEXT NOT NULL,
  deprecated_prefixes_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(deprecated_prefixes_json) AND json_type(deprecated_prefixes_json)='array'),
  canonical_fields_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(canonical_fields_json) AND json_type(canonical_fields_json)='array'),
  state_machine_json TEXT NOT NULL DEFAULT '{"states":[],"transitions":[]}'
    CHECK (json_valid(state_machine_json) AND json_type(state_machine_json)='object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, entity_key),
  UNIQUE (project_id, id_prefix)
);

CREATE TABLE IF NOT EXISTS project_domain_entity_endpoints (
  project_id TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  PRIMARY KEY (project_id, entity_key, endpoint_id),
  FOREIGN KEY (project_id, entity_key)
    REFERENCES project_domain_entities(project_id, entity_key) ON DELETE CASCADE,
  FOREIGN KEY (project_id, endpoint_id)
    REFERENCES endpoints(project_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_arch_entity_endpoint
  ON project_domain_entity_endpoints(project_id, endpoint_id, entity_key);

CREATE TABLE IF NOT EXISTS project_adrs (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed','accepted','superseded')),
  context TEXT NOT NULL,
  decision TEXT NOT NULL,
  rejected_alternatives_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(rejected_alternatives_json) AND json_type(rejected_alternatives_json)='array'),
  affected_scope_json TEXT NOT NULL
    CHECK (json_valid(affected_scope_json) AND json_type(affected_scope_json)='object'),
  superseded_by TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, id),
  CHECK ((status='superseded') = (superseded_by IS NOT NULL)),
  CHECK (superseded_by IS NULL OR superseded_by <> id),
  FOREIGN KEY (project_id, superseded_by) REFERENCES project_adrs(project_id, id)
);
CREATE INDEX IF NOT EXISTS ix_arch_adr_status ON project_adrs(project_id, status, id);
CREATE INDEX IF NOT EXISTS ix_arch_adr_successor ON project_adrs(project_id, superseded_by);

CREATE TABLE IF NOT EXISTS project_actor_capabilities (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  endpoint_id TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  allowed_actions_json TEXT NOT NULL
    CHECK (json_valid(allowed_actions_json) AND json_type(allowed_actions_json)='array'),
  data_scope TEXT NOT NULL,
  restrictions_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(restrictions_json) AND json_type(restrictions_json)='array'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, endpoint_id, actor_key),
  FOREIGN KEY (project_id, endpoint_id)
    REFERENCES endpoints(project_id, id) ON DELETE CASCADE
);
`;
