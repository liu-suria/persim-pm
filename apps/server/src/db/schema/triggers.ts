import type { DatabaseSync } from 'node:sqlite';

/**
 * Persistent triggers that keep domain tables consistent. They run after migrations (table rebuilds
 * drop triggers) so a database opened with initSchema alone behaves like the running server.
 */
export function ensureDomainTriggers(db: DatabaseSync): void {
  db.exec(`
    -- Releasing the last milestone reference to a frozen asset deletes its bytes.
    CREATE TRIGGER IF NOT EXISTS cleanup_milestone_asset AFTER DELETE ON milestone_asset_files BEGIN
      DELETE FROM milestone_asset_blobs WHERE hash=OLD.hash AND NOT EXISTS
        (SELECT 1 FROM milestone_asset_files WHERE hash=OLD.hash);
    END;

    -- A restored project remembers when it was last in the trash, across audit-log retention sweeps.
    CREATE TRIGGER IF NOT EXISTS remember_project_restore AFTER UPDATE OF deleted_at ON projects
      WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL BEGIN
        INSERT INTO project_trash_history VALUES (NEW.id,OLD.deleted_at)
          ON CONFLICT(project_id) DO UPDATE SET last_deleted_at=excluded.last_deleted_at;
      END;

    -- A new password or disabling a member bumps session_version, which ends review cookies. Developer
    -- and OAuth tokens are revoked by the member routes, not here: SQL maintenance must revoke them itself.
    CREATE TRIGGER IF NOT EXISTS rotate_member_session AFTER UPDATE OF password_hash,enabled ON project_members
    WHEN NEW.password_hash != OLD.password_hash OR (OLD.enabled = 1 AND NEW.enabled = 0)
    BEGIN
      UPDATE project_members SET session_version=session_version+1 WHERE id=NEW.id;
    END;

    -- Publish receipts survive job-history pruning.
    CREATE TRIGGER IF NOT EXISTS retain_snapshot_publish_job BEFORE DELETE ON async_jobs
    WHEN OLD.kind='snapshot_publish' BEGIN
      UPDATE snapshot_publish_requests SET archived_job=json_object(
        'id',OLD.id,'projectId',OLD.project_id,'kind',OLD.kind,'targetId',OLD.target_id,
        'status',CASE WHEN OLD.status IN ('queued','running') THEN 'failed' ELSE OLD.status END,
        'progressPct',OLD.progress_pct,'stageLabel',OLD.stage_label,'result',json(OLD.result_json),
        'errorCode',CASE WHEN OLD.status IN ('queued','running') THEN 'job_removed' ELSE OLD.error_code END,
        'errorText',CASE WHEN OLD.status IN ('queued','running') THEN '任务记录已清理，发布已中止' ELSE OLD.error_text END,
        'errorDetails',json(OLD.error_details_json),'createdBy',OLD.created_by,'createdAt',OLD.created_at,
        'startedAt',OLD.started_at,'finishedAt',OLD.finished_at,'updatedAt',OLD.updated_at
      ) WHERE job_id=OLD.id;
    END;
  `);
  db.exec(`INSERT OR IGNORE INTO runtime_revisions(key, rev) VALUES ('workbench_standards', 0)`);
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_rev_workbench_standards_${event} AFTER ${event} ON workbench_standards
      BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'workbench_standards'; END`);
  }
}
