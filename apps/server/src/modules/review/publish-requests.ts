import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { createAsyncJob, getActiveJobWithHash, getAsyncJob, type AsyncJobItem } from '../jobs/service.js';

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
