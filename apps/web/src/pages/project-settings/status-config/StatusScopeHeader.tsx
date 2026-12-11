import { Copy, Plus, RotateCcw, Save } from 'lucide-react';
import type { ProjectStatusConfigs, StatusScope } from '@persim/shared';
import { Button } from '../../../components/ui/Button';
import { SCOPE_META } from '../status-config-presets';

interface StatusScopeHeaderProps {
  canEdit: boolean;
  activeScope: StatusScope;
  configs: ProjectStatusConfigs;
  saving: boolean;
  isDirty: boolean;
  onSelectScope: (scope: StatusScope) => void;
  onSyncPageFromRequirement: () => void;
  onResetScopeDefault: () => void;
  onAddCustomStatus: () => void;
  onSaveAll: () => void;
}

export function StatusScopeHeader({
  canEdit,
  activeScope,
  configs,
  saving,
  isDirty,
  onSelectScope,
  onSyncPageFromRequirement,
  onResetScopeDefault,
  onAddCustomStatus,
  onSaveAll,
}: StatusScopeHeaderProps) {
  const activeScopeMeta = SCOPE_META.find(s => s.id === activeScope)!;

  return (
    <div className="rounded-2xl border border-line bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-stone-900">
            项目自定义状态与视觉样式引擎
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            按项目独立定制「版本 / 需求 / 页面」三套流转状态、胶囊配色、符号图标与排序，保存后评审站实时同步渲染。
          </p>
        </div>

        <fieldset disabled={!canEdit} className="flex flex-wrap items-center gap-2">
          {activeScope === 'page' && (
            <Button onClick={onSyncPageFromRequirement}>
              <Copy className="w-3.5 h-3.5 text-brand" />
              <span>同步复用需求状态配置</span>
            </Button>
          )}
          <Button icon={RotateCcw} disabled={saving} onClick={onResetScopeDefault}>
            <span>恢复系统默认</span>
          </Button>
          <Button variant="soft" icon={Plus} onClick={onAddCustomStatus}>
            <span>新增自定义状态</span>
          </Button>
          <Button
            variant="primary"
            icon={Save}
            loading={saving}
            disabled={saving}
            onClick={onSaveAll}
          >
            <span>{isDirty ? '保存修改 *' : '保存状态配置'}</span>
          </Button>
        </fieldset>
      </div>

      {/* 3 Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3.5">
        {SCOPE_META.map(sc => {
          const active = activeScope === sc.id;
          const totalCount = configs[sc.id].length;
          const enabledCount = configs[sc.id].filter(x => x.enabled !== false).length;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => onSelectScope(sc.id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                active
                  ? 'border-brand bg-brand-soft text-brand-ink'
                  : 'border-stone-200 bg-canvas/60 text-stone-600 hover:bg-stone-100'
              }`}
            >
              <span>{sc.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10.5px] ${
                  active ? 'bg-white text-brand-ink' : 'bg-white text-stone-500'
                }`}
              >
                {enabledCount}/{totalCount}
              </span>
            </button>
          );
        })}
        <span className="text-[11px] text-stone-500 ml-1">{activeScopeMeta.desc}</span>
        {isDirty && <span className="text-xs text-amber-700">保存当前修改后可批量迁移或修改编码。</span>}
      </div>
    </div>
  );
}
