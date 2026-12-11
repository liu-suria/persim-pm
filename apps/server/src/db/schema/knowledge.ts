/** Fresh-database tables: Knowledge rules and their history, prompt templates, API contracts, dev issues and UI libraries. Upgrades of existing databases live in migrations.ts. */
export const KNOWLEDGE_DDL = `

    -- 14. api_contracts (OpenAPI contracts)
    CREATE TABLE IF NOT EXISTS api_contracts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '1.0.0',
      format TEXT NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'yaml')),
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'deprecated')),
      spec_text TEXT NOT NULL,
      endpoint_count INTEGER NOT NULL DEFAULT 0,
      paths_summary_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_contracts_project ON api_contracts(project_id);
    CREATE INDEX IF NOT EXISTS idx_api_contracts_req ON api_contracts(requirement_id);

    -- 15. dev_issues (tri-party dev collaboration issues)
    CREATE TABLE IF NOT EXISTS dev_issues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
      contract_id TEXT REFERENCES api_contracts(id) ON DELETE SET NULL,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      work_order_id TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
      from_track TEXT NOT NULL DEFAULT 'frontend',
      to_track TEXT NOT NULL DEFAULT 'product',
      category TEXT NOT NULL DEFAULT 'clarification',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      reply TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dev_issues_project_status ON dev_issues(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_dev_issues_req ON dev_issues(requirement_id);
    CREATE INDEX IF NOT EXISTS idx_dev_issues_contract ON dev_issues(contract_id);
    CREATE INDEX IF NOT EXISTS idx_dev_issues_status_created ON dev_issues(status, created_at DESC);

    -- 17. knowledge_rules (central AI skills/rules/templates)
    CREATE TABLE IF NOT EXISTS knowledge_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'project')),
      category TEXT NOT NULL DEFAULT 'rule' CHECK (category IN ('skill', 'rule', 'template')),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      task_stage TEXT,
      first_public_version INTEGER DEFAULT 1,
      retro_source_ref TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_rules_scope ON knowledge_rules(scope, enabled);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_knowledge_rules_retro_source
      ON knowledge_rules(project_id, retro_source_ref)
      WHERE retro_source_ref IS NOT NULL;

    CREATE TABLE IF NOT EXISTS workbench_standards (
      dimension TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      markdown TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS method_replay_samples (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      work_order_id TEXT NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      criteria TEXT NOT NULL,
      instructions TEXT NOT NULL,
      user_input TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      family_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      layout TEXT NOT NULL,
      messages TEXT NOT NULL,
      UNIQUE(family_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_method_replay_project ON method_replay_samples(project_id, created_at);

    CREATE TABLE IF NOT EXISTS method_replay_runs (
      id TEXT PRIMARY KEY,
      sample_id TEXT NOT NULL REFERENCES method_replay_samples(id) ON DELETE CASCADE,
      request_id TEXT,
      source TEXT NOT NULL,
      model TEXT NOT NULL,
      status TEXT NOT NULL,
      delivery TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      temperature REAL,
      UNIQUE(sample_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS method_replay_origins (
      sample_id TEXT PRIMARY KEY REFERENCES method_replay_samples(id) ON DELETE CASCADE,
      receipt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS method_replay_assessments (
      id INTEGER PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES method_replay_runs(id) ON DELETE CASCADE,
      reviewer TEXT NOT NULL,
      reviewed_at TEXT NOT NULL,
      items TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_method_replay_assessments ON method_replay_assessments(run_id, id);

    CREATE TABLE IF NOT EXISTS rule_review_drafts (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL REFERENCES knowledge_rules(id) ON DELETE CASCADE,
      override_project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      proposal_json TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      inherit INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('pending', 'superseded', 'confirmed')),
      analysis_id TEXT,
      analysis_json TEXT,
      context_hash TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      confirmed_version INTEGER,
      confirmed_by TEXT,
      confirmed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS rule_case_evidence (
      analysis_id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES rule_review_drafts(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, work_order_id TEXT NOT NULL,
      source_hash TEXT NOT NULL, evidence_json TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_rule_review_pending ON rule_review_drafts
      (rule_id, IFNULL(override_project_id, '')) WHERE status='pending';

    -- 22. prompt_templates (centralized role-scoped AI prompt library)
    CREATE TABLE IF NOT EXISTS prompt_templates (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('product','prd','prototype','rework','frontend','backend','qa','research')),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prompt_templates_role ON prompt_templates(role, enabled);

    -- 25e. rule_versions (knowledge_rules edit history & rollback)
    CREATE TABLE IF NOT EXISTS rule_versions (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL REFERENCES knowledge_rules(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      reason TEXT NOT NULL DEFAULT '',
      change_note TEXT NOT NULL DEFAULT '',
      changed_by TEXT NOT NULL DEFAULT 'pm',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rule_versions_rule ON rule_versions(rule_id, version DESC);

    -- 33. ui_libraries (v2.15: per-endpoint UI template library — components + scene pages)
    CREATE TABLE IF NOT EXISTS ui_libraries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      endpoint_id TEXT NOT NULL UNIQUE REFERENCES endpoints(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      base_css TEXT NOT NULL DEFAULT '',
      base_js TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      shell_contract_json TEXT,
      published_version INTEGER NOT NULL DEFAULT 0,
      draft_dirty INTEGER NOT NULL DEFAULT 1,
      source_template_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ui_libraries_project ON ui_libraries(project_id);

    -- 34. ui_library_items (editable draft rows; kind = component | scene)
    CREATE TABLE IF NOT EXISTS ui_library_items (
      id TEXT PRIMARY KEY,
      library_id TEXT NOT NULL REFERENCES ui_libraries(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('component', 'scene')),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL DEFAULT '',
      html TEXT NOT NULL DEFAULT '',
      css TEXT NOT NULL DEFAULT '',
      states_json TEXT NOT NULL DEFAULT '{}',
      slots_json TEXT NOT NULL DEFAULT '[]',
      required_blocks_json TEXT NOT NULL DEFAULT '[]',
      allowed_components_json TEXT NOT NULL DEFAULT '[]',
      dev_notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(library_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_ui_library_items_lib ON ui_library_items(library_id, kind, sort_order);

    -- 35. ui_library_versions (immutable published snapshots)
    CREATE TABLE IF NOT EXISTS ui_library_versions (
      id TEXT PRIMARY KEY,
      library_id TEXT NOT NULL REFERENCES ui_libraries(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      shell_contract_json TEXT,
      snapshot_json TEXT NOT NULL,
      item_count INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT NOT NULL DEFAULT '',
      published_by TEXT NOT NULL DEFAULT '',
      published_at TEXT NOT NULL,
      UNIQUE(library_id, version)
    );

    -- 36. ui_library_gaps (components the AI needed but the library lacks)
    CREATE TABLE IF NOT EXISTS ui_library_gaps (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      endpoint_id TEXT NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
      suggested_code TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL DEFAULT '',
      suggestion TEXT NOT NULL DEFAULT '',
      source_pages_json TEXT NOT NULL DEFAULT '[]',
      work_order_id TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
      resolved_code TEXT NOT NULL DEFAULT '',
      resolved_version INTEGER NOT NULL DEFAULT 0,
      report_count INTEGER NOT NULL DEFAULT 1,
      reported_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ui_library_gaps_ep ON ui_library_gaps(endpoint_id, status);

    -- 37. design_reference_sources (curated external design reference repositories)
    CREATE TABLE IF NOT EXISTS design_reference_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      repo_owner TEXT NOT NULL,
      repo_name TEXT NOT NULL,
      branch TEXT NOT NULL DEFAULT 'main',
      index_path TEXT NOT NULL DEFAULT 'data/index.json',
      skills_path TEXT NOT NULL DEFAULT 'data/skills.json',
      enabled INTEGER NOT NULL DEFAULT 1,
      item_count INTEGER NOT NULL DEFAULT 0,
      skill_count INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(repo_owner, repo_name, branch)
    );

    -- 38. design_references (synced or custom UI/UX design references)
    CREATE TABLE IF NOT EXISTS design_references (
      id TEXT PRIMARY KEY,
      source_id TEXT REFERENCES design_reference_sources(id) ON DELETE CASCADE,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      category_zh TEXT NOT NULL DEFAULT '',
      category_slug TEXT NOT NULL DEFAULT '',
      creator TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      card_url TEXT NOT NULL DEFAULT '',
      poster_url TEXT NOT NULL DEFAULT '',
      video_url TEXT NOT NULL DEFAULT '',
      file_path TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      tags_zh_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      detail_markdown TEXT NOT NULL DEFAULT '',
      detail_fetched_at TEXT,
      is_custom INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_references_source_ext ON design_references(source_id, external_id);
    CREATE INDEX IF NOT EXISTS idx_design_references_category ON design_references(category_slug);

    -- 39. design_curated_skills (curated design skills catalog synced from reference sources)
    CREATE TABLE IF NOT EXISTS design_curated_skills (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES design_reference_sources(id) ON DELETE CASCADE,
      external_id TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      category_zh TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      repo TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_design_curated_skills_source ON design_curated_skills(source_id);

    -- 40. project_design_references (project-pinned design references)
    CREATE TABLE IF NOT EXISTS project_design_references (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      reference_id TEXT NOT NULL REFERENCES design_references(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      PRIMARY KEY(project_id, reference_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_design_references_ref ON project_design_references(reference_id);
`;
