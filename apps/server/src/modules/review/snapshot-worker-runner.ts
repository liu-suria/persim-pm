import type { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import {
  executeSnapshotWorkerOp,
  serializeWorkerError,
  type SnapshotWorkerErrorPayload,
  type SnapshotWorkerInput,
} from './snapshot-worker-task.js';

export class SnapshotWorkerError extends Error {
  readonly statusCode: number;
  readonly code?: string;
  readonly unconfirmed?: SnapshotWorkerErrorPayload['unconfirmed'];
  readonly pageCodes?: string[];
  readonly findings?: SnapshotWorkerErrorPayload['findings'];

  constructor(payload: SnapshotWorkerErrorPayload) {
    super(payload.message);
    this.statusCode = payload.statusCode;
    this.code = payload.code;
    this.unconfirmed = payload.unconfirmed;
    this.pageCodes = payload.pageCodes;
    this.findings = payload.findings;
  }
}

const MAX_CONCURRENT_WORKERS = 2;
const MAX_QUEUED_WORKERS = 16;
let activeWorkers = 0;
let draining = false;
const waitQueue: Array<{ grant: () => void; reject: (err: Error) => void }> = [];
const runningWorkers = new Set<Worker>();

export async function drainSnapshotWorkers(): Promise<void> {
  draining = true;
  try {
    while (waitQueue.length > 0) {
      const queued = waitQueue.shift();
      queued?.reject(
        new SnapshotWorkerError({
          statusCode: 503,
          code: 'worker_shutting_down',
          message: '服务正在重启，快照任务已取消',
        })
      );
    }
    while (runningWorkers.size > 0) {
      const workers = [...runningWorkers];
      await Promise.allSettled(workers.map(worker => worker.terminate()));
    }
  } finally {
    draining = false;
  }
}

function acquireWorkerSlot(): Promise<void> {
  if (draining) {
    return Promise.reject(
      new SnapshotWorkerError({
        statusCode: 503,
        code: 'worker_shutting_down',
        message: '服务正在重启，请稍后重试',
      })
    );
  }
  if (activeWorkers < MAX_CONCURRENT_WORKERS) {
    activeWorkers += 1;
    return Promise.resolve();
  }
  if (waitQueue.length >= MAX_QUEUED_WORKERS) {
    return Promise.reject(
      new SnapshotWorkerError({
        statusCode: 503,
        code: 'worker_busy',
        message: '快照打包队列繁忙，请稍后重试',
      })
    );
  }
  return new Promise<void>((resolve, reject) => {
    waitQueue.push({
      grant: () => {
        activeWorkers += 1;
        resolve();
      },
      reject,
    });
  });
}

function releaseWorkerSlot(): void {
  activeWorkers = Math.max(0, activeWorkers - 1);
  if (draining) return;
  const next = waitQueue.shift();
  if (next) next.grant();
}

function resolveDatabaseFilePath(db: DatabaseSync): string {
  try {
    const rows = db.prepare('PRAGMA database_list').all() as Array<{ name?: string; file?: string }>;
    const main = rows.find(r => r.name === 'main');
    const file = String(main?.file ?? '').trim();
    return file || ':memory:';
  } catch {
    return ':memory:';
  }
}

type WorkerInputWithoutPath = SnapshotWorkerInput extends infer T
  ? T extends SnapshotWorkerInput
    ? Omit<T, 'dbPath'>
    : never
  : never;

export async function runSnapshotWorker<T>(
  db: DatabaseSync,
  inputWithoutPath: WorkerInputWithoutPath,
  onProgress?: (pct: number, stage: string) => void
): Promise<T> {
  const dbPath = resolveDatabaseFilePath(db);
  const input = { ...inputWithoutPath, dbPath } as SnapshotWorkerInput;

  if (dbPath === ':memory:') {
    return new Promise<T>((resolve, reject) => {
      setImmediate(() => {
        try {
          resolve(executeSnapshotWorkerOp(db, input, onProgress) as T);
        } catch (err) {
          reject(new SnapshotWorkerError(serializeWorkerError(err)));
        }
      });
    });
  }

  await acquireWorkerSlot();
  try {
    return await new Promise<T>((resolve, reject) => {
      const isTsRuntime = import.meta.url.endsWith('.ts');
      const workerUrl = new URL(isTsRuntime ? './snapshot-worker-task.ts' : './snapshot-worker-task.js', import.meta.url);
      const worker = new Worker(workerUrl, {
        workerData: input,
        execArgv: isTsRuntime ? ['--import', 'tsx'] : undefined,
      });
      runningWorkers.add(worker);

      let settled = false;
      const finishResolve = (val: T) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      worker.on(
        'message',
        (msg: { type?: string; pct?: number; stage?: string; data?: T; error?: SnapshotWorkerErrorPayload }) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'progress' && typeof msg.pct === 'number') {
            onProgress?.(msg.pct, msg.stage ?? '');
          } else if (msg.type === 'result') {
            finishResolve(msg.data as T);
          } else if (msg.type === 'error' && msg.error) {
            finishReject(new SnapshotWorkerError(msg.error));
          }
        }
      );

      worker.on('error', err => {
        finishReject(err instanceof Error ? err : new Error(String(err)));
      });

      worker.on('exit', code => {
        runningWorkers.delete(worker);
        if (!settled) {
          finishReject(new Error(`快照后台线程异常退出（code ${code}）`));
        }
      });
    });
  } finally {
    releaseWorkerSlot();
  }
}
