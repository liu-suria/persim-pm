/** Fresh-database tables: Review site: annotations, guest links, notifications, snapshots and their content. Upgrades of existing databases live in migrations.ts. */
export const REVIEW_DDL = `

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
      review_source TEXT NOT NULL DEFAULT '',
      snapshot_id TEXT,
      view_key TEXT NOT NULL DEFAULT '',
      anchor_v2 TEXT NOT NULL DEFAULT '',
      remap_status TEXT NOT NULL DEFAULT '' CHECK (remap_status IN ('','mapped','page_level','unmapped')),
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
    CREATE TABLE IF NOT EXISTS snapshot_publish_requests (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      job_id TEXT NOT NULL UNIQUE,
      archived_job TEXT,
      PRIMARY KEY(project_id, request_id)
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
`;
