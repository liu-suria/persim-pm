import type { StatusItemConfig } from '@persim/shared';
import { Button } from '../../../components/ui/Button';

interface OrphanUsageEntry {
  key: string;
  count: number;
  configured: boolean;
  enabled: boolean;
}

interface OrphanStatusMigrationCardProps {
  canEdit: boolean;
  orphanUsage: OrphanUsageEntry[];
  enabledItems: StatusItemConfig[];
  migrateTargets: Record<string, string>;
  migratingKey: string | null;
  isDirty: boolean;
  onChangeTarget: (fromKey: string, targetKey: string) => void;
  onMigrate: (fromKey: string) => void;
}

export function OrphanStatusMigrationCard({
  canEdit,
  orphanUsage,
  enabledItems,
  migrateTargets,
  migratingKey,
  isDirty,
  onChangeTarget,
  onMigrate,
}: OrphanStatusMigrationCardProps) {
  if (orphanUsage.length === 0) return null;

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
      <div className="text-[12px] font-semibold text-amber-900">存量状态迁移</div>
      <p className="text-[11px] text-amber-800">
        以下状态已删除或停用，但仍有数据处于该状态（显示为兜底灰色徽标）。可一键迁移到当前启用的状态。
      </p>
      {orphanUsage.map(u => (
        <div key={u.key} className="flex flex-wrap items-center gap-2 text-[12px]">
          <code className="rounded bg-white px-1.5 py-0.5 border border-amber-200">{u.key}</code>
          <span className="text-amber-900">{u.count} 条</span>
          <span className="text-amber-700">→</span>
          <select
            disabled={!canEdit}
            value={migrateTargets[u.key] ?? ''}
            onChange={e => onChangeTarget(u.key, e.target.value)}
            className="rounded-lg border border-amber-200 bg-white px-2 py-1"
          >
            <option value="">默认状态</option>
            {enabledItems.map(it => (
              <option key={it.key} value={it.key}>
                {it.label}（{it.key}）
              </option>
            ))}
          </select>
          <Button
            variant="warning"
            disabled={!canEdit || migratingKey !== null || isDirty}
            title={isDirty ? '请先保存当前配置' : undefined}
            onClick={() => onMigrate(u.key)}
          >
            {migratingKey === u.key ? '迁移中…' : '批量迁移'}
          </Button>
        </div>
      ))}
    </div>
  );
}
