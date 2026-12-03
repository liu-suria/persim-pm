import { useCallback, useRef, useState, type SetStateAction } from 'react';
import { ApiError } from '../../lib/api-types';
import { listReviewAnnotations, postReviewReply, updateReviewAnnotation } from '../review-api';
import type { ReviewAnnotation } from '../types';

type SetAnnotations = (update: SetStateAction<ReviewAnnotation[]>) => void;

/**
 * Resolves an open annotation or reopens a resolved one, and stores what the server returns (it also
 * records who resolved it and when); the new status is kept locally if the server sends no row.
 */
export async function toggleReviewAnnotationStatus(projectId: string, ann: ReviewAnnotation, setAnnotations: SetAnnotations) {
  const status = ann.status === 'resolved' ? 'open' : 'resolved';
  const updated = await updateReviewAnnotation(projectId, ann.id, { status });
  setAnnotations(prev => prev.map(item => (item.id === ann.id ? updated ?? { ...item, status } : item)));
  return status;
}

/** Posts a reply and stores the annotation the server returns with it. */
export async function replyToReviewAnnotation(
  projectId: string, ann: ReviewAnnotation, text: string, authorName: string, authorRole: string, setAnnotations: SetAnnotations,
) {
  const updated = await postReviewReply(projectId, ann.id, text, authorName, authorRole);
  setAnnotations(prev => prev.map(item => (item.id === ann.id ? updated : item)));
}

/** One authorized list for the review drawer, prototype pins and standalone document. */
export function useReviewAnnotations(projectId: string, enabled: boolean) {
  const [annotations, storeAnnotations] = useState<ReviewAnnotation[]>([]);
  const [annotationsLoading, setLoading] = useState(false);
  const [annotationsError, setError] = useState('');
  const reads = useRef(0);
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
    storeAnnotations(update);
  }, [generation]);

  const fetchAnnotations = useCallback(async () => {
    if (!enabled) return;
    const request = ++reads.current;
    setLoading(true);
    setError('');
    try {
      const loaded = await listReviewAnnotations(projectId);
      if (request !== reads.current) return;
      authority.current.denied = false;
      // The server's list is the authority: a receipt that landed during the read may belong to a
      // scope that has since narrowed, and a comment it added is in the list if it is still visible.
      storeAnnotations(loaded);
    } catch (err) {
      if (request !== reads.current) return;
      // A list that could not be re-read is not shown as if it were current, and a write sent before
      // the failure cannot add its comment back: the scope it was read under may be gone.
      const denied = err instanceof ApiError && [401, 403, 404].includes(err.status);
      authority.current = { generation: authority.current.generation + 1, denied: denied || authority.current.denied };
      storeAnnotations([]);
      setError(err instanceof Error ? `加载评论失败：${err.message}` : '加载评论失败');
    } finally {
      if (request === reads.current) setLoading(false);
    }
  }, [projectId, enabled]);

  return { annotations, setAnnotations, annotationsLoading, annotationsError, fetchAnnotations, clearAnnotations };
}
