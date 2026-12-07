/** Fresh-database tables: Accounts, projects, endpoints, members, tokens, OAuth, devices, settings, audit and delivery records. Upgrades of existing databases live in migrations.ts. */
export const ACCOUNTS_DDL = `
    -- 0. schema_migrations
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    -- 1. users
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'pm' CHECK (role IN ('admin', 'pm', 'designer', 'dev', 'reviewer')),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );

    -- 2. sessions
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS used_setup_tokens (digest TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS login_failures (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      first_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ops_exchange_codes (
      digest TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      valid_until INTEGER NOT NULL,
      session_until INTEGER NOT NULL
    );

    -- 3. projects
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      brand_color TEXT NOT NULL DEFAULT '#4F46E5',
      logo_url TEXT,
      public_domain TEXT,
      requirement_code_prefix TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      prototype_mode TEXT NOT NULL DEFAULT 'legacy' CHECK (prototype_mode IN ('legacy','shadow','atomic')),
      prototype_epoch INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
    CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);

    -- An old request must never recreate a permanently deleted project.
    CREATE TABLE IF NOT EXISTS project_create_requests (
      actor_id TEXT NOT NULL, request_id TEXT NOT NULL, intent_hash TEXT NOT NULL,
      project_id TEXT UNIQUE REFERENCES projects(id) ON DELETE SET NULL,
      PRIMARY KEY (actor_id,request_id));

    -- 4. endpoints
    CREATE TABLE IF NOT EXISTS endpoints (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'mobile',
      logo_url TEXT,
      brand_color TEXT NOT NULL DEFAULT '#4F46E5',
      tech_stack TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      template_id TEXT,
      code_prefix TEXT NOT NULL DEFAULT '',
      viewport_width INTEGER NOT NULL DEFAULT 0,
      viewport_height INTEGER NOT NULL DEFAULT 0,
      device_frame TEXT NOT NULL DEFAULT 'auto',
      description TEXT NOT NULL DEFAULT '',
      target_users_json TEXT NOT NULL DEFAULT '[]',
      supported_features TEXT NOT NULL DEFAULT '',
      navigation_notes TEXT NOT NULL DEFAULT '',
      menu_paths_json TEXT NOT NULL DEFAULT '[]',
      shell_profile_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE(project_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_endpoints_project_id ON endpoints(project_id);

    -- 5a. project_standard_overrides (project-level overrides of workbench standards & configs)
    CREATE TABLE IF NOT EXISTS project_standard_overrides (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      dimension TEXT NOT NULL DEFAULT 'language_fields',
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      label TEXT NOT NULL,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, kind, key)
    );
    CREATE INDEX IF NOT EXISTS idx_proj_std_overrides_proj_kind ON project_standard_overrides(project_id, kind);
    CREATE INDEX IF NOT EXISTS idx_proj_std_overrides_proj_dim ON project_standard_overrides(project_id, dimension);

    -- 5b. project_release_logs (structured release / update records per project)
    CREATE TABLE IF NOT EXISTS project_release_logs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      log_key TEXT NOT NULL,
      label TEXT NOT NULL,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, log_key)
    );
    CREATE INDEX IF NOT EXISTS idx_proj_release_logs_proj ON project_release_logs(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS release_log_publications (
      request_id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      log_id TEXT UNIQUE REFERENCES project_release_logs(id) ON DELETE SET NULL,
      actor_id TEXT NOT NULL,
      intent_hash TEXT NOT NULL,
      member_ids_json TEXT,
      notification_id TEXT,
      notified_count INTEGER
    );

    -- 5c. project_api_docs (external API doc links per project)
    CREATE TABLE IF NOT EXISTS project_api_docs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      doc_key TEXT NOT NULL,
      label TEXT NOT NULL,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, doc_key)
    );
    CREATE INDEX IF NOT EXISTS idx_proj_api_docs_proj ON project_api_docs(project_id, updated_at DESC);

    -- 18. integrations
    CREATE TABLE IF NOT EXISTS integrations (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_integrations_project ON integrations(project_id);

    -- 19. audit_logs
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      actor TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_project_created ON audit_logs(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS project_trash_history (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      last_deleted_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS project_trash_views (
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY(session_id, project_id)
    );

    -- 20. project_members (review site & project-scoped members)
    CREATE TABLE IF NOT EXISTS project_members (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer',
      password_hash TEXT NOT NULL,
      can_view_prd INTEGER NOT NULL DEFAULT 1,
      can_download_prd INTEGER NOT NULL DEFAULT 0,
      scope_type TEXT NOT NULL DEFAULT 'project' CHECK(scope_type IN ('project','version','requirement')),
      scope_ids_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      session_version INTEGER NOT NULL DEFAULT 0,
      UNIQUE(project_id, username)
    );
    CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);

    CREATE TABLE IF NOT EXISTS revoked_review_sessions (
      digest TEXT PRIMARY KEY,
      expires INTEGER NOT NULL
    );

    -- 21. dev_tokens (project-scoped developer access tokens)
    CREATE TABLE IF NOT EXISTS dev_tokens (
      issued_by_user_id TEXT,
      issued_by_role TEXT,
      review_owner TEXT,
      review_token_kind TEXT,
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      track TEXT NOT NULL DEFAULT 'fullstack' CHECK(track IN ('frontend','backend','fullstack','product')),
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      revoked_at TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dev_tokens_project ON dev_tokens(project_id);
    CREATE INDEX IF NOT EXISTS idx_dev_tokens_project_label ON dev_tokens(project_id, label);

    -- 23. system_settings (global workbench runtime settings)
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 25g. OAuth 2.1 (PKCE + Dynamic Client Registration for Streamable HTTP MCP)
    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL DEFAULT '',
      redirect_uris_json TEXT NOT NULL,
      grant_types_json TEXT NOT NULL DEFAULT '["authorization_code","refresh_token"]',
      token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      code_challenge_method TEXT NOT NULL DEFAULT 'S256',
      scope TEXT NOT NULL DEFAULT '',
      resource TEXT NOT NULL DEFAULT '',
      principal_type TEXT NOT NULL CHECK (principal_type IN ('workbench_admin', 'review_member')),
      project_id TEXT,
      member_id TEXT,
      user_id TEXT,
      actor_name TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires_at);

    CREATE TABLE IF NOT EXISTS oauth_tokens (
      token_hash TEXT PRIMARY KEY,
      refresh_token_hash TEXT,
      client_id TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT '',
      principal_type TEXT NOT NULL CHECK (principal_type IN ('workbench_admin', 'review_member')),
      project_id TEXT,
      member_id TEXT,
      user_id TEXT,
      actor_name TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      refresh_expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_refresh ON oauth_tokens(refresh_token_hash);
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_member ON oauth_tokens(project_id, member_id);

    -- 28. prototype_templates (industry-grade SOP prototype style templates)
    CREATE TABLE IF NOT EXISTS prototype_templates (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      industry TEXT NOT NULL DEFAULT 'general',
      endpoint_kind TEXT NOT NULL DEFAULT 'desktop',
      description TEXT NOT NULL DEFAULT '',
      design_tokens_json TEXT NOT NULL DEFAULT '{}',
      sop_rules TEXT NOT NULL DEFAULT '',
      skeleton_html TEXT NOT NULL DEFAULT '',
      is_builtin INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prototype_templates_kind ON prototype_templates(endpoint_kind, industry);

    -- 37. Device short-code pairing & workbench MCP device credentials
    CREATE TABLE IF NOT EXISTS device_pairing_requests (
      pair_id TEXT PRIMARY KEY,
      slot INTEGER NOT NULL,
      user_code TEXT NOT NULL,
      proof_hash TEXT NOT NULL,
      client_name TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(slot, user_code)
    );
    CREATE INDEX IF NOT EXISTS idx_device_pairing_expires ON device_pairing_requests(expires_at);

    CREATE TABLE IF NOT EXISTS device_pairing_decisions (
      pair_id TEXT PRIMARY KEY REFERENCES device_pairing_requests(pair_id) ON DELETE CASCADE,
      decision TEXT NOT NULL CHECK(decision IN ('approve', 'deny')),
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      decided_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS device_credentials (
      key_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'device' CHECK(source IN ('device')),
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      display_prefix TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_device_credentials_owner ON device_credentials(owner_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS device_pairing_rate_limits (
      bucket_key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL
    );
`;
