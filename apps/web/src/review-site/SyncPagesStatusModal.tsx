import { useEffect } from 'react';
import { ArrowRight, FileCode2, Layers, Loader2, X } from 'lucide-react';
import { useReviewStatusConfig, type ReviewStatusKey } from './statusConfig';
import type { ReviewPage, StatusContextMenuState } from './types';

export interface PendingStatusSync {
  target: StatusContextMenuState;
  oldStatus: ReviewStatusKey;
  newStatus: ReviewStatusKey;
  matchingPages: ReviewPage[];
}

interface SyncPagesStatusModalProps {
  pending: PendingStatusSync | null;
  brandColor: string;
  submitting: boolean;
  onConfirm: (syncMatchingPages: boolean) => void;
  onCancel: () => void;
}

export function SyncPagesStatusModal({
  pending,
  brandColor,
  submitting,
  onConfirm,
  onCancel,
}: SyncPagesStatusModalProps) {
  const { getStatusDef } = useReviewStatusConfig();

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, submitting, onCancel]);

  if (!pending) return null;

  const { target, oldStatus, newStatus, matchingPages } = pending;
  const oldDef = getStatusDef('requirement', oldStatus);
  const newDef = getStatusDef('requirement', newStatus);
  const reqLabel = [target.code, target.title].filter(Boolean).join(' ');

  return (
    <div
      className="ui-overlay fixed inset-0 z-[1550] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-pages-status-title"
    >
      <div
        className="absolute inset-0 bg-[#1f1914]/45"
        onClick={() => {
          if (!submitting) onCancel();
        }}
      />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-white shadow-[0_24px_60px_-20px_rgba(43,33,24,0.35)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#F1EAE0] bg-canvas px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-xs"
              style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
            >
              <Layers className="h-4 w-4" />
            </span>
            <h3
              id="sync-pages-status-title"
              className="text-[15px] font-bold tracking-tight text-[#2B2118]"
            >
              同步更新关联页面状态？
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="关闭弹窗"
            className="rounded-lg p-1.5 text-[#8A7A6B] transition hover:bg-[#EFE7DC] hover:text-[#2B2118] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-5 py-5">
          {/* Status Transition Pill Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#EFE7DC] bg-[#FCFBF9] px-3.5 py-2.5 text-xs">
            <span
              style={{
                backgroundColor: oldDef.bgColor,
                color: oldDef.textColor,
                borderColor: oldDef.borderColor,
              }}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-medium ${oldDef.lightBadgeClass}`}
            >
              <span className="font-bold leading-none" aria-hidden="true">
                {oldDef.mark}
              </span>
              {oldDef.label}
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-[#9C8D7E]" />
            <span
              style={{
                backgroundColor: newDef.bgColor,
                color: newDef.textColor,
                borderColor: newDef.borderColor,
              }}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-medium ${newDef.lightBadgeClass}`}
            >
              <span className="font-bold leading-none" aria-hidden="true">
                {newDef.mark}
              </span>
              {newDef.label}
            </span>
          </div>

          <p className="text-[13.5px] leading-relaxed text-[#3D3127]">
            需求「<span className="font-semibold text-[#231A12]">{reqLabel}</span>」将从「
            <span className="font-semibold text-[#231A12]">{oldDef.label}</span>」变更为「
            <span className="font-semibold text-[#231A12]">{newDef.label}</span>」。该需求下共有{' '}
            <span className="font-bold text-[#231A12]">{matchingPages.length}</span> 个页面当前也处于「
            <span className="font-semibold text-[#231A12]">{oldDef.label}</span>
            」状态，是否一并同步更新为「
            <span className="font-semibold text-[#231A12]">{newDef.label}</span>」？
          </p>

          {/* Compact list of matching pages */}
          <div className="max-h-36 overflow-y-auto rounded-xl border border-[#EFE7DC] bg-canvas/75 px-3 py-2">
            <div className="mb-1.5 text-[11px] font-semibold text-[#7A6B5D]">
              待同步页面（{matchingPages.length}）
            </div>
            <ul className="space-y-1">
              {matchingPages.map((pg) => (
                <li
                  key={pg.id}
                  className="flex items-center gap-2 text-xs text-[#4A3E33]"
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#9C8D7E]" />
                  {pg.code && (
                    <span className="shrink-0 font-mono text-[11px] text-[#7A6B5D]">{pg.code}</span>
                  )}
                  <span className="truncate font-medium">{pg.title}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-[#7A6B5D]">
            其他处于不同状态的页面将保持原样，不受影响。
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F1EAE0] bg-canvas px-5 py-3.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-lg px-3 py-2 text-xs font-medium text-[#6B5D50] transition hover:bg-[#EFE7DC] hover:text-[#2B2118] disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onConfirm(false)}
            className="rounded-lg border border-[#DFD4C7] bg-white px-3.5 py-2 text-xs font-semibold text-[#3D3127] transition hover:bg-subtle disabled:opacity-50"
          >
            仅修改需求本身
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onConfirm(true)}
            style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:brightness-90 disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>一并更新（{matchingPages.length} 个页面）</span>
          </button>
        </div>
      </div>
    </div>
  );
}
