import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp } from 'lucide-react';
import { Collapse } from '../components/ui/motion';
import type { RequirementStatusGroup, useStatusGroupExpansion } from '../lib/requirementStatusGroups';

type StatusGroupExpansion<T> = ReturnType<typeof useStatusGroupExpansion<T>>;

/** Compact summary & expand/collapse toolbar above a status-grouped sidebar list (requirements or versions). */
export function ReviewRequirementListToolbar<T>({
  total,
  query,
  statusFilterAll,
  isInternalPreview,
  expansion,
  showCollapse = false,
  onCollapse,
  unitLabel = '项',
  collapseColdLabel,
}: {
  total: number;
  query: string;
  statusFilterAll: boolean;
  isInternalPreview: boolean;
  expansion: StatusGroupExpansion<T>;
  showCollapse?: boolean;
  onCollapse?: () => void;
  unitLabel?: string;
  collapseColdLabel?: string;
}) {
  const foldText = collapseColdLabel ?? (isInternalPreview ? '折叠已完成' : '仅看活跃');
  return (
    <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#11171e] px-3 py-1.5 text-[11px]">
      <span
        className="min-w-0 truncate font-mono text-[10.5px] text-[#7f95a8]"
        title={query ? '搜索时匹配的分组自动展开' : `共 ${total} ${unitLabel}（活跃 ${expansion.activeCount}）`}
      >
        {query ? `${total} 个匹配` : `共 ${total} ${unitLabel} · 活跃 ${expansion.activeCount}`}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        {!query && statusFilterAll && expansion.hasCollapsedDefault && (
          <button
            type="button"
            onClick={() => (expansion.allExpanded ? expansion.resetToActiveOnly() : expansion.expandAll())}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[#94a3b8] outline-none transition hover:bg-white/[0.08] hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--review-brand)]"
          >
            {expansion.allExpanded ? foldText : '全部展开'}
          </button>
        )}
        {showCollapse && onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[#f5aa5c] outline-none transition hover:bg-white/[0.08] hover:text-white focus-visible:ring-1 focus-visible:ring-[var(--review-brand)]"
          >
            <ChevronsDownUp className="h-3 w-3" />
            收起
          </button>
        )}
      </div>
    </div>
  );
}

/** One status group in the dark review sidebar: unified #141c25 sticky header + #11171e canvas body. */
export function ReviewStatusGroupSection<T>({
  group,
  expansion,
  children,
}: {
  group: RequirementStatusGroup<T>;
  expansion: StatusGroupExpansion<T>;
  children: ReactNode;
}) {
  const open = expansion.isExpanded(group);
  const cold = group.tier !== 'active';
  return (
    <section className="border-b border-white/[0.06] last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => expansion.toggleGroup(group)}
        className={`sticky top-0 z-10 flex w-full items-center justify-between gap-2 border-b border-white/[0.05] px-3 py-1.5 text-left backdrop-blur-sm transition ${
          open
            ? 'bg-[#141c25]/95 text-[#e6edf4] hover:bg-[#19232e]'
            : 'bg-[#121922]/95 text-[#8fa3b4] hover:bg-[#18212c] hover:text-[#e6edf4]'
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6e8499]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6e8499]" />
          )}
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: group.dotColor }} />
          <span className={`truncate text-[11.5px] ${cold && !open ? 'font-medium' : 'font-semibold'}`}>
            {group.label}
          </span>
        </span>
        <span className="shrink-0 rounded-full bg-white/[0.07] px-1.5 py-[1px] font-mono text-[10px] leading-tight text-[#9db0c2]">
          {group.items.length}
        </span>
      </button>
      <Collapse open={open}>
        <div className="bg-[#11171e]">{children}</div>
      </Collapse>
    </section>
  );
}
