import { ArrowDown, ArrowUp, Check, ChevronDown, Lock, Sliders, Trash2 } from 'lucide-react';
import type { StatusItemConfig, StatusScope } from '@persim/shared';
import { Button } from '../../../components/ui/Button';
import { StatusItemFineTuningDrawer } from '../StatusItemFineTuningDrawer';
import {
  PRESET_PALETTES,
  QUICK_MARKS,
  type ColorPalettePreset,
} from '../status-config-presets';

interface StatusRowCardProps {
  activeScope: StatusScope;
  item: StatusItemConfig;
  idx: number;
  totalCount: number;
  canEdit: boolean;
  isBuiltin: boolean;
  isSavedKey: boolean;
  usageCount: number;
  isDirty: boolean;
  saving: boolean;
  isExpanded: boolean;
  isMarkPickerOpen: boolean;
  memberRoles: Array<{ key: string; label: string }>;
  onMoveRow: (index: number, dir: -1 | 1) => void;
  onToggleEnabled: (index: number) => void;
  onSetDefault: (index: number) => void;
  onToggleMarkPicker: (index: number) => void;
  onCloseMarkPicker: () => void;
  onToggleExpanded: (index: number) => void;
  onPatchItem: (index: number, patch: Partial<StatusItemConfig>) => void;
  onApplyPalette: (index: number, palette: ColorPalettePreset) => void;
  onDeleteRow: (index: number) => void;
  onRenameKey: (key: string) => void;
}

export function StatusRowCard({
  activeScope,
  item,
  idx,
  totalCount,
  canEdit,
  isBuiltin,
  isSavedKey,
  usageCount,
  isDirty,
  saving,
  isExpanded,
  isMarkPickerOpen,
  memberRoles,
  onMoveRow,
  onToggleEnabled,
  onSetDefault,
  onToggleMarkPicker,
  onCloseMarkPicker,
  onToggleExpanded,
  onPatchItem,
  onApplyPalette,
  onDeleteRow,
  onRenameKey,
}: StatusRowCardProps) {
  const isEnabled = item.enabled !== false;

  return (
    <div
      className={`rounded-2xl border bg-white transition ${
        !isEnabled
          ? 'border-stone-200 bg-stone-50/70 opacity-65'
          : item.isDefault
            ? 'border-brand/50 shadow-2xs'
            : 'border-line'
      }`}
    >
      {item.separatorBefore && (
        <div className="px-4 py-1 bg-amber-50/60 border-b border-dashed border-amber-200 text-[10.5px] font-medium text-amber-800 rounded-t-2xl">
          ── 分组分隔线（菜单中在此状态上方显示虚线分隔） ──
        </div>
      )}

      <div className="p-3.5 sm:p-4 space-y-3">
        {/* Main Row Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Reorder Up/Down */}
          <div className="inline-flex flex-col rounded-lg border border-stone-200 bg-canvas overflow-hidden shrink-0">
            <button
              aria-label="上移"
              type="button"
              disabled={!canEdit || idx === 0}
              onClick={() => onMoveRow(idx, -1)}
              title="上移"
              className="px-1.5 py-0.5 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-30"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              aria-label="下移"
              type="button"
              disabled={!canEdit || idx === totalCount - 1}
              onClick={() => onMoveRow(idx, 1)}
              title="下移"
              className="px-1.5 py-0.5 border-t border-stone-200 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-30"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </div>

          {/* Enable / Disable Toggle */}
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none shrink-0">
            <input
              disabled={!canEdit}
              type="checkbox"
              checked={isEnabled}
              onChange={() => onToggleEnabled(idx)}
              className="rounded border-stone-300 text-brand focus:ring-brand"
            />
            <span className="text-[11px] font-semibold text-stone-600">启用</span>
          </label>

          {/* Default Radio */}
          <label
            className="inline-flex items-center gap-1 cursor-pointer select-none rounded-lg border border-stone-200 bg-canvas px-2 py-1 shrink-0"
            title="新建版本/需求/页面时的默认初始状态"
          >
            <input
              disabled={!canEdit}
              type="radio"
              name={`default-status-${activeScope}`}
              checked={Boolean(item.isDefault)}
              onChange={() => onSetDefault(idx)}
              className="border-stone-300 text-brand focus:ring-brand"
            />
            <span className="text-[11px] font-semibold text-stone-700">默认初始态</span>
          </label>

          {usageCount > 0 && (
            <span
              className="inline-flex items-center rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10.5px] font-medium text-sky-800 shrink-0"
              title="当前处于该状态的数据条数"
            >
              {usageCount} 条在用
            </span>
          )}
          {item.allowedRoles && item.allowedRoles.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10.5px] font-medium text-violet-800 shrink-0">
              <Lock className="w-3 h-3" />
              限 {item.allowedRoles.length} 个角色
            </span>
          )}

          {/* Symbol Mark Picker */}
          <div className="relative shrink-0">
            <Button
              disabled={!canEdit}
              onClick={() => onToggleMarkPicker(idx)}
              title="点击选择符号图标"
            >
              <span className="text-sm leading-none">{item.mark || '○'}</span>
              <ChevronDown className="w-3 h-3 text-stone-400" />
            </Button>

            {isMarkPickerOpen && (
              <div className="ui-pop origin-top-left absolute left-0 top-full mt-1.5 z-30 w-60 rounded-xl border border-line bg-white p-2.5 shadow-xl space-y-2">
                <div className="text-[11px] font-semibold text-stone-500">快捷选择符号图标</div>
                <div className="grid grid-cols-5 gap-1">
                  {QUICK_MARKS.map(mk => (
                    <button
                      key={mk}
                      type="button"
                      onClick={() => {
                        onPatchItem(idx, { mark: mk });
                        onCloseMarkPicker();
                      }}
                      className={`h-8 rounded-lg border text-sm font-bold transition ${
                        item.mark === mk
                          ? 'border-brand bg-brand-soft text-brand-ink'
                          : 'border-stone-200 bg-white hover:bg-stone-50 text-stone-800'
                      }`}
                    >
                      {mk}
                    </button>
                  ))}
                </div>
                <div className="pt-1 border-t border-stone-100">
                  <input
                    disabled={!canEdit}
                    type="text"
                    value={item.mark ?? ''}
                    maxLength={4}
                    onChange={e => onPatchItem(idx, { mark: e.target.value })}
                    placeholder="自定义符号（如 ★）"
                    className="w-full rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-800 focus:border-brand focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Label Input */}
          <div className="flex items-center gap-1.5">
            <input
              disabled={!canEdit}
              type="text"
              value={item.label}
              onChange={e => onPatchItem(idx, { label: e.target.value })}
              placeholder="状态名称（如：UI走查中）"
              className="w-32 sm:w-36 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-900 focus:border-brand focus:outline-none"
            />
            <input
              disabled={!canEdit}
              type="text"
              value={item.shortLabel ?? ''}
              onChange={e => onPatchItem(idx, { shortLabel: e.target.value })}
              placeholder="简写（可选）"
              title="窄屏简写名称"
              className="w-24 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 focus:border-brand focus:outline-none"
            />
          </div>

          {/* Key Input */}
          <div className="relative flex items-center">
            {isBuiltin ? (
              <span
                title="系统内置状态编码已锁定，保证历史数据与跨端协同兼容；可自由修改中文名称、图标和颜色，或取消勾选「启用」隐藏此状态"
                className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-100 px-2.5 py-1.5 font-mono text-[11px] text-stone-500"
              >
                <Lock className="w-3 h-3 text-stone-400" />
                <span>{item.key}</span>
              </span>
            ) : (
              <input
                disabled={!canEdit}
                type="text"
                value={item.key}
                onChange={e =>
                  onPatchItem(idx, {
                    key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                  })
                }
                placeholder="状态编码（如 ui_walkthrough）"
                title="状态英文编码（仅限字母、数字、下划线或连字符）"
                className="w-36 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-stone-800 focus:border-brand focus:outline-none"
              />
            )}
          </div>

          {/* Live Single Row Pill Preview */}
          <div className="ml-auto flex items-center gap-2">
            <span
              style={{
                backgroundColor: item.bgColor,
                color: item.textColor,
                borderColor: item.borderColor,
              }}
              className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-xs font-semibold leading-none ${
                item.isStrikethrough ? 'border-dashed line-through' : ''
              }`}
            >
              <span className="font-bold">{item.mark || '○'}</span>
              <span>{item.label || item.key}</span>
            </span>

            <button
              type="button"
              onClick={() => onToggleExpanded(idx)}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                isExpanded
                  ? 'border-brand bg-brand-soft text-brand-ink'
                  : 'border-stone-200 bg-white text-stone-600 hover:bg-canvas'
              }`}
            >
              <Sliders className="w-3 h-3" />
              <span>微调</span>
              <ChevronDown data-open={isExpanded} className="ui-chevron ui-chevron-down w-3 h-3" />
            </button>

            {totalCount > 1 && (
              <Button
                variant="danger"
                icon={Trash2}
                iconOnly
                disabled={!canEdit}
                onClick={() => onDeleteRow(idx)}
                title="移除此状态项"
              />
            )}
          </div>
        </div>

        {/* 12 Curated Color Palettes Strip */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-medium text-stone-400 mr-1">快捷配色：</span>
          {PRESET_PALETTES.map(pal => {
            const selected =
              item.bgColor.toLowerCase() === pal.bgColor.toLowerCase() &&
              item.textColor.toLowerCase() === pal.textColor.toLowerCase();
            return (
              <button
                key={pal.id}
                type="button"
                disabled={!canEdit}
                onClick={() => onApplyPalette(idx, pal)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                  selected
                    ? 'border-stone-900 bg-stone-900 text-white shadow-2xs'
                    : 'border-stone-200 bg-canvas/70 text-stone-700 hover:bg-stone-100'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                  style={{ backgroundColor: pal.swatch }}
                />
                <span>{pal.name}</span>
                {selected && <Check className="w-2.5 h-2.5" />}
              </button>
            );
          })}
        </div>

        {/* Expandable Fine-Tuning Drawer */}
        <StatusItemFineTuningDrawer
          open={isExpanded}
          disabled={!canEdit}
          item={item}
          isBuiltin={isBuiltin}
          isSavedKey={isSavedKey}
          usageCount={usageCount}
          isDirty={isDirty}
          saving={saving}
          memberRoles={memberRoles}
          onPatch={patch => onPatchItem(idx, patch)}
          onRenameKey={onRenameKey}
        />
      </div>
    </div>
  );
}
