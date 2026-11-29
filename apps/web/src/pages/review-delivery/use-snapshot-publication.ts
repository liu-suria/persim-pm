import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { requestJson } from '../../lib/api/client';

type Input = Parameters<typeof api.createReviewSnapshotAsync>[1];
type Job = Awaited<ReturnType<typeof api.getProjectAsyncJob>>;
type Receipt = { input: Input & { requestId: string } };

// Keep the confirmed parameters intact through a lost POST response. The server owns the result.
export function useSnapshotPublication(projectId: string, userId: string, onSuccess: () => void) {
  const key = 'persim:snapshot-request:' + JSON.stringify([projectId, userId]);
  const [receipt, setReceipt] = useState<Receipt | null>(() => {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(key) ?? localStorage.getItem(key) ?? 'null',
      ) as Receipt | null;
      return saved?.input?.requestId && typeof saved.input.versionLabel === 'string' ? saved : null;
    } catch {
      return null;
    }
  });
  const [job, setJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState('');
  const [rejected, setRejected] = useState(false);
  const [missing, setMissing] = useState(false);
  const shouldSubmit = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const receiptRef = useRef(receipt);
  function remember(next: Receipt | null) {
    if (next) {
      const saved = JSON.stringify(next);
      // An existing tab keeps its own confirmation if another tab starts a different publish.
      sessionStorage.setItem(key, saved);
      localStorage.setItem(key, saved);
    } else {
      sessionStorage.removeItem(key);
      const latest = localStorage.getItem(key);
      if (latest && JSON.parse(latest)?.input?.requestId === receiptRef.current?.input.requestId)
        localStorage.removeItem(key);
    }
    receiptRef.current = next;
    setReceipt(next);
  }
  function start(input: Input) {
    if (receiptRef.current) return;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const requestId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    shouldSubmit.current = true;
    remember({ input: { ...input, requestId } });
  }
  useEffect(() => {
    const saved = receiptRef.current;
    if (!saved) return;
    let active = true;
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
          setMissing(true);
          setProblem('服务端暂未找到此次发布。可用原确认参数重新提交。');
          return;
        }
        const definitive = error instanceof ApiError && [400, 403, 409].includes(error.status);
        setRejected(definitive);
        setProblem(
          (definitive ? '' : '暂时查不到此次发布的结果。') +
            (error instanceof Error ? error.message : '请重新查询'),
        );
      }
    }
    void observe();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, projectId, receipt?.input.requestId, attempt]);

  function next() {
    remember(null);
    setJob(null);
    setProblem('');
    setMissing(false);
    setRejected(false);
  }
  const terminal = rejected || Boolean(job && ['succeeded', 'failed', 'cancelled'].includes(job.status));
  return {
    receipt,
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
