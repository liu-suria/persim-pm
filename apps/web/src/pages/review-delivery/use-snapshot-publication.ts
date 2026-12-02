import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { requestJson } from '../../lib/api/client';

import {
  findPublication,
  type PublicationReceipt as Receipt,
  type PublishInput as Input,
} from './publication-receipts';
import { errorText } from '../../lib/error-text';
type Job = Awaited<ReturnType<typeof api.getProjectAsyncJob>>;

// Keep the confirmed parameters intact through a lost POST response. The server owns the result.
export function useSnapshotPublication(projectId: string, userId: string, onSuccess: () => void) {
  const key = JSON.stringify([projectId, userId]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [checking, setChecking] = useState(true);
  const [storageError, setStorageError] = useState('');
  const alive = useRef(false);
  const [job, setJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState('');
  const [rejected, setRejected] = useState(false);
  const [missing, setMissing] = useState(false);
  const shouldSubmit = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const receiptRef = useRef(receipt);
  function show(next: Receipt | null) {
    receiptRef.current = next;
    setReceipt(next);
    setJob(null);
    setProblem('');
    setRejected(false);
    setMissing(false);
  }
  const recover = useCallback(async () => {
    try {
      const { receipt: pending } = await findPublication(key);
      if (!alive.current) return true;
      setStorageError('');
      if (pending) {
        if (pending.input.requestId !== receiptRef.current?.input.requestId) show(pending);
        return true;
      }
      return false;
    } catch {
      if (alive.current)
        setStorageError(
          '无法读取发布回执，请允许此站点使用浏览器存储或释放空间，然后重新读取。本页未提交新的发布请求。',
        );
      return true;
    } finally {
      if (alive.current) setChecking(false);
    }
  }, [key]);
  useEffect(() => {
    alive.current = true;
    void recover();
    return () => {
      alive.current = false;
    };
  }, [recover]);
  async function start(input: Input) {
    if (receiptRef.current) return;
    try {
      const claim = await findPublication(key, { input });
      if (!alive.current) return;
      setStorageError('');
      shouldSubmit.current = claim.created;
      show(claim.receipt);
    } catch {
      if (alive.current)
        setStorageError(
          '无法保存发布回执，本次未提交。请允许此站点使用浏览器存储或释放空间，再重新读取并确认发布。',
        );
    }
  }
  useEffect(() => {
    const saved = receiptRef.current;
    if (!saved) return;
    let active = true;
    let missingChecks = 0;
    let timer: ReturnType<typeof setTimeout>;
    setProblem('');
    setMissing(false);
    setRejected(false);
    async function observe() {
      if (!saved || !active) return;
      try {
        let current: Job;
        if (shouldSubmit.current) {
          shouldSubmit.current = false;
          current = (await api.createReviewSnapshotAsync(projectId, saved.input)).job;
        } else {
          current = (
            await requestJson<{ job: Job }>(
              '/api/projects/' +
                encodeURIComponent(projectId) +
                '/snapshots/publish-requests/' +
                encodeURIComponent(saved.input.requestId),
            )
          ).job;
        }
        if (!active) return;
        setJob(current);
        if (current.status === 'queued' || current.status === 'running') timer = setTimeout(observe, 500);
        else if (current.status === 'succeeded') onSuccessRef.current();
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) {
          // Another tab may have committed the local receipt just before its POST reaches the server.
          if (++missingChecks < 3) {
            timer = setTimeout(observe, 400);
            return;
          }
          setMissing(true);
          setProblem('服务端暂未找到此次发布。可用原确认参数重新提交。');
          return;
        }
        const definitive = error instanceof ApiError && [400, 403, 409].includes(error.status);
        setRejected(definitive);
        setProblem(
          (definitive ? '' : '暂时查不到此次发布的结果。') +
            (errorText(error, '请重新查询')),
        );
      }
    }
    void observe();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, projectId, receipt?.input.requestId, attempt]);

  async function next() {
    const id = receiptRef.current?.input.requestId;
    if (!id) return;
    try {
      const { receipt: remaining } = await findPublication(key, { retire: id });
      if (!alive.current) return;
      setStorageError('');
      show(remaining);
    } catch {
      if (alive.current)
        setStorageError(
          '已收到的发布结果仍然保留。无法更新本地回执，请检查浏览器存储后重试「发起下一次发布」。',
        );
    }
  }
  const terminal = rejected || Boolean(job && ['succeeded', 'failed', 'cancelled'].includes(job.status));
  return {
    receipt,
    recover,
    checking,
    storageError,
    job,
    problem,
    missing,
    terminal,
    start,
    next,
    recheck: () => {
      shouldSubmit.current = missing;
      setAttempt((n) => n + 1);
    },
  };
}
