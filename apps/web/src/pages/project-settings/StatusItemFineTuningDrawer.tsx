import type { StatusItemConfig } from '@persim/shared';
import { Collapse } from '../../components/ui/motion';
import { Button } from '../../components/ui/Button';

export interface StatusItemFineTuningDrawerProps {
  open: boolean;
  disabled: boolean;
  item: StatusItemConfig;
  isBuiltin: boolean;
  isSavedKey: boolean;
  usageCount: number;
  isDirty: boolean;
  saving: boolean;
  memberRoles: Array<{ key: string; label: string }>;
  onPatch: (patch: Partial<StatusItemConfig>) => void;
  onRenameKey: (key: string) => void;
}

export function StatusItemFineTuningDrawer({
  open,
  disabled,
  item,
  isBuiltin,
  isSavedKey,
  usageCount,
  isDirty,
  saving,
  memberRoles,
  onPatch,
  onRenameKey,
}: StatusItemFineTuningDrawerProps) {
  return (
    <Collapse open={open} lazy>
      <div className="mt-2 rounded-xl border border-stone-200 bg-canvas/70 p-3.5 space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              背景色
            </label>
            <div className="flex items-center gap-1.5">
              <input
                disabled={disabled}
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(item.bgColor) ? item.bgColor : '#edf1f4'}
                onChange={e => onPatch({ bgColor: e.target.value })}
                className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
              />
              <input
                disabled={disabled}
                type="text"
                value={item.bgColor}
                onChange={e => onPatch({ bgColor: e.target.value })}
                className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              文字色
            </label>
            <div className="flex items-center gap-1.5">
              <input
                disabled={disabled}
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(item.textColor) ? item.textColor : '#52606b'}
                onChange={e => onPatch({ textColor: e.target.value })}
                className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
              />
              <input
                disabled={disabled}
                type="text"
                value={item.textColor}
                onChange={e => onPatch({ textColor: e.target.value })}
                className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              边框色
            </label>
            <div className="flex items-center gap-1.5">
              <input
                disabled={disabled}
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(item.borderColor) ? item.borderColor : '#cbd4dc'}
                onChange={e => onPatch({ borderColor: e.target.value })}
                className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
              />
              <input
                disabled={disabled}
                type="text"
                value={item.borderColor}
                onChange={e => onPatch({ borderColor: e.target.value })}
                className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              进度条色
            </label>
            <div className="flex items-center gap-1.5">
              <input
                disabled={disabled}
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(item.barColor) ? item.barColor : '#64748b'}
                onChange={e => onPatch({ barColor: e.target.value })}
                className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
              />
              <input
                disabled={disabled}
                type="text"
                value={item.barColor}
                onChange={e => onPatch({ barColor: e.target.value })}
                className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">
              深色栏文字
            </label>
            <div className="flex items-center gap-1.5">
              <input
                disabled={disabled}
                type="color"
                value={
                  item.darkTextColor && /^#[0-9a-fA-F]{6}$/.test(item.darkTextColor)
                    ? item.darkTextColor
                    : '#c3ced8'
                }
                onChange={e => onPatch({ darkTextColor: e.target.value })}
                className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
              />
              <input
                disabled={disabled}
                type="text"
                value={item.darkTextColor ?? ''}
                onChange={e => onPatch({ darkTextColor: e.target.value })}
                className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
              />
            </div>
          </div>
        </div>

        {/* Visual Flags */}
        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-stone-200/80 text-xs">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              disabled={disabled}
              type="checkbox"
              checked={Boolean(item.isFilled)}
              onChange={e => {
                const nextFilled = e.target.checked;
                onPatch({
                  isFilled: nextFilled,
                  ...(nextFilled
                    ? { textColor: '#ffffff', bgColor: item.barColor || item.bgColor, borderColor: item.barColor || item.bgColor }
                    : {}),
                });
              }}
              className="rounded border-stone-300 text-brand focus:ring-brand"
            />
            <span className="font-medium text-stone-700">
              实心高亮样式（关闭则为柔和浅底）
            </span>
          </label>

          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              disabled={disabled}
              type="checkbox"
              checked={Boolean(item.isStrikethrough)}
              onChange={e => onPatch({ isStrikethrough: e.target.checked })}
              className="rounded border-stone-300 text-brand focus:ring-brand"
            />
            <span className="font-medium text-stone-700">
              删除线样式（废弃/取消态）
            </span>
          </label>

          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              disabled={disabled}
              type="checkbox"
              checked={Boolean(item.separatorBefore)}
              onChange={e => onPatch({ separatorBefore: e.target.checked })}
              className="rounded border-stone-300 text-brand focus:ring-brand"
            />
            <span className="font-medium text-stone-700">
              上方显示分组分隔线
            </span>
          </label>
        </div>

        {!isBuiltin && isSavedKey && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-stone-500">
            <span>修改状态编码会同时迁移所有处于该状态的数据（{usageCount} 条）。</span>
            <Button
              disabled={disabled || isDirty || saving}
              title={isDirty ? '请先保存当前修改' : undefined}
              onClick={() => onRenameKey(item.key)}
            >
              修改编码
            </Button>
          </div>
        )}

        {memberRoles.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-semibold text-stone-600">
              可设置该状态的角色（不勾选 = 所有有改状态权限的角色；管理员始终可用）
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1.5">
              {memberRoles.map(role => {
                const checked = (item.allowedRoles ?? []).includes(role.key);
                return (
                  <label key={role.key} className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11.5px]">
                    <input
                      disabled={disabled}
                      type="checkbox"
                      checked={checked}
                      onChange={e => {
                        const current = item.allowedRoles ?? [];
                        const next = e.target.checked
                          ? [...current, role.key]
                          : current.filter(k => k !== role.key);
                        onPatch({ allowedRoles: next.length > 0 ? next : undefined });
                      }}
                      className="rounded border-stone-300 text-brand focus:ring-brand"
                    />
                    <span className="text-stone-700">{role.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Collapse>
  );
}
