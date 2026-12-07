/** Fresh-database tables: Requirements, pages and their drafts, milestones, assets, versions, page links and flows. Upgrades of existing databases live in migrations.ts. */
export const REQUIREMENTS_DDL = `

    -- 6. requirements
    CREATE TABLE IF NOT EXISTS requirements (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
      endpoint_ids_json TEXT NOT NULL DEFAULT '[]',
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      priority TEXT NOT NULL DEFAULT 'p1',
      doc_mode TEXT NOT NULL DEFAULT 'prd',
      jtbd_json TEXT,
      summary TEXT NOT NULL DEFAULT '',
      confirmed_version INTEGER NOT NULL DEFAULT 0,
      confirmed_at TEXT,
      prd_score INTEGER,
      pinned INTEGER NOT NULL DEFAULT 0,
      review_status TEXT NOT NULL DEFAULT 'ready',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_requirements_project_id ON requirements(project_id);
    CREATE INDEX IF NOT EXISTS idx_requirements_endpoint_id ON requirements(endpoint_id);
    CREATE INDEX IF NOT EXISTS idx_requirements_status ON requirements(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_requirements_updated_at ON requirements(updated_at DESC);

    -- 7. pages
    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
      endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
      code TEXT NOT NULL,
      base_code TEXT NOT NULL DEFAULT '',
      version_num INTEGER NOT NULL DEFAULT 1,
      legacy_code TEXT NOT NULL DEFAULT '',
      change_role TEXT NOT NULL DEFAULT 'new',
      change_note TEXT NOT NULL DEFAULT '',
      change_items_json TEXT NOT NULL DEFAULT '[]',
      spec_md TEXT NOT NULL DEFAULT '',
      is_reusable INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      entry_file TEXT NOT NULL DEFAULT 'index.html',
      menu_path TEXT NOT NULL DEFAULT '',
      canonical_key TEXT NOT NULL DEFAULT '',
      source_page_id TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      confirmed_version INTEGER NOT NULL DEFAULT 0,
      confirmed_at TEXT,
      review_status TEXT NOT NULL DEFAULT 'ready',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, requirement_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_pages_project_id ON pages(project_id);
    CREATE INDEX IF NOT EXISTS idx_pages_requirement_id ON pages(requirement_id);
    CREATE INDEX IF NOT EXISTS idx_pages_endpoint_id ON pages(endpoint_id);

    -- 8. working_drafts (2-Slot Working Draft Engine: strictly 'current' and 'previous')
    CREATE TABLE IF NOT EXISTS working_drafts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('requirement_prd', 'page_html')),
      entity_id TEXT NOT NULL,
      slot TEXT NOT NULL CHECK (slot IN ('current', 'previous')),
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL,
      UNIQUE(entity_type, entity_id, slot)
    );
    CREATE INDEX IF NOT EXISTS idx_working_drafts_project ON working_drafts(project_id);
    CREATE INDEX IF NOT EXISTS idx_working_drafts_entity ON working_drafts(entity_type, entity_id);

    -- 9. milestones (Immutable confirmed snapshots)
    CREATE TABLE IF NOT EXISTS milestones (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('requirement_prd', 'page_html', 'review_snapshot')),
      entity_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      label TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      package_id TEXT REFERENCES page_packages(id),
      summary_json TEXT NOT NULL DEFAULT '{}',
      confirmed_by TEXT NOT NULL DEFAULT 'system',
      confirmed_at TEXT NOT NULL,
      UNIQUE(entity_type, entity_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(project_id, confirmed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_milestones_entity ON milestones(entity_type, entity_id, version DESC);

    CREATE TABLE IF NOT EXISTS milestone_page_packages (
      milestone_id TEXT PRIMARY KEY REFERENCES milestones(id) ON DELETE CASCADE,
      entry_file TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS milestone_asset_blobs (
      hash TEXT PRIMARY KEY,
      bytes BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS milestone_asset_files (
      milestone_id TEXT NOT NULL REFERENCES milestone_page_packages(milestone_id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      hash TEXT NOT NULL REFERENCES milestone_asset_blobs(hash),
      PRIMARY KEY(milestone_id, path)
    );
    CREATE INDEX IF NOT EXISTS idx_milestone_asset_hash ON milestone_asset_files(hash);

    -- 10. assets (content-addressed SHA-256 dedupe)
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      sha256 TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      UNIQUE(project_id, sha256)
    );
    CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);
    CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);

    -- 26. project_versions (product release versions bound to requirements)
    CREATE TABLE IF NOT EXISTS project_versions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'planning',
      notes TEXT NOT NULL DEFAULT '',
      planned_date TEXT,
      launched_date TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_project_versions_project ON project_versions(project_id, sort_order DESC, created_at DESC);

    -- 27. project_version_requirements (many-to-many binding between versions and requirements)
    CREATE TABLE IF NOT EXISTS project_version_requirements (
      version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
      requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
      PRIMARY KEY (version_id, requirement_id)
    );
    CREATE INDEX IF NOT EXISTS idx_pvr_req ON project_version_requirements(requirement_id);

    -- 29. page_links (cross-page & cross-endpoint navigation graph)
    CREATE TABLE IF NOT EXISTS page_links (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      target_canonical_key TEXT NOT NULL DEFAULT '',
      target_code TEXT NOT NULL DEFAULT '',
      trigger_label TEXT NOT NULL DEFAULT '',
      link_type TEXT NOT NULL DEFAULT 'same_end',
      origin TEXT NOT NULL DEFAULT 'auto_scan' CHECK(origin IN ('auto_scan','manual','ai_declared')),
      params_note TEXT NOT NULL DEFAULT '',
      requirement_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_page_links_source ON page_links(project_id, source_page_id);
    CREATE INDEX IF NOT EXISTS idx_page_links_target ON page_links(project_id, target_page_id);
    CREATE INDEX IF NOT EXISTS idx_page_links_canonical ON page_links(project_id, target_canonical_key);

    -- 30. requirement_page_refs (context / reference shared page bindings per requirement)
    CREATE TABLE IF NOT EXISTS requirement_page_refs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'context' CHECK(role IN ('context', 'reference')),
      note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(requirement_id, page_id)
    );
    CREATE INDEX IF NOT EXISTS idx_req_page_refs_req ON requirement_page_refs(requirement_id);
    CREATE INDEX IF NOT EXISTS idx_req_page_refs_proj ON requirement_page_refs(project_id);

    -- 31. page_flow_rules (scenario swimlanes, external entries, condition-based interaction branches)
    CREATE TABLE IF NOT EXISTS page_flow_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      parent_rule_id TEXT REFERENCES page_flow_rules(id) ON DELETE CASCADE,
      modal_entry_file TEXT NOT NULL DEFAULT '',
      entry_code TEXT NOT NULL DEFAULT '',
      scenario_name TEXT NOT NULL DEFAULT '主流程',
      source_type TEXT NOT NULL DEFAULT 'page' CHECK(source_type IN ('page', 'external')),
      source_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      external_entry_type TEXT NOT NULL DEFAULT '',
      external_entry_label TEXT NOT NULL DEFAULT '',
      trigger_label TEXT NOT NULL DEFAULT '',
      condition_expr TEXT NOT NULL DEFAULT '',
      action_type TEXT NOT NULL DEFAULT 'forward' CHECK(action_type IN ('forward', 'return_to_source', 'toast_stay', 'stay_end')),
      target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      target_entry_code TEXT NOT NULL DEFAULT '',
      target_view_key TEXT NOT NULL DEFAULT '',
      feedback_text TEXT NOT NULL DEFAULT '',
      params_note TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_page_flow_rules_project ON page_flow_rules(project_id);
    CREATE INDEX IF NOT EXISTS idx_page_flow_rules_page ON page_flow_rules(page_id);
    CREATE INDEX IF NOT EXISTS idx_page_flow_rules_req ON page_flow_rules(requirement_id);

    -- 31b. page_notifications (structured page-level notification & push triggers)
    CREATE TABLE IF NOT EXISTS page_notifications (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      trigger_event TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL DEFAULT 'in_app',
      title TEXT NOT NULL DEFAULT '',
      body_template TEXT NOT NULL DEFAULT '',
      target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_page_notifications_page ON page_notifications(page_id);
    CREATE INDEX IF NOT EXISTS idx_page_notifications_proj ON page_notifications(project_id);

    -- 38. Project-level main flow blueprints & requirement bindings (v1.2.2 / v1.2.3)
    CREATE TABLE IF NOT EXISTS project_flows (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
      code TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      review_status TEXT NOT NULL DEFAULT 'ready',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_flows_proj ON project_flows(project_id, endpoint_id, sort_order);

    CREATE TABLE IF NOT EXISTS requirement_flows (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
      project_flow_id TEXT REFERENCES project_flows(id) ON DELETE SET NULL,
      endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      review_status TEXT NOT NULL DEFAULT 'ready',
      layout_direction TEXT NOT NULL DEFAULT 'horizontal',
      sort_order INTEGER NOT NULL DEFAULT 0,
      version_no INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_req_flows_req ON requirement_flows(project_id, requirement_id, endpoint_id, sort_order);

    CREATE TABLE IF NOT EXISTS requirement_flow_nodes (
      id TEXT PRIMARY KEY,
      flow_id TEXT NOT NULL REFERENCES requirement_flows(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES pages(id) ON DELETE RESTRICT,
      view_key TEXT NOT NULL DEFAULT '',
      parent_node_id TEXT REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
      node_kind TEXT NOT NULL DEFAULT 'page' CHECK (node_kind IN ('page', 'entry', 'decision')),
      node_label TEXT NOT NULL DEFAULT '',
      node_role TEXT NOT NULL DEFAULT 'reused' CHECK(node_role IN ('new', 'modified', 'reused')),
      trigger_label TEXT NOT NULL DEFAULT '',
      target_flow_id TEXT,
      lane_id TEXT,
      lane_label TEXT,
      pos_x REAL,
      pos_y REAL,
      is_terminal INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_req_flow_nodes_flow ON requirement_flow_nodes(flow_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_req_flow_nodes_page ON requirement_flow_nodes(page_id);

    CREATE TABLE IF NOT EXISTS requirement_flow_edges (
      id TEXT PRIMARY KEY,
      flow_id TEXT NOT NULL REFERENCES requirement_flows(id) ON DELETE CASCADE,
      source_node_id TEXT NOT NULL REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
      target_node_id TEXT NOT NULL REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
      edge_type TEXT NOT NULL DEFAULT 'main' CHECK (edge_type IN ('main', 'branch', 'merge', 'loop_back')),
      condition_label TEXT NOT NULL DEFAULT '',
      trigger_label TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_req_flow_edges_flow ON requirement_flow_edges(flow_id);
`;
