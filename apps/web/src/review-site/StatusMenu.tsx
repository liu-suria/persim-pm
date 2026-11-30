import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import {
  useReviewStatusConfig,
  type ReviewStatusKey,
  type VersionStatusKey,
} from './statusConfig';
import type { StatusContextMenuState } from './types';

interface StatusMenuProps {
  menu: StatusContextMenuState | null;
  allowedStatuses?: string[];
  onClose: () => void;
  onSelectStatus: (status: ReviewStatusKey | VersionStatusKey) => void;
}

export function StatusMenu({ menu, allowedStatuses, onClose, onSelectStatus }: StatusMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const { versionStatuses, requirementStatuses, pageStatuses, normalizeStatusKey } =
    useReviewStatusConfig();

  useLayoutEffect(() => {
    if (!menu) return;
    const menuWidth = 260;
    const estimatedHeight = menuRef.current?.offsetHeight ?? 440;
    const pad = 12;
    const maxLeft = Math.max(pad, window.innerWidth - menuWidth - pad);
    const maxTop = Math.max(pad, window.innerHeight - estimatedHeight - pad);

    setPos({
      left: Math.min(Math.max(pad, menu.x), maxLeft),
      top: Math.min(Math.max(pad, menu.y), maxTop),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleScroll = () => {
      onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', handleScroll);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', handleScroll);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const isVersion = menu.kind === 'version';
  const statusKind = menu.kind === 'flow' ? 'page' : menu.kind;
  const currentKey = normalizeStatusKey(statusKind, menu.currentStatus);
  const allOptions = isVersion
    ? versionStatuses
    : menu.kind === 'requirement'
      ? requirementStatuses
      : pageStatuses;
  const allowedSet = allowedStatuses ? new Set(allowedStatuses) : null;
  // Strictly show ONLY current status + statuses the current role is allowed to change to
  const options = allowedSet
    ? allOptions.filter(st => st.key === currentKey || allowedSet.has(st.key))
    : allOptions;
  const headerLabel = isVersion
    ? '修改版本状态'
    : menu.kind === 'requirement'
      ? '修改需求状态'
      : menu.kind === 'flow'
        ? '修改主流程状态'
        : '修改页面状态';

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={headerLabel}
      style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: '260px' }}
      className="ui-pop origin-top-left fixed z-[1500] overflow-hidden rounded-xl border border-[#d6dee6] bg-white py-1.5 shadow-[0_18px_42px_-12px_rgba(15,23,42,0.28)]"
      onContextMenu={e => e.preventDefault()}
    >
      {/* Header */}
      <div className="border-b border-[#edf1f5] bg-[#f8fafc] px-3 py-2">
        <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748b]">
          <span>{headerLabel}</span>
          {menu.code && <span className="font-mono text-[#94a3b8]">{menu.code}</span>}
        </div>
        <div className="mt-0.5 truncate text-xs font-semibold text-[#1e293b]" title={menu.title}>
          {menu.title}
        </div>
      </div>

      {/* Status Options */}
      <div className="max-h-[70vh] overflow-y-auto py-1">
        {options.map(st => {
          const isCurrent = st.key === currentKey;
          const canSelect = !allowedSet || allowedSet.has(st.key);
          return (
            <div key={st.key}>
              {st.separatorBefore && (
                <div className="my-1 border-t border-dashed border-[#dfe5ed]" />
              )}
              <button
                type="button"
                role="menuitem"
                disabled={isCurrent || !canSelect}
                onClick={() => {
                  if (isCurrent || !canSelect) return;
                  onSelectStatus(st.key as ReviewStatusKey | VersionStatusKey);
                  onClose();
                }}
                className={[
                  'flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] transition',
                  isCurrent
                    ? 'bg-review-50 font-semibold cursor-default'
                    : canSelect
                      ? 'text-[#334155] hover:bg-[#f1f5f9]'
                      : 'text-[#94a3b8] opacity-60 cursor-not-allowed',
                ].join(' ')}
              >
                <span className="flex items-center gap-2">
                  <span className="w-5 text-right font-mono text-[11px] text-[#94a3b8]">
                    {st.index}.
                  </span>
                  <span
                    style={{
                      backgroundColor: st.bgColor,
                      color: st.textColor,
                      borderColor: st.borderColor,
                    }}
                    className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${
                      st.isStrikethrough ? 'border-dashed line-through' : ''
                    }`}
                  >
                    <span className="font-bold leading-none" aria-hidden="true">
                      {st.mark}
                    </span>
                    {st.label}
                  </span>
                </span>
                {isCurrent && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-review-700">
                    当前
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  </span>
                )}
              </button>
            </div>
          );
        })}
        {allowedSet && options.every(st => st.key === currentKey) && (
          <div className="px-3 py-2 text-[11px] text-[#94a3b8]">
            当前角色无可流转的目标状态
          </div>
        )}
      </div>
    </div>
  );
}
