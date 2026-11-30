import { doesPageStatusMatchForCascade } from '@persim/shared';
import { useRef, type Dispatch, type SetStateAction } from 'react';
import type { PendingStatusSync } from '../SyncPagesStatusModal';
import {
  getReviewStatusDef,
  normalizeReviewStatus,
  type ReviewStatusKey,
  type VersionStatusKey,
} from '../statusConfig';
import type { ReviewDataResponse, StatusContextMenuState } from '../types';

/** Right-click status changes (version / requirement / page), using the confirmed status and the page-sync prompt. */
export function useReviewStatusChange({
  projectId,
  reviewData,
  setReviewData,
  authorName,
  showToast,
  statusMenu,
  setStatusMenu,
  pendingStatusSync,
  setPendingStatusSync,
  statusSyncSubmitting,
  setStatusSyncSubmitting,
}: {
  projectId: string;
  reviewData: ReviewDataResponse | null;
  setReviewData: Dispatch<SetStateAction<ReviewDataResponse | null>>;
  authorName: string;
  showToast: (text: string, tone?: 'ok' | 'err') => void;
  statusMenu: StatusContextMenuState | null;
  setStatusMenu: Dispatch<SetStateAction<StatusContextMenuState | null>>;
  pendingStatusSync: PendingStatusSync | null;
  setPendingStatusSync: Dispatch<SetStateAction<PendingStatusSync | null>>;
  statusSyncSubmitting: boolean;
  setStatusSyncSubmitting: Dispatch<SetStateAction<boolean>>;
}) {
  const pendingChanges = useRef(new Set<string>());
  const pendingNoteRef = useRef<string | undefined>(undefined);

  const commitStatusChange = async (
    target: StatusContextMenuState,
    nextStatus: ReviewStatusKey | VersionStatusKey,
    syncMatchingPages: boolean,
    note?: string
  ) => {
    const key = target.kind + ':' + target.id;
    if (pendingChanges.current.has(key)) return false;
    pendingChanges.current.add(key);
    const nowIsoStr = new Date().toISOString();
    const trimmedNote = typeof note === 'string' ? note.trim() : '';
    const logItem = {
      id: `local_${Date.now()}`,
      kind: target.kind,
      entityId: target.id,
      entityCode: target.code,
      entityTitle: target.title,
      beforeStatus: target.currentStatus,
      afterStatus: nextStatus,
      actor: authorName,
      origin: 'review',
      createdAt: nowIsoStr,
    };

    try {
      const payload: Record<string, unknown> = {
        kind: target.kind,
        id: target.id,
        status: nextStatus,
      };
      if (target.kind === 'requirement') {
        payload.syncMatchingPages = syncMatchingPages;
      }
      if (trimmedNote) {
        payload.note = trimmedNote;
      }

      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/review-status`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `状态更新失败（HTTP ${res.status}）`);
      }

      const data = (await res.json().catch(() => ({}))) as {
        reviewStatus?: string;
        syncedPageIds?: string[];
        syncedPageCount?: number;
      };
      nextStatus = (data.reviewStatus || nextStatus) as typeof nextStatus;
      logItem.afterStatus = nextStatus;
      if (!(target.kind === 'requirement' && syncMatchingPages)) {
        setReviewData(prev => {
          if (!prev) return prev;
          const nextHistory = [logItem, ...(prev.statusHistory ?? [])];
          if (target.kind === 'version') {
            return {
              ...prev,
              statusHistory: nextHistory,
              versions: (prev.versions ?? []).map(v =>
                v.id === target.id ? { ...v, status: nextStatus } : v
              ),
            };
          }
          if (target.kind === 'requirement') {
            return {
              ...prev,
              statusHistory: nextHistory,
              requirements: prev.requirements.map(r =>
                r.id === target.id ? { ...r, status: nextStatus, reviewStatus: nextStatus } : r
              ),
            };
          }
          if (target.kind === 'flow') {
            return {
              ...prev,
              statusHistory: nextHistory,
              requirementFlows: (prev.requirementFlows ?? []).map(fl =>
                fl.id === target.id ? { ...fl, reviewStatus: nextStatus } : fl
              ),
            };
          }
          return {
            ...prev,
            statusHistory: nextHistory,
            pages: prev.pages.map(pg => (pg.id === target.id ? { ...pg, status: nextStatus, reviewStatus: nextStatus } : pg)),
          };
        });
      }

      const syncedPageIds = Array.isArray(data.syncedPageIds) ? data.syncedPageIds : [];

      if (target.kind === 'requirement' && syncMatchingPages) {
        const syncedSet = new Set(syncedPageIds);
        setReviewData(prev => {
          if (!prev) return prev;
          const syncedPageLogs = prev.pages
            .filter(pg => syncedSet.has(pg.id))
            .map((pg, idx) => ({
              id: `local_${Date.now()}_pg_${idx}`,
              kind: 'page' as const,
              entityId: pg.id,
              entityCode: pg.code,
              entityTitle: pg.title,
              requirementId: target.id,
              requirementCode: target.code,
              requirementTitle: target.title,
              beforeStatus: pg.status || target.currentStatus,
              afterStatus: nextStatus,
              actor: authorName,
              origin: 'review',
              createdAt: nowIsoStr,
            }));
          return {
            ...prev,
            statusHistory: [logItem, ...syncedPageLogs, ...(prev.statusHistory ?? [])],
            requirements: prev.requirements.map(r =>
              r.id === target.id ? { ...r, status: nextStatus, reviewStatus: nextStatus } : r
            ),
            pages: prev.pages.map(pg => (syncedSet.has(pg.id) ? { ...pg, status: nextStatus, reviewStatus: nextStatus } : pg)),
          };
        });
      }

      if (target.kind === 'requirement') {
        const cfgMatch = reviewData?.statusConfigs?.requirement?.find(
          it => it.key === nextStatus || it.key.toLowerCase() === nextStatus.toLowerCase()
        );
        const newLabel = cfgMatch?.label ?? getReviewStatusDef(nextStatus).label;
        const syncedCount = syncedPageIds.length;
        showToast(
          syncMatchingPages && syncedCount > 0
            ? `已更新需求及 ${syncedCount} 个页面状态为「${newLabel}」`
            : `已更新需求状态为「${newLabel}」`
        );
      } else {
        showToast('状态已更新');
      }
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : '状态更新失败', 'err');
      return false;
    } finally {
      pendingChanges.current.delete(key);
    }
  };

  // Right-click status update (version / requirement / page)
  const handleSelectStatus = async (
    nextStatus: ReviewStatusKey | VersionStatusKey,
    note?: string
  ) => {
    if (!statusMenu) return;
    const target = statusMenu;
    setStatusMenu(null);

    if (target.kind === 'requirement') {
      // Preserve exact project-configured status keys (e.g. distinct `approved` vs `ready`) instead of collapsing aliases
      const oldStatus = String(target.currentStatus ?? '').trim() || normalizeReviewStatus(target.currentStatus);
      const newStatus = String(nextStatus ?? '').trim();
      if (!newStatus || newStatus === oldStatus) return;

      const configuredReqKeys = new Set(
        (reviewData?.statusConfigs?.requirement ?? []).map((item) => item.key.toLowerCase())
      );
      const configuredPageKeys = new Set(
        (reviewData?.statusConfigs?.page ?? []).map((item) => item.key.toLowerCase())
      );
      const oldNorm = normalizeReviewStatus(oldStatus);
      const reqIsExactCustom =
        oldStatus.toLowerCase() !== oldNorm.toLowerCase() && configuredReqKeys.has(oldStatus.toLowerCase());

      const matchingPages = (reviewData?.pages ?? []).filter((pg) => {
        if (pg.requirementId !== target.id) return false;
        const pgStatus = String(pg.status ?? 'ready').trim();
        const pgNorm = normalizeReviewStatus(pgStatus);
        const pgIsExactCustom =
          pgStatus.toLowerCase() !== pgNorm.toLowerCase() && configuredPageKeys.has(pgStatus.toLowerCase());
        return doesPageStatusMatchForCascade(
          oldStatus,
          pgStatus,
          normalizeReviewStatus,
          reqIsExactCustom,
          pgIsExactCustom
        );
      });
      if (matchingPages.length > 0) {
        pendingNoteRef.current = note;
        setPendingStatusSync({
          target,
          oldStatus,
          newStatus,
          matchingPages,
        });
        return;
      }
      await commitStatusChange(target, newStatus, false, note);
      return;
    }

    await commitStatusChange(target, nextStatus, false, note);
  };

  const handleConfirmStatusSync = async (syncMatchingPages: boolean, note?: string) => {
    if (!pendingStatusSync || statusSyncSubmitting) return;
    setStatusSyncSubmitting(true);
    try {
      const resolvedNote = note !== undefined ? note : pendingNoteRef.current;
      const ok = await commitStatusChange(
        pendingStatusSync.target,
        pendingStatusSync.newStatus,
        syncMatchingPages,
        resolvedNote
      );
      if (ok) {
        pendingNoteRef.current = undefined;
        setPendingStatusSync(null);
      }
    } finally {
      setStatusSyncSubmitting(false);
    }
  };

  return { handleSelectStatus, handleConfirmStatusSync };
}
