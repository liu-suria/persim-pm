import { useMemo, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import {
  STYLE_PRESETS,
  type StylePreset,
  type StylePresetCategory,
} from '@persim/shared';

const CATEGORY_TABS: ReadonlyArray<{ id: 'all' | StylePresetCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'saas', label: 'SaaS' },
  { id: 'fintech', label: '金融' },
  { id: 'consumer', label: '消费' },
  { id: 'content', label: '内容' },
  { id: 'enterprise', label: '政企' },
  { id: 'dark', label: '暗色' },
];

interface StylePresetPickerProps {
  activePresetId?: string;
  onApplyPreset: (preset: StylePreset) => void;
}

export function StylePresetPicker({
  activePresetId,
  onApplyPreset,
}: StylePresetPickerProps) {
  const [category, setCategory] = useState<'all' | StylePresetCategory>('all');

  const visiblePresets = useMemo(
    () =>
      category === 'all'
        ? STYLE_PRESETS
        : STYLE_PRESETS.filter(preset => preset.category === category),
    [category]
  );

  return (
    <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
          <Sparkles className="h-3.5 w-3.5 text-brand" />
          <span>整站风格预设</span>
        </div>
        <span className="rounded-full bg-wash px-2 py-0.5 text-[10px] font-medium text-ink-muted">
          {STYLE_PRESETS.length} 套 · 自动重算 AA 对比度
        </span>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="风格预设分类">
        {CATEGORY_TABS.map(tab => {
          const active = category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setCategory(tab.id)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                active
                  ? 'border-brand bg-brand-soft text-brand-ink'
                  : 'border-line bg-wash text-ink-secondary hover:bg-white hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Swatch Card Grid */}
      <div className="grid max-h-[380px] grid-cols-1 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-2">
        {visiblePresets.map(preset => {
          const isSelected = activePresetId === preset.id;
          const swatches = [
            { key: 'primary', label: '主色', color: preset.baseTokens.primary },
            { key: 'navBg', label: '导航背景', color: preset.baseTokens.navBg },
            { key: 'bg', label: '页面底色', color: preset.baseTokens.bg },
            { key: 'cardBg', label: '卡片底色', color: preset.baseTokens.cardBg },
          ];
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyPreset(preset)}
              className={`group flex flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                isSelected
                  ? 'border-brand bg-brand-soft/60'
                  : 'border-line bg-wash/60 hover:border-line-strong hover:bg-white'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-semibold text-ink">
                    {preset.name}
                  </span>
                  <span
                    className="flex shrink-0 items-center -space-x-1"
                    aria-label="主色/导航/页面底色/卡片底色"
                  >
                    {swatches.map(s => (
                      <span
                        key={s.key}
                        title={`${s.label}: ${s.color}`}
                        className="h-3.5 w-3.5 rounded-full border border-black/15 shadow-2xs"
                        style={{ backgroundColor: s.color }}
                      />
                    ))}
                  </span>
                </div>
                <p className="line-clamp-2 text-[11px] leading-relaxed text-ink-secondary">
                  {preset.tagline}
                </p>
                <p
                  className="line-clamp-1 text-[10px] text-ink-muted"
                  title={preset.bestFor}
                >
                  适用：{preset.bestFor}
                </p>
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/70 pt-1.5">
                <span className="truncate text-[10px] text-ink-muted">
                  {preset.categoryZh}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                    isSelected
                      ? 'bg-brand text-white'
                      : 'bg-white text-brand-ink ring-1 ring-line group-hover:bg-brand-soft'
                  }`}
                >
                  {isSelected && <Check className="h-2.5 w-2.5" />}
                  {isSelected ? '已套用' : '一键套用'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
