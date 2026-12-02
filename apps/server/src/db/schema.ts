import { ensureMaterialsTables } from './materials-schema.js';
import { ensureWorkbenchStandardsTable } from '../modules/workbench-standards/standards.js';
import type { DatabaseSync } from 'node:sqlite';
import { ensureProposalReviewTables } from './proposal-review-schema.js';
import { runSchemaMigrations } from './migrations.js';
import { backfillSnapshotSummaries } from './snapshot-summaries.js';
import { ensureRevisionTriggers } from './revisions.js';
import { ensurePageSpecRevisionsAndFts } from './page-storage-index.js';
import { ensurePersimV1Baseline } from './v1-extensions.js';

export { runSchemaMigrations } from './migrations.js';

export const CORE_TABLES = [
  'users',
  'sessions',
  'projects',
  'endpoints',
  'project_standard_overrides',
  'project_release_logs',
  'project_api_docs',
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
  db.exec(`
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
      summary_json TEXT NOT NULL DEFAULT '{}',
      confirmed_by TEXT NOT NULL DEFAULT 'system',
      confirmed_at TEXT NOT NULL,
      UNIQUE(entity_type, entity_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(project_id, confirmed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_milestones_entity ON milestones(entity_type, entity_id, version DESC);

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

    -- 11. work_orders (AI collaboration work orders)
    CREATE TABLE IF NOT EXISTS work_order_create_requests (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      intent_hash TEXT NOT NULL,
      work_order_id TEXT NOT NULL,
      PRIMARY KEY(project_id, actor_id, request_id)
    );

    CREATE TABLE IF NOT EXISTS work_orders (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      linked_requirement_ids_json TEXT NOT NULL DEFAULT '[]',
      linked_page_ids_json TEXT NOT NULL DEFAULT '[]',
      title TEXT NOT NULL,
      goal TEXT NOT NULL DEFAULT '',
      workflow_type TEXT NOT NULL DEFAULT 'product',
      brief TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'submitted', 'awaiting_review', 'rework', 'accepted', 'resolved', 'closed')),
      priority TEXT NOT NULL DEFAULT 'p1',
      assignee TEXT NOT NULL DEFAULT 'ai',
      created_by TEXT NOT NULL DEFAULT 'pm',
      pipeline_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_orders_project_status ON work_orders(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_work_orders_req ON work_orders(requirement_id);
    CREATE INDEX IF NOT EXISTS idx_work_orders_status_updated ON work_orders(status, updated_at DESC);

    -- 12. annotations (4D DOM canvas pin annotations)
    CREATE TABLE IF NOT EXISTS annotations (
      requirement_id TEXT,
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      work_order_id TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
      milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
      target_type TEXT NOT NULL DEFAULT 'prototype',
      category TEXT NOT NULL DEFAULT 'general',
      x_pct REAL NOT NULL DEFAULT 0,
      y_pct REAL NOT NULL DEFAULT 0,
      css_selector TEXT NOT NULL DEFAULT '',
      element_tag TEXT NOT NULL DEFAULT '',
      entry_name TEXT NOT NULL DEFAULT '',
      viewport TEXT NOT NULL DEFAULT 'desktop',
      anchor_text TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
      author_name TEXT NOT NULL DEFAULT 'reviewer',
      author_role TEXT NOT NULL DEFAULT 'pm',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_annotations_project ON annotations(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_annotations_page ON annotations(page_id, status);
    CREATE INDEX IF NOT EXISTS idx_annotations_work_order ON annotations(work_order_id);
    CREATE INDEX IF NOT EXISTS idx_annotations_milestone ON annotations(milestone_id);
    CREATE INDEX IF NOT EXISTS idx_annotations_status_created ON annotations(status, created_at DESC);

    -- 12b. annotation_comments (threaded replies on review annotations)
    CREATE TABLE IF NOT EXISTS annotation_comments (
      id TEXT PRIMARY KEY,
      annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL DEFAULT 'reviewer',
      author_role TEXT NOT NULL DEFAULT 'pm',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_annotation_comments_ann ON annotation_comments(annotation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_annotation_comments_project ON annotation_comments(project_id);

    -- 13. guest_links (expiring/scoped watermarked review links)
    CREATE TABLE IF NOT EXISTS guest_links (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
      label TEXT NOT NULL DEFAULT '外部评审链接',
      token_hash TEXT NOT NULL UNIQUE,
      share_token TEXT,
      scope_type TEXT NOT NULL DEFAULT 'project',
      scope_ids_json TEXT NOT NULL DEFAULT '[]',
      watermark TEXT NOT NULL DEFAULT '',
      passcode_hash TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed_at TEXT,
      created_by TEXT NOT NULL DEFAULT 'pm',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_guest_links_project ON guest_links(project_id);
    CREATE INDEX IF NOT EXISTS idx_guest_links_token_hash ON guest_links(token_hash);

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
    CREATE INDEX IF NOT EXISTS idx_dev_issues_status_created ON dev_issues(status, created_at DESC);

    -- 16. pm_skill_runs (idea wizard & CPO PRD grader history)
    CREATE TABLE IF NOT EXISTS pm_skill_runs (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
      skill_type TEXT NOT NULL CHECK (skill_type IN ('idea_questions', 'idea_synthesize', 'prd_grade')),
      input_json TEXT NOT NULL,
      output_json TEXT NOT NULL,
      score INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pm_skill_runs_project ON pm_skill_runs(project_id, created_at DESC);

    -- 17. knowledge_rules (central AI skills/rules/templates)
    CREATE TABLE IF NOT EXISTS knowledge_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'project')),
      category TEXT NOT NULL DEFAULT 'rule' CHECK (category IN ('skill', 'rule', 'template')),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      first_public_version INTEGER DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_rules_scope ON knowledge_rules(scope, enabled);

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
      UNIQUE(project_id, username)
    );
    CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);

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

    -- 23. system_settings (global workbench runtime settings)
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 24. work_order_comments (discussion thread on work orders)
    CREATE TABLE IF NOT EXISTS proposal_rounds (
      id TEXT PRIMARY KEY, work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      number INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('active','signed','superseded')),
      revision INTEGER NOT NULL DEFAULT 1, topic_json TEXT NOT NULL, visibility_json TEXT NOT NULL,
      deadline TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
      UNIQUE(work_order_id,number)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_round_active ON proposal_rounds(work_order_id) WHERE state='active';
    CREATE TABLE IF NOT EXISTS proposal_closures (
      round_id TEXT PRIMARY KEY REFERENCES proposal_rounds(id) ON DELETE CASCADE,
      actor TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL, visibility_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS proposal_invites (
      id TEXT PRIMARY KEY, round_id TEXT NOT NULL REFERENCES proposal_rounds(id) ON DELETE CASCADE,
      agent TEXT NOT NULL, focus TEXT NOT NULL, visibility_json TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      bound_key TEXT, UNIQUE(round_id,agent,focus), UNIQUE(round_id,id)
    );
    CREATE TABLE IF NOT EXISTS proposal_connections (
      round_id TEXT NOT NULL, credential_hash TEXT NOT NULL, invite_id TEXT NOT NULL,
      PRIMARY KEY(round_id,credential_hash),
      FOREIGN KEY(round_id,invite_id) REFERENCES proposal_invites(round_id,id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS proposal_drafts (
      id TEXT NOT NULL UNIQUE, invite_id TEXT NOT NULL REFERENCES proposal_invites(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, payload_json TEXT NOT NULL, actor TEXT NOT NULL, source TEXT NOT NULL,
      sender_key TEXT NOT NULL, message_id TEXT NOT NULL, created_at TEXT NOT NULL,
      visibility_json TEXT NOT NULL, PRIMARY KEY(invite_id,revision), UNIQUE(sender_key,message_id)
    );
    CREATE TABLE IF NOT EXISTS proposal_questions (
      decision_id TEXT PRIMARY KEY REFERENCES work_order_decisions(id) ON DELETE CASCADE,
      round_id TEXT NOT NULL, invite_id TEXT NOT NULL, included_at_close INTEGER,
      FOREIGN KEY(round_id,invite_id) REFERENCES proposal_invites(round_id,id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS freeze_proposal_questions_on_close
    AFTER UPDATE OF state ON proposal_rounds WHEN OLD.state='active' AND NEW.state!='active'
    BEGIN
      UPDATE proposal_questions SET included_at_close=EXISTS (
        SELECT 1 FROM work_order_decisions d WHERE d.id=proposal_questions.decision_id
        AND d.answered_at!='' AND d.scope_question=0
      ) WHERE round_id=NEW.id;
    END;
    CREATE TABLE IF NOT EXISTS proposal_clarifications (
      id TEXT PRIMARY KEY, round_id TEXT NOT NULL REFERENCES proposal_rounds(id) ON DELETE CASCADE,
      question TEXT NOT NULL, answer TEXT NOT NULL, decision_id TEXT, actor TEXT NOT NULL, created_at TEXT NOT NULL,
      visibility_json TEXT NOT NULL, UNIQUE(round_id,decision_id)
    );
    CREATE TABLE IF NOT EXISTS work_order_decisions (
      id TEXT PRIMARY KEY, source_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      source_title TEXT NOT NULL, task_id TEXT NOT NULL, blocking INTEGER NOT NULL, question TEXT NOT NULL, options_json TEXT NOT NULL,
      recommendation TEXT NOT NULL, asked_by TEXT NOT NULL, asked_at TEXT NOT NULL, scope_question INTEGER NOT NULL DEFAULT 0,
      answer TEXT NOT NULL DEFAULT '', answered_by TEXT NOT NULL DEFAULT '', answered_at TEXT NOT NULL DEFAULT '',
      answer_source TEXT NOT NULL DEFAULT '', credential_tag TEXT NOT NULL DEFAULT '', external_message_id TEXT,
      visibility_json TEXT NOT NULL, UNIQUE(credential_tag,external_message_id)
    );
    CREATE TRIGGER IF NOT EXISTS bump_proposal_on_shared_answer
    AFTER UPDATE OF answered_at ON work_order_decisions
    WHEN OLD.answered_at='' AND NEW.answered_at!='' AND NEW.scope_question=0
    BEGIN
      UPDATE proposal_rounds SET revision=revision+1 WHERE state='active' AND id IN (
        SELECT round_id FROM proposal_questions WHERE decision_id=NEW.id
      );
    END;
    CREATE TABLE IF NOT EXISTS work_order_decision_transcripts (
      decision_id TEXT NOT NULL REFERENCES work_order_decisions(id) ON DELETE CASCADE,
      credential_tag TEXT NOT NULL, message_id TEXT NOT NULL, text TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL,
      proposal INTEGER NOT NULL, PRIMARY KEY(credential_tag,message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_decision_transcripts_question ON work_order_decision_transcripts(decision_id,at);
    CREATE INDEX IF NOT EXISTS idx_owner_decisions_order ON work_order_decisions(source_order_id,answered_at,task_id);
    CREATE TABLE IF NOT EXISTS work_order_decision_links (
      work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      decision_id TEXT NOT NULL REFERENCES work_order_decisions(id) ON DELETE CASCADE,
      linked_by TEXT NOT NULL, linked_at TEXT NOT NULL, PRIMARY KEY(work_order_id,decision_id)
    );
    CREATE TABLE IF NOT EXISTS work_order_delegations (
      work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL, agent TEXT NOT NULL, assigned_at TEXT, PRIMARY KEY(work_order_id, task_id)
    );
    CREATE TABLE IF NOT EXISTS work_order_step_attempts (
      id TEXT PRIMARY KEY, work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL, work_type TEXT NOT NULL, ordinal INTEGER NOT NULL, state TEXT NOT NULL,
      agent TEXT NOT NULL, identity_key TEXT NOT NULL, visibility TEXT NOT NULL, record TEXT NOT NULL,
      UNIQUE(work_order_id,task_id,ordinal)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_step_one_live ON work_order_step_attempts(work_order_id,task_id)
      WHERE state IN ('active','delivered');
    CREATE TABLE IF NOT EXISTS step_agent_preferences (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, work_type TEXT NOT NULL,
      agent TEXT NOT NULL, preference TEXT NOT NULL, PRIMARY KEY(project_id,work_type,agent)
    );
    CREATE TABLE IF NOT EXISTS work_order_criterion_reviews (
      receipt_id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      version_id TEXT NOT NULL, items TEXT NOT NULL, source_hash TEXT NOT NULL, revision TEXT NOT NULL,
      scope TEXT NOT NULL, structured INTEGER NOT NULL, reviewed_hash TEXT, decision_key TEXT);
    CREATE INDEX IF NOT EXISTS idx_work_order_criterion_reviews ON work_order_criterion_reviews(order_id);
    CREATE TABLE IF NOT EXISTS work_order_replay_receipts (
    id TEXT PRIMARY KEY, work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    submission_id TEXT, kind TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL,
    version_id TEXT, version_number INTEGER, restricted INTEGER, prd INTEGER,
    delivery TEXT NOT NULL DEFAULT '', decision_criteria TEXT, sample_id TEXT, UNIQUE(submission_id,kind));
    CREATE INDEX IF NOT EXISTS idx_replay_receipts_order ON work_order_replay_receipts(work_order_id,at);
    CREATE TABLE IF NOT EXISTS work_order_brief_versions (
      id TEXT PRIMARY KEY,
      work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      number INTEGER NOT NULL, basis TEXT NOT NULL, requirement_ids TEXT NOT NULL,
      variants BLOB NOT NULL, created_at TEXT NOT NULL, UNIQUE(work_order_id,number)
    );
    CREATE TABLE IF NOT EXISTS work_order_comments (
      id TEXT PRIMARY KEY,
      work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL DEFAULT 'pm',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_order_comments_wo ON work_order_comments(work_order_id, created_at ASC);

    -- 25. notifications (workbench activity inbox)
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      target_tab TEXT NOT NULL DEFAULT 'overview',
      target_id TEXT,
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT,
      target_member_ids_json TEXT NOT NULL DEFAULT '[]',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_project ON notifications(project_id, created_at DESC);

    -- 25b. notification_reads (per-account read tracking for workbench users & review members)
    CREATE TABLE IF NOT EXISTS notification_reads (
      notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      reader_key TEXT NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (notification_id, reader_key)
    );
    CREATE INDEX IF NOT EXISTS idx_notification_reads_reader ON notification_reads(reader_key);

    -- 25c. review_snapshots (immutable frozen review releases + rollback)
    CREATE TABLE IF NOT EXISTS review_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version_label TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'active', 'archived')),
      manifest_json TEXT NOT NULL,
      diff_summary_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL DEFAULT 'pm',
      created_at TEXT NOT NULL,
      activated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS page_file_commits (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS page_previous_packages (
      page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
      generation TEXT NOT NULL UNIQUE, entry_file TEXT NOT NULL, content_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS review_content_blobs (
      hash TEXT PRIMARY KEY, bytes BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS review_snapshot_files (
      snapshot_id TEXT NOT NULL REFERENCES review_snapshots(id) ON DELETE CASCADE,
      path TEXT NOT NULL, hash TEXT NOT NULL REFERENCES review_content_blobs(hash),
      PRIMARY KEY(snapshot_id, path)
    );
    CREATE INDEX IF NOT EXISTS idx_review_snapshot_file_hash ON review_snapshot_files(hash);
    CREATE INDEX IF NOT EXISTS idx_review_snapshots_project ON review_snapshots(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_review_snapshots_project_status ON review_snapshots(project_id, status, activated_at DESC, created_at DESC);

    -- 25d. review_verdicts (formal reviewer sign-off: approved / changes_requested)
    CREATE TABLE IF NOT EXISTS review_verdicts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      snapshot_id TEXT,
      target_type TEXT NOT NULL DEFAULT 'project',
      target_id TEXT,
      verdict TEXT NOT NULL CHECK (verdict IN ('approved', 'changes_requested')),
      note TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT 'reviewer',
      author_role TEXT NOT NULL DEFAULT 'customer',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_verdicts_project ON review_verdicts(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_review_verdicts_target ON review_verdicts(project_id, target_type, target_id);
    CREATE INDEX IF NOT EXISTS idx_review_verdicts_snapshot ON review_verdicts(project_id, snapshot_id);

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

    -- 25f. work_order_lessons (experience learning & adopt-to-global-rule closed loop)
    CREATE TABLE IF NOT EXISTS work_order_lessons (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      work_order_id TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'workflow',
      status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'adopted', 'dismissed')),
      adopted_rule_id TEXT REFERENCES knowledge_rules(id) ON DELETE SET NULL,
      created_by TEXT NOT NULL DEFAULT 'pm',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_order_lessons_status ON work_order_lessons(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_work_order_lessons_project ON work_order_lessons(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_work_order_lessons_wo ON work_order_lessons(work_order_id);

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

    -- 32. work_order_attachments (persisted reference images & documents for work orders)
    CREATE TABLE IF NOT EXISTS work_order_attachments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      work_order_id TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      storage_path TEXT NOT NULL,
      extracted_text TEXT NOT NULL DEFAULT '',
      is_image INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wo_attachments_proj ON work_order_attachments(project_id);
    CREATE INDEX IF NOT EXISTS idx_wo_attachments_wo ON work_order_attachments(work_order_id);

    -- 33. ui_libraries (v2.15: per-endpoint UI template library — components + scene pages)
    CREATE TABLE IF NOT EXISTS ui_libraries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      endpoint_id TEXT NOT NULL UNIQUE REFERENCES endpoints(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      base_css TEXT NOT NULL DEFAULT '',
      base_js TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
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

    -- 38. Project-level main flow blueprints & requirement bindings (v1.2.2 / v1.2.3)
    CREATE TABLE IF NOT EXISTS project_flows (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
      code TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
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
  `);

  runSchemaMigrations(db);
  ensureProposalReviewTables(db);
  ensureMaterialsTables(db);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_projects_deleted_updated ON projects(deleted_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pages_canonical ON pages(project_id, canonical_key);
    CREATE INDEX IF NOT EXISTS idx_pages_base_code ON pages(endpoint_id, base_code);
    CREATE INDEX IF NOT EXISTS idx_page_links_req ON page_links(project_id, requirement_id);
    CREATE INDEX IF NOT EXISTS idx_req_flows_pf ON requirement_flows(project_flow_id);
  `);
  // After migrations: table rebuilds drop triggers, so (re)create them last.
  ensurePersimV1Baseline(db);
  ensureRevisionTriggers(db);
  ensurePageSpecRevisionsAndFts(db);
  ensureWorkbenchStandardsTable(db);
  backfillSnapshotSummaries(db);
}
