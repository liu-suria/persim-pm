import { brandBadgeStyle } from '../lib/brand';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FolderKanban, Search, X } from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';

/**
 * v2.14.1 — when "新建工单" is pressed outside any project and there is more than one project,
 * ask which project it belongs to instead of silently dropping it into the first one.
 */
export function ProjectPickerDialog({
  projects,
  title = '在哪个项目里新建工单？',
  onPick,
  onClose,
}: {
  projects: ProjectSummary[];
  title?: string;
  onPick: (projectId: string) => void;
  onClose: () => void;
}) {
  const firstRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const active = useMemo(
    // Most recently touched first: the project you were just in is usually the one you want.
    () => projects.filter((p) => p.status !== 'archived').sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')),
    [projects]
  );
  const searchable = active.length > 6;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return active;
    return active.filter((p) => `${p.name} ${p.company} ${p.slug}`.toLowerCase().includes(q));
  }, [active, query]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    (searchRef.current ?? firstRef.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="ui-overlay fixed inset-0 z-[1500] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="project-picker-title">
      <div className="absolute inset-0 bg-stone-900/40" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="project-picker-title" className="text-[15px] font-semibold text-stone-900">{title}</h2>
            <p className="mt-1 text-[12px] text-stone-500">工单将归属所选项目，并自动关联它的需求、页面与成员。</p>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose} className="ui-press rounded-md p-1 text-stone-400 hover:text-stone-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        {searchable && (
          <div className="relative mt-3">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && shown[0]) onPick(shown[0].id);
              }}
              placeholder="搜索项目名称或公司…"
              className="w-full rounded-xl border border-line py-2 pl-8 pr-3 text-[13px] focus:border-brand focus:outline-none"
            />
          </div>
        )}
        {active.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-6 text-center text-[12px] text-stone-500">
            暂无可用项目，请先新建项目或把项目从归档中恢复。
          </p>
        ) : shown.length === 0 ? (
          <p className="mt-4 px-1 text-[12px] text-stone-500">没有匹配「{query}」的项目。</p>
        ) : (
        <ul className="mt-4 max-h-[55vh] space-y-1.5 overflow-y-auto">
          {shown.map((p, i) => (
            <li key={p.id}>
              <button
                ref={i === 0 ? firstRef : undefined}
                type="button"
                onClick={() => onPick(p.id)}
                className="ui-press flex w-full items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-left hover:border-brand/40 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                  style={brandBadgeStyle(p.brandColor || '#78716c')}
                  aria-hidden
                >
                  {p.logoUrl ? <img src={p.logoUrl} alt="" className="h-8 w-8 rounded-lg object-cover" /> : <FolderKanban className="h-4 w-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-stone-900">{p.name}</span>
                  <span className="block truncate text-[12px] text-stone-500">
                    {[p.company, `${p.requirementCount} 个需求`, p.openWorkOrderCount > 0 ? `${p.openWorkOrderCount} 个进行中工单` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-stone-300" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        )}
      </div>
    </div>
  );
}
