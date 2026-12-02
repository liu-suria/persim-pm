import React, { useEffect, useState } from 'react';
import { BookMarked, X } from 'lucide-react';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import type { ReviewSpecialSpec } from './types';

export const SpecialSpecsModal: React.FC<{
  open: boolean;
  projectName: string;
  specs: ReviewSpecialSpec[];
  onClose: () => void;
}> = ({ open, projectName, specs, onClose }) => {
  const [selectedKey, setSelectedKey] = useState<string>(specs[0]?.key ?? '');

  useEffect(() => {
    if (open && specs.length > 0 && !specs.some(s => s.key === selectedKey)) {
      setSelectedKey(specs[0].key);
    }
  }, [open, specs, selectedKey]);

  if (!open) return null;

  const active = specs.find(s => s.key === selectedKey) ?? specs[0] ?? null;

  return (
    <div
      className="ui-overlay ui-overlay-solo fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookMarked className="h-4 w-4 text-review-600" />
            <h2 className="text-sm font-bold text-slate-900">{projectName} · 全局专项规范</h2>
            <span className="rounded-full bg-review-100 px-2 py-0.5 text-[11px] font-semibold text-review-700">
              {specs.length} 项
            </span>
          </div>
          <button aria-label="关闭" title="关闭"
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {specs.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            暂未配置项目全局专项规范
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Category nav: a scrollable strip on phones, a left column from md up */}
            <aside className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/60 p-2 md:block md:w-[220px] md:space-y-1 md:overflow-y-auto md:border-b-0 md:border-r md:p-2.5">
              {specs.map(s => {
                const isActive = active?.key === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setSelectedKey(s.key)}
                    className={`shrink-0 rounded-xl px-3 py-2 text-left text-xs font-semibold transition cursor-pointer md:w-full ${
                      isActive
                        ? 'bg-review-600 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-200/60'
                    }`}
                  >
                    <div className="truncate">{s.label}</div>
                  </button>
                );
              })}
            </aside>

            {/* Right Markdown Content */}
            <div className="min-w-0 flex-1 overflow-y-auto p-6">
              {active && (
                <div>
                  <h3 className="text-base font-bold text-slate-900 pb-3 mb-4 border-b border-slate-100">
                    {active.label}
                  </h3>
                  <div className="prose prose-sm max-w-none text-slate-700 leading-relaxed">
                    <MarkdownRenderer content={active.markdown} />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
