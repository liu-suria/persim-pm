import { useState } from 'react';
import { AtomicControlGallery } from './AtomicControlGallery';

const DEMO_PALETTES = [
  { name: '国美红', primary: '#c8161d', primarySoft: '#fff5f5' },
  { name: '暖橙', primary: '#f58212', primarySoft: '#fff7ed' },
  { name: '科技蓝', primary: '#2563eb', primarySoft: '#eff6ff' },
  { name: '履约绿', primary: '#059669', primarySoft: '#ecfdf5' },
] as const;

const ENDPOINT_KINDS = [
  ['miniprogram', '小程序（含胶囊避让）'],
  ['mobile', '移动端 APP'],
  ['h5', 'H5 活动页'],
  ['desktop', 'PC 管理后台'],
] as const;

export function PrototypeTemplatesTab({
  onNotify,
}: {
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [demoPalette, setDemoPalette] = useState<(typeof DEMO_PALETTES)[number]>(DEMO_PALETTES[0]);
  const [demoEndpointKind, setDemoEndpointKind] = useState<'miniprogram' | 'mobile' | 'h5' | 'desktop'>('miniprogram');

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-brand-border bg-brand-soft/60 px-4 py-3 text-xs text-[#9A3412] leading-relaxed">
        <strong>端级原子控件库（移动端 + PC 管理后台共 14 类标准控件）：</strong>
        基于「规则约束 + 原子控件库」架构（<code>data-ctrl</code>），所有控件规范与样式已在端级固化，配色由各端主题锁定注入。在「产品端与视觉 → 视觉风格套件」调整端主色即可实时联动全端。
      </div>

      <div className="rounded-2xl border border-line bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-stone-700">预览端型：</span>
          {ENDPOINT_KINDS.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              onClick={() => setDemoEndpointKind(kind)}
              className={`px-2.5 py-1 rounded-full border text-xs font-medium transition ${
                demoEndpointKind === kind
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'bg-white text-stone-600 border-line hover:bg-canvas'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-stone-700">端配色试色：</span>
          {DEMO_PALETTES.map((c) => (
            <button
              key={c.primary}
              type="button"
              onClick={() => setDemoPalette(c)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition ${
                demoPalette.primary === c.primary
                  ? 'border-stone-900 bg-stone-100 text-stone-900'
                  : 'border-line bg-white text-stone-600 hover:bg-canvas'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.primary }} />
              <span>{c.name}</span>
            </button>
          ))}
        </div>
      </div>

      <AtomicControlGallery
        palette={{
          primary: demoPalette.primary,
          primarySoft: demoPalette.primarySoft,
        }}
        endpointKind={demoEndpointKind}
        onNotify={onNotify}
      />
    </div>
  );
}
