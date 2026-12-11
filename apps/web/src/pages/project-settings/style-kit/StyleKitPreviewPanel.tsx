import { useState } from 'react';
import { AtomicControlGallery } from '../../../components/AtomicControlGallery';
import type { EndpointDesignTokens } from '../../../lib/api';
import { ComponentSandboxPreview } from './ComponentSandboxPreview';

interface StyleKitPreviewPanelProps {
  endpointName: string;
  endpointKind: string;
  tokens: EndpointDesignTokens;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function StyleKitPreviewPanel({
  endpointName,
  endpointKind,
  tokens: t,
  onNotify,
}: StyleKitPreviewPanelProps) {
  const [previewMode, setPreviewMode] = useState<'controls' | 'sandbox'>('controls');

  return (
    <div className="xl:col-span-7 rounded-2xl border border-stone-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-3 bg-stone-50/70">
        <div className="text-xs font-bold text-stone-800">
          端级控件库与实时预览 · {endpointName}
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-stone-200/70 p-0.5">
          <button
            type="button"
            onClick={() => setPreviewMode('controls')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
              previewMode === 'controls'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            原子控件库 (18 类)
          </button>
          <button
            type="button"
            onClick={() => setPreviewMode('sandbox')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
              previewMode === 'sandbox'
                ? 'bg-white text-stone-900 shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            表单/表格沙盒
          </button>
        </div>
      </div>

      {previewMode === 'controls' ? (
        <div className="p-4">
          <AtomicControlGallery
            palette={{
              primary: t.primary,
              primarySoft: t.primarySoft,
              onPrimary: String(t.onPrimary ?? '#ffffff'),
              bg: t.bg,
              cardBg: t.cardBg,
              headerBg: typeof t.headerBg === 'string' ? t.headerBg : undefined,
              border: t.border,
              textPrimary: t.textPrimary,
              textSecondary: t.textSecondary,
              success: t.success,
              successSoft: typeof t.successSoft === 'string' ? t.successSoft : undefined,
              warning: t.warning,
              warningSoft: typeof t.warningSoft === 'string' ? t.warningSoft : undefined,
              danger: t.danger,
              dangerSoft: typeof t.dangerSoft === 'string' ? t.dangerSoft : undefined,
              radius: t.radius,
            }}
            endpointKind={endpointKind}
            endpointName={endpointName}
            onNotify={onNotify}
          />
        </div>
      ) : (
        <ComponentSandboxPreview tokens={t} />
      )}
    </div>
  );
}
