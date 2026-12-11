import type { RequirementFlowView } from '@persim/shared';
import { indexById } from '../lib/collections';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { resolvePageEntryCodes } from '@persim/shared';
import { CornerDownLeft, FileText, GitBranch, Layers, Search, Tag, X, Zap } from 'lucide-react';
import { useVerticalHighlight } from '../components/ui/motion';
import { normalizePageEntries } from './page-entry-alignment';
import type { ReviewEndpoint, ReviewPage, ReviewRequirement, ReviewVersion } from './types';

export interface QuickJumpAction {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  shortcut?: string;
  onRun: () => void;
}

const QuickJumpActionsContext = createContext<QuickJumpAction[]>([]);

export function QuickJumpActionsProvider({
  actions,
  children,
}: {
  actions: QuickJumpAction[];
  children: ReactNode;
}) {
  return (
    <QuickJumpActionsContext.Provider value={actions}>
      {children}
    </QuickJumpActionsContext.Provider>
  );
}

interface QuickJumpItem {
  kind: 'flow' | 'page' | 'requirement' | 'version';
  id: string;
  firstPageId?: string;
  entryFile?: string;
  code: string;
  title: string;
  subtitle: string;
  badge?: string;
}

type PaletteEntry =
  | { entryKind: 'action'; action: QuickJumpAction }
  | { entryKind: 'jump'; item: QuickJumpItem };

export const QuickJumpPalette: React.FC<{
  open: boolean;
  actions?: QuickJumpAction[];
  flows?: RequirementFlowView[];
  pages: ReviewPage[];
  requirements: ReviewRequirement[];
  versions?: ReviewVersion[];
  endpoints: ReviewEndpoint[];
  onClose: () => void;
  onSelectFlow?: (flowId: string, firstPageId: string) => void;
  onSelectPage: (pageId: string, entryFile?: string) => void;
  onSelectRequirement: (reqId: string) => void;
  onSelectVersion?: (versionId: string) => void;
}> = ({
  open,
  actions,
  flows = [],
  pages,
  requirements,
  versions = [],
  endpoints,
  onClose,
  onSelectFlow,
  onSelectPage,
  onSelectRequirement,
  onSelectVersion,
}) => {
  const contextActions = useContext(QuickJumpActionsContext);
  const effectiveActions = actions ?? contextActions;
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const epMap = useMemo(() => new Map(endpoints.map(e => [e.id, e.name])), [endpoints]);
  const reqMap = useMemo(() => indexById(requirements), [requirements]);

  const filteredActions = useMemo<QuickJumpAction[]>(() => {
    if (!effectiveActions.length) return [];
    const q = query.trim().toLowerCase();
    if (!q) return effectiveActions;
    return effectiveActions.filter(action => {
      const haystack = [action.label, action.hint, action.keywords]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [effectiveActions, query]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    setQuery('');
    setActiveIndex(0);
    dialog?.showModal();
    inputRef.current?.focus();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  const results = useMemo<QuickJumpItem[]>(() => {
    const q = query.trim().toLowerCase();
    const items: Array<QuickJumpItem & { score: number }> = [];

    if (onSelectFlow) {
      for (const fl of flows) {
        const firstPageId = fl.nodes[0]?.pageId;
        if (!firstPageId) continue;
        const code = (fl.projectFlowCode || '').toLowerCase();
        const title = (fl.title || '').toLowerCase();
        const desc = (fl.description || '').toLowerCase();
        const epName = fl.endpointName || (fl.endpointId ? epMap.get(fl.endpointId) || '' : '');
        const reqCode = (fl.requirementCode || '').toLowerCase();
        let score = 0;
        if (!q) score = 14;
        else if (code && code === q) score = 104;
        else if (code && code.startsWith(q)) score = 84;
        else if (title.includes(q) || (code && code.includes(q))) score = 62;
        else if (desc.includes(q) || epName.toLowerCase().includes(q) || reqCode.includes(q)) score = 36;
        else continue;
        const screenCount = fl.nodes.reduce((acc, n) => acc + 1 + n.branches.length, 0);
        items.push({
          kind: 'flow',
          id: fl.id,
          firstPageId,
          code: fl.projectFlowCode || '主流程',
          title: fl.title,
          subtitle: [epName, `${fl.nodes.length} 主步 · ${screenCount} 屏`, fl.requirementCode].filter(Boolean).join(' · '),
          badge: '主流程',
          score,
        });
      }
    }

    for (const p of pages) {
      const code = (p.code || '').toLowerCase();
      const baseCode = (p.baseCode || '').toLowerCase();
      const title = (p.title || '').toLowerCase();
      const req = reqMap.get(p.requirementId);
      const epName = p.endpointId ? epMap.get(p.endpointId) || '' : '';

      let score = 0;
      if (!q) {
        score = 10;
      } else if (code === q || baseCode === q) {
        score = 100;
      } else if (code.startsWith(q) || baseCode.startsWith(q)) {
        score = 80;
      } else if (code.includes(q)) {
        score = 60;
      } else if (title.includes(q)) {
        score = 50;
      } else if (req && (req.code.toLowerCase().includes(q) || req.title.toLowerCase().includes(q))) {
        score = 30;
      }

      if (score > 0) {
        items.push({
          kind: 'page',
          id: p.id,
          code: p.code,
          title: p.title,
          subtitle: [epName, p.menuPath, req ? `${req.code} ${req.title}` : ''].filter(Boolean).join(' · '),
          badge: p.entries && p.entries.length > 1 ? `${p.entries.length}态` : undefined,
          score,
        });
      }

      // Also match individual sub-view codes / titles (e.g. OP-023-v1-LIST, C-009-v1-EMPTY) when searching
      if (q && p.entries && p.entries.length > 1) {
        const resolvedEntries = resolvePageEntryCodes(
          p.code,
          normalizePageEntries(p.entries, p.title)
        );
        for (const en of resolvedEntries) {
          const enCode = en.resolvedCode.toLowerCase();
          const enTitle = (en.title || '').toLowerCase();
          let enScore = 0;
          if (enCode === q) enScore = 105;
          else if (enCode.startsWith(q)) enScore = 85;
          else if (enCode.includes(q)) enScore = 65;
          else if (enTitle.includes(q)) enScore = 48;
          else continue;
          items.push({
            kind: 'page',
            id: p.id,
            entryFile: en.file,
            code: en.resolvedCode,
            title: `${p.title} · ${en.title}`,
            subtitle: [epName, p.menuPath, req ? `${req.code} ${req.title}` : ''].filter(Boolean).join(' · '),
            badge: '子视图',
            score: enScore,
          });
        }
      }
    }

    for (const r of requirements) {
      const code = (r.code || '').toLowerCase();
      const title = (r.title || '').toLowerCase();
      let score = 0;
      if (!q) {
        score = 5;
      } else if (code === q) {
        score = 95;
      } else if (code.startsWith(q)) {
        score = 75;
      } else if (code.includes(q) || title.includes(q)) {
        score = 45;
      } else {
        continue;
      }
      items.push({
        kind: 'requirement',
        id: r.id,
        code: r.code,
        title: r.title,
        subtitle: r.docMode === 'quick_spec' ? '轻量变更单' : '需求总览 / PRD',
        score,
      });
    }

    if (onSelectVersion) {
      for (const v of versions) {
        const code = (v.code || '').toLowerCase();
        const title = (v.title || '').toLowerCase();
        let score = 0;
        if (!q) {
          score = 6;
        } else if (code === q) {
          score = 98;
        } else if (code.startsWith(q)) {
          score = 78;
        } else if (code.includes(q) || title.includes(q)) {
          score = 48;
        } else {
          continue;
        }
        items.push({
          kind: 'version',
          id: v.id,
          code: v.code,
          title: v.title,
          subtitle: `上线版本 · ${v.requirementIds.length} 个需求${v.plannedDate ? ` · 计划 ${v.plannedDate}` : ''}`,
          score,
        });
      }
    }

    items.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
    return items.slice(0, 20);
  }, [flows, onSelectFlow, pages, requirements, versions, onSelectVersion, epMap, reqMap, query]);

  const allEntries = useMemo<PaletteEntry[]>(
    () => [
      ...filteredActions.map(action => ({ entryKind: 'action' as const, action })),
      ...results.map(item => ({ entryKind: 'jump' as const, item })),
    ],
    [filteredActions, results]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    setActiveIndex(i => (allEntries.length === 0 ? 0 : Math.min(i, allEntries.length - 1)));
  }, [allEntries.length]);

  useEffect(() => {
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const highlightStyle = useVerticalHighlight(
    listRef,
    open && allEntries.length > 0 ? activeIndex : -1,
    '[data-highlight-item]',
    `${open ? 1 : 0}:${filteredActions.length}:${results.length}:${query}`
  );

  if (!open) return null;

  const commitEntry = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    if (entry.entryKind === 'action') {
      entry.action.onRun();
      onClose();
      return;
    }
    const { item } = entry;
    if (item.kind === 'flow' && item.firstPageId) onSelectFlow?.(item.id, item.firstPageId);
    else if (item.kind === 'page') onSelectPage(item.id, item.entryFile);
    else if (item.kind === 'version') onSelectVersion?.(item.id);
    else onSelectRequirement(item.id);
    onClose();
  };

  return (
    <dialog ref={dialogRef} aria-label="快捷命令与快速跳转" data-no-dirty-guard
      className="ui-fade fixed inset-x-0 top-[min(12dvh,5rem)] mx-auto w-[min(36rem,calc(100%-2rem))] max-h-[85dvh] overflow-y-auto rounded-2xl border-0 p-0 backdrop:bg-slate-900/45"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 text-review-600 shrink-0" />
          <input
            ref={inputRef}
            role="combobox" aria-label="搜索快捷操作、版本、页面或需求" aria-autocomplete="list"
            aria-expanded aria-controls="review-quick-jump-results"
            aria-activedescendant={allEntries[activeIndex] ? 'review-jump-option-' + activeIndex : undefined}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex(i => Math.max(0, Math.min(allEntries.length - 1, i + 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex(i => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                commitEntry(allEntries[activeIndex]);
              }
            }}
            placeholder="输入快捷操作、主流程、页面编号（如 C-003-v1）、需求号或版本号…"
            className="min-w-0 flex-1 bg-transparent text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button aria-label="关闭" title="关闭"
            type="button"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div ref={listRef} id="review-quick-jump-results" role="listbox" aria-label="匹配结果" className="relative max-h-[50dvh] overflow-y-auto py-1.5">
          {allEntries.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">未找到匹配的快捷操作、版本、页面或需求</div>
          ) : (
            <>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-1.5 top-0 rounded-xl bg-stone-100/90 ring-1 ring-stone-200/70 will-change-transform"
                style={highlightStyle}
              />
              {filteredActions.length > 0 && (
                <>
                  <div className="relative z-10 px-4 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    快捷操作
                  </div>
                  {filteredActions.map((action, idx) => {
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`action-${action.id}`}
                        id={'review-jump-option-' + idx}
                        data-highlight-item
                        role="option"
                        aria-selected={isSelected}
                        tabIndex={-1}
                        ref={el => {
                          itemRefs.current[idx] = el;
                        }}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => commitEntry({ entryKind: 'action', action })}
                        className={`ui-press ui-press-soft relative z-10 flex w-full items-center gap-3 px-4 py-2 text-left transition-colors motion-reduce:transition-none duration-[var(--dur-instant)] cursor-pointer ${
                          isSelected ? 'text-review-950' : 'text-slate-700'
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                            isSelected
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-900">{action.label}</div>
                          {action.hint && (
                            <div className="mt-0.5 truncate text-[11px] text-slate-500">{action.hint}</div>
                          )}
                        </div>
                        {action.shortcut && (
                          <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 shrink-0">
                            {action.shortcut}
                          </kbd>
                        )}
                        {isSelected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-review-500" />}
                      </button>
                    );
                  })}
                </>
              )}
              {results.length > 0 && (
                <>
                  {filteredActions.length > 0 && (
                    <div className="relative z-10 mt-1.5 border-t border-slate-100 px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      快速跳转
                    </div>
                  )}
                  {results.map((item, resultIdx) => {
                    const idx = filteredActions.length + resultIdx;
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`${item.kind}-${item.id}-${item.entryFile ?? ''}`}
                        id={'review-jump-option-' + idx}
                        data-highlight-item
                        role="option"
                        aria-selected={isSelected}
                        tabIndex={-1}
                        ref={el => {
                          itemRefs.current[idx] = el;
                        }}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => commitEntry({ entryKind: 'jump', item })}
                        className={`ui-press ui-press-soft relative z-10 flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors motion-reduce:transition-none duration-[var(--dur-instant)] cursor-pointer ${
                          isSelected ? 'text-review-950' : 'text-slate-700'
                        }`}
                      >
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                            item.kind === 'flow'
                              ? isSelected
                                ? 'bg-slate-900 text-amber-300'
                                : 'bg-slate-900/90 text-amber-300'
                              : item.kind === 'page'
                                ? isSelected
                                  ? 'bg-review-600 text-white'
                                  : 'bg-slate-100 text-slate-600'
                                : item.kind === 'version'
                                  ? isSelected
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-emerald-50 text-emerald-700'
                                  : isSelected
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {item.kind === 'flow' ? (
                            <GitBranch className="h-3.5 w-3.5" />
                          ) : item.kind === 'page' ? (
                            <Layers className="h-3.5 w-3.5" />
                          ) : item.kind === 'version' ? (
                            <Tag className="h-3.5 w-3.5" />
                          ) : (
                            <FileText className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 shrink-0">
                              {item.code}
                            </span>
                            <span className="truncate text-xs font-semibold text-slate-900">{item.title}</span>
                            {item.badge && (
                              <span className="rounded-full bg-review-100 px-1.5 py-0.5 text-[10px] font-semibold text-review-700 shrink-0">
                                {item.badge}
                              </span>
                            )}
                          </div>
                          {item.subtitle && (
                            <div className="mt-0.5 truncate text-[11px] text-slate-500">{item.subtitle}</div>
                          )}
                        </div>
                        {isSelected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-review-500" />}
                      </button>
                    );
                  })}
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-400">
          <span>↑↓ 选择 · Enter 执行 / 跳转 · Esc 关闭</span>
          <span>支持快捷操作、编号与中文模糊检索</span>
        </div>
      </div>
    </dialog>
  );
};
