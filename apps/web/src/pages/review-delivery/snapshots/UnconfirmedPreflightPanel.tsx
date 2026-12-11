import { useMemo, useState } from 'react';
import { Check, CheckCheck, ChevronDown, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import type { UnconfirmedReleaseItem } from '@persim/shared';
import { Button } from '../../../components/ui/Button';

interface UnconfirmedPreflightPanelProps {
  unconfirmed: UnconfirmedReleaseItem[] | null;
  preflightLoading: boolean;
  showUnconfirmed: boolean;
  onToggleShowUnconfirmed: () => void;
  confirmingScope: string | null;
  refreezing: boolean;
  creating: boolean;
  onConfirmPending: (
    scope: 'all' | 'requirement',
    count: number,
    requirementId?: string,
    label?: string
  ) => void;
  onRefreezeChanged: () => void;
}

export function UnconfirmedPreflightPanel({
  unconfirmed,
  preflightLoading,
  showUnconfirmed,
  onToggleShowUnconfirmed,
  confirmingScope,
  refreezing,
  creating,
  onConfirmPending,
  onRefreezeChanged,
}: UnconfirmedPreflightPanelProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const draftChangedCount = useMemo(
    () => (unconfirmed ?? []).filter(item => item.reason === 'draft_changed').length,
    [unconfirmed]
  );

  const confirmableTotal = useMemo(
    () => (unconfirmed ?? []).filter(item => item.reason !== 'draft_unverifiable').length,
    [unconfirmed]
  );

  const unconfirmedGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        requirementId: string | null;
        code: string;
        title: string;
        items: UnconfirmedReleaseItem[];
        confirmableCount: number;
      }
    >();
    for (const item of unconfirmed ?? []) {
      const reqId = item.requirementId || (item.type === 'requirement' ? item.id : null);
      const key = reqId || '__unassigned__';
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          requirementId: reqId,
          code: item.requirementCode || (item.type === 'requirement' ? item.code : ''),
          title: item.requirementTitle || (item.type === 'requirement' ? item.title : '未归属需求页面'),
          items: [],
          confirmableCount: 0,
        };
        map.set(key, group);
      }
      group.items.push(item);
      if (item.reason !== 'draft_unverifiable') {
        group.confirmableCount += 1;
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (!a.requirementId && b.requirementId) return 1;
      if (a.requirementId && !b.requirementId) return -1;
      return b.code.localeCompare(a.code, 'zh-CN', { numeric: true });
    });
  }, [unconfirmed]);

  if (preflightLoading && !unconfirmed) {
    return (
      <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-500 flex items-center gap-2">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-400" />
        <span>正在后台检查未定稿内容…</span>
      </div>
    );
  }

  if (!unconfirmed || unconfirmed.length === 0) return null;

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          有 <b>{unconfirmed.length}</b> 项还没定稿或定稿后又改过（涉及 <b>{unconfirmedGroups.length}</b> 个需求），不会进入本次发布。客户只看到已定稿的内容。
        </span>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {confirmableTotal > 0 && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              icon={CheckCheck}
              loading={confirmingScope === 'all'}
              disabled={Boolean(confirmingScope) || refreezing || creating}
              onClick={() => onConfirmPending('all', confirmableTotal)}
            >
              <span>一键全部定稿（{confirmableTotal}）</span>
            </Button>
          )}
          {draftChangedCount > 0 && draftChangedCount < confirmableTotal && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              icon={RefreshCw}
              loading={refreezing}
              disabled={Boolean(confirmingScope) || refreezing || creating}
              onClick={onRefreezeChanged}
            >
              <span>仅重冻变更项（{draftChangedCount}）</span>
            </Button>
          )}
          <button
            type="button"
            onClick={onToggleShowUnconfirmed}
            className="font-semibold underline underline-offset-2 hover:text-amber-950"
          >
            {showUnconfirmed ? '收起按需求清单' : '按需求查看与定稿'}
          </button>
        </div>
      </div>
      {showUnconfirmed && (
        <div className="max-h-72 overflow-y-auto space-y-1.5 pt-1">
          {unconfirmedGroups.map(group => {
            const isExpanded = Boolean(expandedGroups[group.key]);
            const groupLabel = group.code ? `${group.code} ${group.title}` : group.title;
            return (
              <div key={group.key} className="rounded-lg border border-amber-200/80 bg-white/80 px-2.5 py-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedGroups(prev => ({ ...prev, [group.key]: !prev[group.key] }))}
                    className="flex items-center gap-1.5 text-left text-xs font-medium text-amber-950 hover:text-brand min-w-0"
                  >
                    {isExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-700" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-amber-700" />}
                    {group.code && <span className="font-mono text-[11px] font-semibold text-amber-800">{group.code}</span>}
                    <span className="truncate">{group.title}</span>
                    <span className="text-[11px] text-amber-700 shrink-0">（{group.items.length} 项）</span>
                  </button>
                  {group.requirementId && group.confirmableCount > 0 && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      icon={Check}
                      loading={confirmingScope === group.requirementId}
                      disabled={Boolean(confirmingScope) || refreezing || creating}
                      onClick={() => onConfirmPending('requirement', group.confirmableCount, group.requirementId!, groupLabel)}
                    >
                      <span>定稿本需求（{group.confirmableCount}）</span>
                    </Button>
                  )}
                </div>
                {isExpanded && (
                  <ul className="mt-1.5 pl-5 space-y-1 border-t border-amber-100 pt-1.5">
                    {group.items.map(item => (
                      <li key={`${item.type}:${item.id}`} className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono text-[11px] text-amber-800">{item.code}</span>
                        <span className="text-amber-950">{item.title}</span>
                        <span className="text-[11px] text-amber-700">
                          {item.type === 'page' ? '页面' : '需求'} ·{' '}
                          {item.reason === 'never_confirmed'
                            ? '从未定稿'
                            : item.reason === 'draft_changed' || item.reason === 'draft_unverifiable'
                              ? '定稿后又有修改'
                              : '定稿版本无法还原，需重新定稿'}
                          {item.detail ? (
                            <span className="ml-1 text-amber-600/90">（{item.detail}）</span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[11px] text-amber-700">可点击「按需求查看与定稿」逐个需求整包定稿，或直接「一键全部定稿」将历史与本次内容一并定稿。</p>
    </div>
  );
}
