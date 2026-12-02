import { builtinReviewStatusLabel } from '@persim/shared';
import type { EndpointItem, PriorityDictItem, RequirementStatus, StatusItemConfig } from '@persim/shared';

/** The requirement form's basic attributes: document mode, status, priority, endpoints and pinning. */
export function RequirementBasicsCard({
  docMode, onDocMode, status, onStatus, customStatuses, priority, onPriority, customPriorities,
  endpoints, endpointIds, onEndpointIds, pinned, onPinned,
}: {
  docMode: 'prd' | 'quick_spec';
  onDocMode: (mode: 'prd' | 'quick_spec') => void;
  status: RequirementStatus;
  onStatus: (status: RequirementStatus) => void;
  customStatuses: StatusItemConfig[] | null;
  priority: string;
  onPriority: (priority: string) => void;
  customPriorities: PriorityDictItem[] | null;
  endpoints: EndpointItem[];
  endpointIds: string[];
  onEndpointIds: (ids: string[]) => void;
  pinned: boolean;
  onPinned: (pinned: boolean) => void;
}) {
  return (
    <div className="rounded-2xl border border-line bg-white p-3.5 space-y-3">
      <div className="flex items-center gap-1.5">
        <span className="w-1.5 h-3.5 rounded-full bg-stone-400" />
        <span className="text-xs font-bold text-stone-800">基础属性</span>
      </div>

      <div>
        <label className="block text-[11px] font-medium text-stone-500 mb-1.5">文档模式</label>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['prd', '标准 PRD', '完整文档与评审'],
              ['quick_spec', '轻量变更单', '精炼改动与验收'],
            ] as const
          ).map(([val, label, hint]) => (
            <button
              key={val}
              type="button"
              onClick={() => onDocMode(val)}
              className={`rounded-xl border px-2.5 py-2 text-left transition cursor-pointer ${
                docMode === val
                  ? 'border-brand bg-brand-soft text-brand-ink'
                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
              }`}
            >
              <div className="text-xs font-bold">{label}</div>
              <div className="text-[10px] opacity-80 mt-0.5">{hint}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[11px] font-medium text-stone-500 mb-1">需求状态</label>
          <select
            value={status}
            onChange={e => onStatus(e.target.value as RequirementStatus)}
            className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
          >
            {(
              customStatuses?.filter(s => s.enabled !== false) ?? [
                { key: 'draft', label: builtinReviewStatusLabel('draft') },
                { key: 'organizing', label: builtinReviewStatusLabel('organizing') },
                { key: 'designing', label: builtinReviewStatusLabel('designing') },
                { key: 'ready', label: '可开发' },
                { key: 'in_progress', label: builtinReviewStatusLabel('in_progress') },
                { key: 'done', label: builtinReviewStatusLabel('done') },
              ]
            ).map(item => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-stone-500 mb-1">优先级</label>
          <select
            value={priority}
            onChange={e => onPriority(e.target.value)}
            className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
          >
            {(
              customPriorities?.filter(p => p.enabled !== false) ?? [
                { key: 'p0', label: 'P0 · 阻塞/紧急' },
                { key: 'p1', label: 'P1 · 核心迭代' },
                { key: 'p2', label: 'P2 · 优化体验' },
              ]
            ).map(p => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {endpoints.length > 0 && (
        <div>
          <label className="block text-[11px] font-medium text-stone-500 mb-1.5">
            所属产品端（可多选）
          </label>
          <div className="flex flex-wrap gap-1.5">
            {endpoints.map(ep => {
              const checked = endpointIds.includes(ep.id);
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() =>
                    onEndpointIds(endpointIds.includes(ep.id) ? endpointIds.filter(id => id !== ep.id) : [...endpointIds, ep.id])
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition cursor-pointer ${
                    checked
                      ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                      : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                  }`}
                >
                  <span>{checked ? '✓' : '+'}</span>
                  <span>{ep.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <label className="flex items-center justify-between gap-2 pt-2.5 border-t border-stone-100 cursor-pointer select-none">
        <div>
          <div className="text-xs font-medium text-stone-800">置顶该需求</div>
          <div className="text-[10.5px] text-stone-400">置顶后优先排在列表最前面</div>
        </div>
        <input
          type="checkbox"
          checked={pinned}
          onChange={e => onPinned(e.target.checked)}
          className="h-4 w-4 rounded border-stone-300 accent-[#d95d39]"
        />
      </label>
    </div>
  );
}
