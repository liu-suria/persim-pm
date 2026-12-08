import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp } from 'lucide-react';
import { Collapse } from '../components/ui/motion';
import type { RequirementStatusGroup, useStatusGroupExpansion } from '../lib/requirementStatusGroups';

type StatusGroupExpansion<T> = ReturnType<typeof useStatusGroupExpansion<T>>;

/** A1 Warm Editorial toolbar above a status-grouped sidebar list (requirements or versions). */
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
    <div className="flex items-center justify-between gap-2 border-b border-[#e7e5e0] bg-[#f5f4f0] px-3 py-1.5 text-[11px]">
      <span
        className="min-w-0 truncate font-mono text-[10.5px] text-[#78716c]"
        title={query ? '搜索时匹配的分组自动展开' : `共 ${total} ${unitLabel}（活跃 ${expansion.activeCount}）`}
      >
        {query ? `${total} 个匹配` : `共 ${total} ${unitLabel} · 活跃 ${expansion.activeCount}`}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        {!query && statusFilterAll && expansion.hasCollapsedDefault && (
          <button
            type="button"
            onClick={() => (expansion.allExpanded ? expansion.resetToActiveOnly() : expansion.expandAll())}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-[#57534e] outline-none transition hover:bg-[#e7e5e4] hover:text-[#1c1917] cursor-pointer"
          >
            {expansion.allExpanded ? foldText : '全部展开'}
          </button>
        )}
        {showCollapse && onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-[#b45309] outline-none transition hover:bg-[#fef3c7] hover:text-[#92400e] cursor-pointer"
          >
            <ChevronsDownUp className="h-3 w-3" />
            收起
          </button>
        )}
      </div>
    </div>
  );
}

/** A1 Warm Editorial status group: open = tinted tray + 3.5px colored left stripe + solid badge; closed = crisp white bar. */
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
  return (
    <section
      className={`mx-2.5 my-2 overflow-hidden rounded-[11px] transition-all ${
        open
          ? 'border border-[#dedad0] bg-[#eceae4] shadow-[inset_0_1px_2px_rgba(28,25,23,0.03)]'
          : 'border border-[#e5e2dc] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)] hover:border-[#d6d3cd] hover:bg-[#fcfbfa]'
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => expansion.toggleGroup(group)}
        className={`relative flex w-full items-center justify-between gap-2 text-left transition cursor-pointer ${
          open
            ? 'border-b border-[#e7e5e0] bg-white py-2 pl-3.5 pr-2.5'
            : 'bg-transparent px-2.5 py-2'
        }`}
      >
        {open && (
          <span
            aria-hidden="true"
            className="absolute bottom-0 left-0 top-0 w-[3.5px]"
            style={{ backgroundColor: group.dotColor }}
          />
        )}
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded ${
              open ? 'font-bold' : 'bg-[#f5f5f4] text-[#78716c]'
            }`}
            style={
              open
                ? { backgroundColor: `${group.dotColor}1f`, color: group.dotColor }
                : undefined
            }
          >
            {open ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </span>
          {!open && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: group.dotColor }}
            />
          )}
          <span
            className={`truncate text-[12px] ${
              open ? 'font-bold text-[#1c1917]' : 'font-semibold text-[#57534e]'
            }`}
          >
            {group.label}
          </span>
        </span>
        <span
          className={`shrink-0 rounded-full px-2 py-[1.5px] font-mono text-[10.5px] font-bold leading-tight ${
            open ? 'text-white' : 'bg-[#f0eeea] text-[#57534e]'
          }`}
          style={open ? { backgroundColor: group.dotColor } : undefined}
        >
          {group.items.length}
        </span>
      </button>
      <Collapse open={open}>
        <div className="space-y-1.5 p-1.5">{children}</div>
      </Collapse>
    </section>
  );
}
