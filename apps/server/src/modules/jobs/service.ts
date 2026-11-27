import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';

export type AsyncJobKind =
  | 'snapshot_publish'
  | 'snapshot_preflight'
  | 'snapshot_changelog'
  | 'snapshot_activate'
  | 'manual_generate';

export type AsyncJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface AsyncJobItem {
  id: string;
  projectId: string;
  kind: AsyncJobKind;
  targetId: string | null;
  status: AsyncJobStatus;
  progressPct: number;
  stageLabel: string;
  result: unknown;
  errorCode: string | null;
  errorText: string | null;
  errorDetails: unknown;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

interface AsyncJobRow {
  id: string;
  project_id: string;
  kind: AsyncJobKind;
  target_id: string | null;
  status: AsyncJobStatus;
  progress_pct: number;
  stage_label: string;
  payload_json: string;
  result_json: string | null;
  error_code: string | null;
  error_text: string | null;
  error_details_json: string | null;
  created_by: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

function safeJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function mapAsyncJobRow(row: AsyncJobRow): AsyncJobItem {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    targetId: row.target_id,
    status: row.status,
    progressPct: Number(row.progress_pct ?? 0),
    stageLabel: row.stage_label || '',
    result: safeJson(row.result_json),
    errorCode: row.error_code,
    errorText: row.error_text,
    errorDetails: safeJson(row.error_details_json),
    createdBy: row.created_by,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    updatedAt: row.updated_at,
  };
}

/** Mark any queued/running jobs in `async_jobs` as failed with an explicit reason (safe inside or outside a transaction). */
export function interruptActiveJobsInTx(
  db: DatabaseSync,
  errorCode = 'server_restarted',
  errorText = '服务重启导致后台任务中断，请重新发起'
): number {
  const now = nowIso();
  const res = db
    .prepare(
      `UPDATE async_jobs
       SET status = 'failed',
           error_code = ?,
           error_text = ?,
           finished_at = ?,
           updated_at = ?
       WHERE status IN ('queued', 'running')`
    )
    .run(errorCode, errorText, now, now);
  return Number(res.changes ?? 0);
}

/** Mark any queued/running jobs left over from a prior process crash or restart as failed. */
export function resetStaleJobsOnStartup(db: DatabaseSync): number {
  return interruptActiveJobsInTx(db, 'server_restarted', '服务重启导致后台任务中断，请重新发起');
}

export function findActiveProjectJob(
  db: DatabaseSync,
  projectId: string,
  kind: AsyncJobKind
): AsyncJobItem | null {
  const row = db
    .prepare(
      `SELECT * FROM async_jobs
       WHERE project_id = ? AND kind = ? AND status IN ('queued', 'running')
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(projectId, kind) as AsyncJobRow | undefined;
  return row ? mapAsyncJobRow(row) : null;
}

export function createAsyncJob(
  db: DatabaseSync,
  opts: {
    projectId: string;
    kind: AsyncJobKind;
    targetId?: string | null;
    payloadHash?: string;
    payload?: unknown;
    stageLabel?: string;
    createdBy?: string;
  }
): AsyncJobItem {
  const id = createId('job');
  const now = nowIso();
  db.prepare(
    `INSERT INTO async_jobs
      (id, project_id, kind, target_id, status, progress_pct, stage_label, payload_hash, payload_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'queued', 5, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    opts.projectId,
    opts.kind,
    opts.targetId ?? null,
    opts.stageLabel ?? '排队准备中',
    opts.payloadHash ?? '',
    JSON.stringify(opts.payload ?? {}),
    opts.createdBy ?? '',
    now,
    now
  );
  return getAsyncJob(db, opts.projectId, id)!;
}

export function getActiveJobWithHash(
  db: DatabaseSync,
  projectId: string,
  kind: AsyncJobKind
): { job: AsyncJobItem; payloadHash: string } | null {
  const row = db
    .prepare(
      `SELECT * FROM async_jobs
       WHERE project_id = ? AND kind = ? AND status IN ('queued', 'running')
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(projectId, kind) as (AsyncJobRow & { payload_hash?: string }) | undefined;
  return row ? { job: mapAsyncJobRow(row), payloadHash: String(row.payload_hash ?? '') } : null;
}

export function markJobRunning(db: DatabaseSync, jobId: string, progressPct: number, stageLabel: string): void {
  const now = nowIso();
  db.prepare(
    `UPDATE async_jobs
     SET status = 'running',
         progress_pct = ?,
         stage_label = ?,
         started_at = COALESCE(started_at, ?),
         updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running')`
  ).run(progressPct, stageLabel, now, now, jobId);
}

/**
 * Conditionally mark a job succeeded ONLY while still queued/running.
 * Returns false if another instance/restart already finalized the job, so callers roll back.
 */
export function markJobSucceeded(db: DatabaseSync, jobId: string, result: unknown, stageLabel = '已完成'): boolean {
  const now = nowIso();
  const res = db
    .prepare(
      `UPDATE async_jobs
       SET status = 'succeeded',
           progress_pct = 100,
           stage_label = ?,
           result_json = ?,
           error_code = NULL,
           error_text = NULL,
           error_details_json = NULL,
           finished_at = ?,
           updated_at = ?
       WHERE id = ? AND status IN ('queued', 'running')`
    )
    .run(stageLabel, JSON.stringify(result ?? null), now, now, jobId);
  return Number(res.changes ?? 0) === 1;
}

export function markJobFailed(
  db: DatabaseSync,
  jobId: string,
  err: { code?: string | null; message: string; details?: unknown }
): void {
  const now = nowIso();
  db.prepare(
    `UPDATE async_jobs
     SET status = 'failed',
         stage_label = '执行失败',
         error_code = ?,
         error_text = ?,
         error_details_json = ?,
         finished_at = ?,
         updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running')`
  ).run(
    err.code ?? 'job_failed',
    err.message,
    err.details !== undefined ? JSON.stringify(err.details) : null,
    now,
    now,
    jobId
  );
}

export function getAsyncJob(db: DatabaseSync, projectId: string, jobId: string): AsyncJobItem | null {
  const row = db
    .prepare('SELECT * FROM async_jobs WHERE id = ? AND project_id = ?')
    .get(jobId, projectId) as AsyncJobRow | undefined;
  return row ? mapAsyncJobRow(row) : null;
}

export function listProjectAsyncJobs(
  db: DatabaseSync,
  projectId: string,
  kind?: AsyncJobKind,
  limit = 20
): AsyncJobItem[] {
  const rows = (
    kind
      ? db
          .prepare(
            `SELECT * FROM async_jobs
             WHERE project_id = ? AND kind = ?
             ORDER BY created_at DESC LIMIT ?`
          )
          .all(projectId, kind, limit)
      : db
          .prepare(
            `SELECT * FROM async_jobs
             WHERE project_id = ?
             ORDER BY created_at DESC LIMIT ?`
          )
          .all(projectId, limit)
  ) as unknown as AsyncJobRow[];
  return rows.map(mapAsyncJobRow);
}

export function registerAsyncJobRoutes(app: FastifyInstance): void {
  resetStaleJobsOnStartup(app.db);

  app.get<{ Params: { id: string }; Querystring: { kind?: string; limit?: string } }>(
    '/api/projects/:id/jobs',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(request.params.id, request.params.id) as { id: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const kind = request.query.kind as AsyncJobKind | undefined;
      let limit = 20;
      if (request.query.limit !== undefined && request.query.limit !== '') {
        if (!/^\d+$/.test(String(request.query.limit).trim())) {
          return reply.code(400).send({ error: 'limit 必须为 1–50 的整数' });
        }
        const parsed = Number(request.query.limit);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
          return reply.code(400).send({ error: 'limit 必须为 1–50 的整数' });
        }
        limit = parsed;
      }
      return { jobs: listProjectAsyncJobs(app.db, project.id, kind, limit) };
    }
  );

  app.get<{ Params: { id: string; jobId: string } }>(
    '/api/projects/:id/jobs/:jobId',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(request.params.id, request.params.id) as { id: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const job = getAsyncJob(app.db, project.id, request.params.jobId);
      if (!job) return reply.code(404).send({ error: 'Job not found' });
      return { job };
    }
  );
}
