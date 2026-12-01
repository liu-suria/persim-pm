import { useCallback, useRef, useState, type SetStateAction } from 'react';
import { ApiError } from '../../lib/api-types';
import { listReviewAnnotations } from '../review-api';
import type { ReviewAnnotation } from '../types';

/** One authorized list for the review drawer, prototype pins and standalone document. */
export function useReviewAnnotations(projectId: string, enabled: boolean) {
  const [annotations, storeAnnotations] = useState<ReviewAnnotation[]>([]);
  const [annotationsLoading, setLoading] = useState(false);
  const [annotationsError, setError] = useState('');
  const reads = useRef(0);
  const writes = useRef(0);
  const authority = useRef({ generation: 0, denied: false });
  const generation = authority.current.generation;

  const clearAnnotations = useCallback(() => {
    reads.current++;
    authority.current = { generation: authority.current.generation + 1, denied: true };
    storeAnnotations([]);
    setLoading(false);
  }, []);

  const setAnnotations = useCallback((update: SetStateAction<ReviewAnnotation[]>) => {
    if (generation !== authority.current.generation || authority.current.denied) return;
    writes.current++;
    storeAnnotations(update);
  }, [generation]);

  const fetchAnnotations = useCallback(async () => {
    if (!enabled) return;
    const request = ++reads.current;
    const writeAtStart = writes.current;
    setLoading(true);
    setError('');
    try {
      const loaded = await listReviewAnnotations(projectId);
      if (request !== reads.current) return;
      authority.current.denied = false;
      if (writeAtStart === writes.current) storeAnnotations(loaded);
    } catch (err) {
      if (request !== reads.current) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
        authority.current = { generation: authority.current.generation + 1, denied: true };
        storeAnnotations([]);
      }
      setError(err instanceof Error ? `加载评论失败：${err.message}` : '加载评论失败');
    } finally {
      if (request === reads.current) setLoading(false);
    }
  }, [projectId, enabled]);

  return { annotations, setAnnotations, annotationsLoading, annotationsError, fetchAnnotations, clearAnnotations };
}
