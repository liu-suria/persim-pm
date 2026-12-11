export const OPERATIONS_DDL = `
  CREATE TABLE IF NOT EXISTS persim_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS async_jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (
      'snapshot_publish',
      'snapshot_preflight',
      'snapshot_changelog',
      'snapshot_activate',
      'manual_generate'
    )),
    target_id TEXT,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    progress_pct INTEGER NOT NULL DEFAULT 0,
    stage_label TEXT NOT NULL DEFAULT '',
    payload_hash TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    result_json TEXT,
    error_code TEXT,
    error_text TEXT,
    error_details_json TEXT,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_async_jobs_project_kind
    ON async_jobs(project_id, kind, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_async_jobs_single_active
    ON async_jobs(project_id, kind)
    WHERE status IN ('queued', 'running');

  CREATE TABLE IF NOT EXISTS endpoint_golden_pages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '',
    pinned_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(endpoint_id, page_id)
  );
  CREATE INDEX IF NOT EXISTS idx_endpoint_golden_pages_ep
    ON endpoint_golden_pages(project_id, endpoint_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_endpoint_golden_pages_page
    ON endpoint_golden_pages(page_id);

  CREATE TABLE IF NOT EXISTS skill_metadata (
    rule_id TEXT PRIMARY KEY REFERENCES knowledge_rules(id) ON DELETE CASCADE,
    slug TEXT NOT NULL UNIQUE,
    source_repo TEXT NOT NULL DEFAULT 'builtin',
    source_url TEXT NOT NULL DEFAULT '',
    license TEXT NOT NULL DEFAULT 'MIT',
    trigger_stage TEXT NOT NULL DEFAULT 'general',
    tags_json TEXT NOT NULL DEFAULT '[]',
    author TEXT NOT NULL DEFAULT 'persim-pm',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS version_manuals (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
    snapshot_id TEXT,
    title TEXT NOT NULL,
    audience TEXT NOT NULL DEFAULT 'end_user' CHECK (audience IN ('end_user', 'ops', 'internal')),
    visibility_scope TEXT NOT NULL DEFAULT 'project_all' CHECK (visibility_scope IN ('project_all', 'version_scoped', 'internal_only')),
    show_on_review_site INTEGER NOT NULL DEFAULT 0,
    markdown_body TEXT NOT NULL DEFAULT '',
    highlights_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_version_manuals_project_ver
    ON version_manuals(project_id, version_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_version_manuals_version
    ON version_manuals(version_id);

  CREATE TABLE IF NOT EXISTS version_manual_chunks (
    id TEXT PRIMARY KEY,
    manual_id TEXT NOT NULL REFERENCES version_manuals(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    requirement_id TEXT,
    page_id TEXT,
    heading TEXT NOT NULL DEFAULT '',
    body_md TEXT NOT NULL DEFAULT '',
    annotations_json TEXT NOT NULL DEFAULT '[]',
    screenshot_data_url TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_version_manual_chunks_manual
    ON version_manual_chunks(manual_id, sort_order ASC);

  CREATE TABLE IF NOT EXISTS project_charters (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    vision TEXT NOT NULL DEFAULT '',
    problem_statement TEXT NOT NULL DEFAULT '',
    target_users TEXT NOT NULL DEFAULT '',
    non_goals TEXT NOT NULL DEFAULT '',
    success_summary TEXT NOT NULL DEFAULT '',
    business_objectives TEXT NOT NULL DEFAULT '',
    business_value TEXT NOT NULL DEFAULT '',
    market_opportunity TEXT NOT NULL DEFAULT '',
    value_proposition TEXT NOT NULL DEFAULT '',
    risks_assumptions TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_usage_logs (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    integration_id TEXT,
    model TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT 'builtin_llm',
    status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'fallback_ok')),
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_project_id ON ai_usage_logs(project_id);
  CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created
    ON ai_usage_logs(created_at DESC);

  CREATE TABLE IF NOT EXISTS requirement_document_imports (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY (project_id, actor_id, request_id)
  );

  CREATE TABLE IF NOT EXISTS requirement_qa_cases (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'functional' CHECK (category IN ('functional', 'boundary', 'exception', 'permission')),
    title TEXT NOT NULL,
    precondition TEXT NOT NULL DEFAULT '',
    steps TEXT NOT NULL DEFAULT '',
    expected_result TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'p1' CHECK (priority IN ('p0', 'p1', 'p2')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'passed', 'failed', 'blocked')),
    updated_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_requirement_qa_cases_project_id ON requirement_qa_cases(project_id);
  CREATE INDEX IF NOT EXISTS idx_req_qa_cases_req
    ON requirement_qa_cases(requirement_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS outbound_webhooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    secret_enc TEXT NOT NULL DEFAULT '',
    events_json TEXT NOT NULL DEFAULT '["*"]',
    use_proxy INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_status INTEGER,
    last_error TEXT NOT NULL DEFAULT '',
    last_triggered_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS outbound_webhook_deliveries (
    id TEXT PRIMARY KEY,
    webhook_id TEXT NOT NULL REFERENCES outbound_webhooks(id) ON DELETE CASCADE,
    event TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    lease_token TEXT,
    next_retry_at TEXT,
    last_status_code INTEGER,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    delivered_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status_retry
    ON outbound_webhook_deliveries(status, next_retry_at);
  CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook
    ON outbound_webhook_deliveries(webhook_id);
  CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_created
    ON outbound_webhook_deliveries(created_at DESC);

  CREATE TABLE IF NOT EXISTS project_kpis (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    metric_unit TEXT NOT NULL DEFAULT '',
    baseline_value TEXT NOT NULL DEFAULT '',
    target_value TEXT NOT NULL DEFAULT '',
    current_value TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'on_track' CHECK (status IN ('on_track', 'at_risk', 'achieved', 'paused')),
    owner TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_project_kpis_project ON project_kpis(project_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS project_competitors (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    strengths TEXT NOT NULL DEFAULT '',
    weaknesses TEXT NOT NULL DEFAULT '',
    differentiation TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_project_competitors_project ON project_competitors(project_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS requirement_backlog_meta (
    requirement_id TEXT PRIMARY KEY REFERENCES requirements(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'retrospective', 'annotation', 'dev_issue')),
    source_ref_id TEXT,
    rice_reach REAL NOT NULL DEFAULT 1,
    rice_impact REAL NOT NULL DEFAULT 1,
    rice_confidence REAL NOT NULL DEFAULT 0.8,
    rice_effort REAL NOT NULL DEFAULT 1,
    rice_score REAL NOT NULL DEFAULT 0.8,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_backlog_meta_idempotent_source
    ON requirement_backlog_meta(project_id, source_type, source_ref_id)
    WHERE source_ref_id IS NOT NULL AND source_ref_id != '';
  CREATE INDEX IF NOT EXISTS idx_backlog_meta_project
    ON requirement_backlog_meta(project_id);

  CREATE TABLE IF NOT EXISTS requirement_acceptance_items (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    given_text TEXT NOT NULL DEFAULT '',
    when_text TEXT NOT NULL DEFAULT '',
    then_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'passed', 'failed', 'waived')),
    verified_by TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_requirement_acceptance_items_project_id ON requirement_acceptance_items(project_id);
  CREATE INDEX IF NOT EXISTS idx_req_acceptance_req ON requirement_acceptance_items(requirement_id, sort_order ASC);

  CREATE TABLE IF NOT EXISTS version_retrospectives (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL UNIQUE REFERENCES project_versions(id) ON DELETE CASCADE,
    summary TEXT NOT NULL DEFAULT '',
    what_went_well TEXT NOT NULL DEFAULT '',
    what_to_improve TEXT NOT NULL DEFAULT '',
    kpi_results_json TEXT NOT NULL DEFAULT '[]',
    follow_up_items_json TEXT NOT NULL DEFAULT '[]',
    updated_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_version_retrospectives_project_id ON version_retrospectives(project_id);

  CREATE TABLE IF NOT EXISTS project_rule_overrides (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL REFERENCES knowledge_rules(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
    content TEXT,
    PRIMARY KEY(project_id, rule_id)
  );
`;
