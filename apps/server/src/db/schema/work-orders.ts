/** Fresh-database tables: Work orders and everything hanging off them: proposals, decisions, delegations, attempts, briefs, comments, lessons. Upgrades of existing databases live in migrations.ts. */
export const WORK_ORDERS_DDL = `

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
      task_stage TEXT,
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
    CREATE INDEX IF NOT EXISTS idx_pm_skill_runs_req ON pm_skill_runs(requirement_id);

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
`;
