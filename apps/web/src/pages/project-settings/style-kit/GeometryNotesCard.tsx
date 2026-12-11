import { useState } from 'react';
import { Code2 } from 'lucide-react';
import type { EndpointDesignTokens } from '../../../lib/api';

interface GeometryNotesCardProps {
  tokens: EndpointDesignTokens;
  componentNotes: string;
  customCss: string;
  onPatchToken: (patch: Record<string, unknown>) => void;
  onChangeComponentNotes: (value: string) => void;
  onChangeCustomCss: (value: string) => void;
}

export function GeometryNotesCard({
  tokens: t,
  componentNotes,
  customCss,
  onPatchToken,
  onChangeComponentNotes,
  onChangeCustomCss,
}: GeometryNotesCardProps) {
  const [showAdvancedCss, setShowAdvancedCss] = useState(false);

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
      <div className="text-xs font-bold text-stone-900">控件圆角、高度与列表密度</div>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <div className="mb-1 text-[11px] text-stone-500">圆角风格</div>
          <select
            value={t.radius}
            onChange={(e) => onPatchToken({ radius: e.target.value })}
            className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="4px">4px · 利落紧凑</option>
            <option value="6px">6px · 经典后台</option>
            <option value="8px">8px · 现代柔和</option>
            <option value="12px">12px · 亲和圆润</option>
          </select>
        </div>
        <div>
          <div className="mb-1 text-[11px] text-stone-500">按钮 / 输入框高度</div>
          <select
            value={t.controlHeight}
            onChange={(e) => onPatchToken({ controlHeight: e.target.value })}
            className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="30px">30px · 紧凑型</option>
            <option value="34px">34px · 标准型</option>
            <option value="38px">38px · 宽松/移动端</option>
          </select>
        </div>
        <div>
          <div className="mb-1 text-[11px] text-stone-500">列表 / 表格密度</div>
          <select
            value={t.tableDensity}
            onChange={(e) => onPatchToken({ tableDensity: e.target.value })}
            className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="compact">紧凑（高信息密度）</option>
            <option value="normal">标准（均衡留白）</option>
            <option value="comfortable">宽松（易点击阅读）</option>
          </select>
        </div>
        <div>
          <div className="mb-1 text-[11px] text-stone-500">卡片阴影</div>
          <select
            value={t.shadowStyle}
            onChange={(e) => onPatchToken({ shadowStyle: e.target.value })}
            className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="none">无阴影（纯描边）</option>
            <option value="subtle">轻阴影（推荐）</option>
            <option value="elevated">立体阴影（卡片感）</option>
          </select>
        </div>
      </div>

      <div className="pt-1">
        <label className="mb-1 block text-[11px] font-medium text-stone-600">
          本端专属组件约定（自动注入协作工单）
        </label>
        <textarea
          rows={2}
          value={componentNotes}
          onChange={(e) => onChangeComponentNotes(e.target.value)}
          placeholder="例如：所有金额统一右对齐保留两位小数；删除操作必须使用二次确认弹窗；列表操作列最多放 3 个按钮..."
          className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
        />
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowAdvancedCss((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 hover:text-stone-800"
        >
          <Code2 className="h-3.5 w-3.5" />
          {showAdvancedCss ? '收起高级自定义 CSS' : '展开高级自定义补充 CSS（可选）'}
        </button>
        {showAdvancedCss && (
          <textarea
            rows={4}
            value={customCss}
            onChange={(e) => onChangeCustomCss(e.target.value)}
            placeholder="/* 可补充本项目专属组件样式类，将自动注入本产品端所有页面 */"
            className="mt-2 w-full rounded-xl border border-stone-200 bg-stone-950 px-3 py-2 font-mono text-[11px] text-emerald-300 focus:outline-none"
          />
        )}
      </div>
    </div>
  );
}
