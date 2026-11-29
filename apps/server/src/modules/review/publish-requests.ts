import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { createAsyncJob, getActiveJobWithHash, getAsyncJob, type AsyncJobItem } from '../jobs/service.js';

// Receipts survive job-history pruning. Snapshot creation and job success already share a transaction.
export function initializePublishRequests(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS snapshot_publish_requests (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL, actor_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
    job_id TEXT NOT NULL UNIQUE, archived_job TEXT, PRIMARY KEY(project_id,request_id)
  );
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
  END;`);
}

function conflict(message: string, code: string) {
  return Object.assign(new Error(message), { statusCode: 409, code });
}

export function publicationReceipt(db: DatabaseSync, projectId: string, actorId: string, requestId: string) {
  const receipt = db
    .prepare('SELECT * FROM snapshot_publish_requests WHERE project_id=? AND request_id=? AND actor_id=?')
    .get(projectId, requestId, actorId);
  if (!receipt) return null;
  const job =
    getAsyncJob(db, projectId, String(receipt.job_id)) ??
    (receipt.archived_job ? (JSON.parse(String(receipt.archived_job)) as AsyncJobItem) : null);
  if (!job) throw conflict('原发布任务的结果不可用，请先核对快照历史', 'publish_result_unavailable');
  return { job, payloadHash: String(receipt.payload_hash) };
}

export function claimPublication(
  db: DatabaseSync,
  projectId: string,
  actorId: string,
  requestId: string | undefined,
  payloadHash: string,
  createdBy: string,
  payload: { versionLabel: string; activate: boolean },
) {
  return runTransaction(db, () => {
    if (requestId) {
      const receipt = publicationReceipt(db, projectId, actorId, requestId);
      if (receipt) {
        if (receipt.payloadHash !== payloadHash)
          throw conflict('该发布请求标识已用于另一项确认', 'publish_request_conflict');
        return { job: receipt.job, reused: true };
      }
      if (
        db
          .prepare('SELECT 1 FROM snapshot_publish_requests WHERE project_id=? AND request_id=?')
          .get(projectId, requestId)
      )
        throw conflict('该发布请求标识已被使用，请重新发起发布', 'publish_request_conflict');
    }
    const active = getActiveJobWithHash(db, projectId, 'snapshot_publish');
    if (active) {
      if (!requestId && active.payloadHash === payloadHash) return { job: active.job, reused: true };
      throw Object.assign(conflict('当前项目已有进行中的发布任务，请等待其完成', 'publish_in_progress'), {
        activeJobId: active.job.id,
      });
    }
    const job = createAsyncJob(db, {
      projectId,
      kind: 'snapshot_publish',
      stageLabel: '准备发布快照',
      payloadHash,
      payload,
      createdBy,
    });
    if (requestId)
      db.prepare(
        'INSERT INTO snapshot_publish_requests(project_id,request_id,actor_id,payload_hash,job_id) VALUES(?,?,?,?,?)',
      ).run(projectId, requestId, actorId, payloadHash, job.id);
    return { job, reused: false };
  });
}
