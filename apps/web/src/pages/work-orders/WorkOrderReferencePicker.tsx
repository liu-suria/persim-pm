import { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Layers, Search } from 'lucide-react';
import type { PageItem, RequirementItem } from '@persim/shared';
import {
  toggleAllReferencePages, toggleReferenceExpanded, toggleReferencePage, toggleReferenceRequirement,
  type CollabScene, type ReferenceSelection,
} from './work-order-references';

/** Step-one section 3: the read-only reference requirements and pages a new work order links. */
export function WorkOrderReferencePicker({
  requirements, pages, scene, targetReqId, selection, onChange,
}: {
  requirements: RequirementItem[];
  pages: PageItem[];
  scene: CollabScene;
  targetReqId: string;
  selection: ReferenceSelection;
  onChange: (next: ReferenceSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ctx = { pages, scene, targetReqId };
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requirements.filter((r) => {
      if (scene === 'existing' && r.id === targetReqId) return false;
      return !q || r.code.toLowerCase().includes(q) || r.title.toLowerCase().includes(q);
    });
  }, [requirements, search, scene, targetReqId]);

  return (
    <div className="rounded-xl border border-stone-200 bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left bg-canvas/60 hover:bg-canvas transition"
      >
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-3.5 h-3.5 text-brand shrink-0" />
          <span className="text-xs font-semibold text-stone-800">
            3. 关联参考需求与参考页面（可选 · 帮 Agent 对齐已有实现，不修改参考需求）
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(selection.requirementIds.length > 0 || selection.pageIds.length > 0) && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink">
              {selection.requirementIds.length} 需求 · {selection.pageIds.length} 页面
            </span>
          )}
          {open ? (
            <ChevronDown className="w-4 h-4 text-stone-400" />
          ) : (
            <ChevronRight className="w-4 h-4 text-stone-400" />
          )}
        </div>
      </button>

      {open && (
        <div className="p-3 border-t border-stone-100 space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索要参考的需求编号或标题..."
              className="w-full rounded-lg border border-stone-200 bg-canvas/50 pl-8 pr-3 py-1.5 text-xs focus:bg-white focus:border-brand focus:outline-none"
            />
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
            {filtered.length === 0 ? (
              <div className="py-4 text-center text-[11px] text-stone-400">
                没有匹配的可参考需求
              </div>
            ) : (
              filtered.map((req) => {
                const reqChecked = selection.requirementIds.includes(req.id);
                const reqPages = pages.filter((p) => p.requirementId === req.id);
                const expanded = selection.expandedIds.includes(req.id);
                const selectedPageCount = reqPages.filter((p) =>
                  selection.pageIds.includes(p.id)
                ).length;

                return (
                  <div
                    key={req.id}
                    className={`rounded-xl border transition ${
                      reqChecked
                        ? 'border-brand-border bg-brand-soft/35'
                        : 'border-stone-200/80 bg-white'
                    }`}
                  >
                    <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reqChecked}
                          onChange={() => onChange(toggleReferenceRequirement(selection, ctx, req.id))}
                          className="rounded border-stone-300 text-brand focus:ring-brand"
                        />
                        <span className="font-mono text-[10px] font-semibold text-stone-500 shrink-0">
                          {req.code}
                        </span>
                        <span className="text-xs font-medium text-stone-800 truncate">
                          {req.title}
                        </span>
                      </label>

                      {reqPages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onChange(toggleReferenceExpanded(selection, req.id))}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-stone-500 hover:text-brand px-1.5 py-0.5 rounded bg-stone-100/80 shrink-0"
                        >
                          <Layers className="w-3 h-3" />
                          <span>
                            {selectedPageCount > 0
                              ? `已选 ${selectedPageCount}/${reqPages.length} 页`
                              : `${reqPages.length} 页`}
                          </span>
                          {expanded ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                        </button>
                      )}
                    </div>

                    {expanded && reqPages.length > 0 && (
                      <div className="px-3 pb-2.5 pt-1 border-t border-stone-100 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] leading-relaxed text-stone-400">
                            勾选需要参考的具体页面：
                          </span>
                          <button
                            type="button"
                            onClick={() => onChange(toggleAllReferencePages(selection, ctx, req.id))}
                            className="text-[10px] font-medium text-brand hover:underline"
                          >
                            {selectedPageCount === reqPages.length ? '取消全选' : '全选'}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {reqPages.map((pg) => {
                            const pgChecked = selection.pageIds.includes(pg.id);
                            return (
                              <button
                                key={pg.id}
                                type="button"
                                onClick={() => onChange(toggleReferencePage(selection, ctx, pg.id, req.id))}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] transition ${
                                  pgChecked
                                    ? 'border-brand bg-brand text-white font-medium'
                                    : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                                }`}
                              >
                                <span className="font-mono text-[10px] opacity-85">
                                  {pg.code}
                                </span>
                                <span className="truncate max-w-[140px]">{pg.title}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
