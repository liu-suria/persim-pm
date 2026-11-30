import { useCallback, useRef, useState, type SetStateAction } from 'react';
import { normalizeReviewAnnotation } from '../annotation-utils';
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
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/annotations`, { credentials: 'include' });
      if (request !== reads.current) return;
      if (!res.ok) {
        if ([401, 403, 404].includes(res.status)) {
          authority.current = { generation: authority.current.generation + 1, denied: true };
          storeAnnotations([]);
        }
        throw new Error(`加载评论失败（HTTP ${res.status}）`);
      }
      const data: { annotations?: Record<string, unknown>[]; items?: Record<string, unknown>[] } = await res.json();
      if (request !== reads.current) return;
      authority.current.denied = false;
      if (writeAtStart === writes.current) storeAnnotations((data.annotations ?? data.items ?? []).map(normalizeReviewAnnotation));
    } catch (err) {
      if (request === reads.current) setError(err instanceof Error ? err.message : '加载评论失败');
    } finally {
      if (request === reads.current) setLoading(false);
    }
  }, [projectId, enabled]);

  return { annotations, setAnnotations, annotationsLoading, annotationsError, fetchAnnotations, clearAnnotations };
}
