import React from 'react';
import { Check, Copy, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import type { EdgeStateItem, FieldConstraintItem } from '../lib/page-spec-sections';

export const FieldConstraintsCard: React.FC<{
  items: FieldConstraintItem[];
  copiedKey: string | null;
  onCopy: (text: string, key: string) => void;
}> = ({ items, copiedKey, onCopy }) => {
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl border border-slate-200/90 bg-white p-3 shadow-2xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-600" />
          <span className="text-xs font-bold text-slate-800">字段约束与输入规则</span>
          <span className="rounded-full bg-indigo-50 px-1.5 py-0 font-mono text-[10px] font-semibold text-indigo-600">
            {items.length}
          </span>
        </div>
        {items.length > 1 && (
          <button
            type="button"
            onClick={() =>
              onCopy(
                items
                  .map(f => `${f.field}（${f.required === 'required' ? '必填' : f.required === 'optional' ? '选填' : '规则'}）：${f.rule}`)
                  .join('\n'),
                'fields-all'
              )
            }
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 transition cursor-pointer"
          >
            {copiedKey === 'fields-all' ? (
              <>
                <Check className="h-2.5 w-2.5 text-emerald-600" />
                <span className="text-emerald-700">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-2.5 w-2.5" />
                <span>复制全部</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className="divide-y divide-slate-100 rounded-lg border border-slate-100 bg-slate-50/40">
        {items.map((it, idx) => {
          const key = `field-${idx}`;
          const reqLabel = it.required === 'required' ? '必填' : it.required === 'optional' ? '选填' : '规则';
          const reqCls =
            it.required === 'required'
              ? 'border-rose-200/80 bg-rose-50 text-rose-600'
              : it.required === 'optional'
                ? 'border-slate-200/80 bg-slate-100 text-slate-500'
                : 'border-indigo-200/80 bg-indigo-50 text-indigo-600';
          return (
            <div
              key={idx}
              className="group flex items-start justify-between gap-2 px-2.5 py-2 transition hover:bg-white"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11.5px] font-semibold text-slate-800">{it.field}</span>
                  <span className={`inline-flex items-center rounded border px-1 py-0 text-[9.5px] font-semibold leading-3.5 ${reqCls}`}>
                    {reqLabel}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] leading-[1.45] text-slate-600">{it.rule}</div>
              </div>
              <button
                type="button"
                onClick={() => onCopy(`${it.field}（${reqLabel}）：${it.rule}`, key)}
                className="mt-0.5 inline-flex shrink-0 items-center rounded border border-transparent p-1 text-slate-400 opacity-0 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 group-hover:opacity-100 cursor-pointer"
                title="复制该字段规则"
              >
                {copiedKey === key ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export const EdgeStatesCard: React.FC<{
  items: EdgeStateItem[];
  copiedKey: string | null;
  onCopy: (text: string, key: string) => void;
}> = ({ items, copiedKey, onCopy }) => {
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl border border-slate-200/90 bg-white p-3 shadow-2xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
          <span className="text-xs font-bold text-slate-800">状态与异常边界</span>
          <span className="rounded-full bg-amber-50 px-1.5 py-0 font-mono text-[10px] font-semibold text-amber-700">
            {items.length}
          </span>
        </div>
        {items.length > 1 && (
          <button
            type="button"
            onClick={() => onCopy(items.map(e => `${e.scene}：${e.behavior}`).join('\n'), 'edges-all')}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 transition cursor-pointer"
          >
            {copiedKey === 'edges-all' ? (
              <>
                <Check className="h-2.5 w-2.5 text-emerald-600" />
                <span className="text-emerald-700">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-2.5 w-2.5" />
                <span>复制全部</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className="divide-y divide-slate-100 rounded-lg border border-slate-100 bg-slate-50/40">
        {items.map((it, idx) => {
          const key = `edge-${idx}`;
          return (
            <div
              key={idx}
              className="group flex items-start justify-between gap-2 px-2.5 py-2 transition hover:bg-white"
            >
              <div className="min-w-0 flex-1">
                <span className="inline-flex items-center rounded border border-amber-200/80 bg-amber-50 px-1.5 py-0 text-[10px] font-semibold text-amber-800">
                  {it.scene}
                </span>
                <div className="mt-1 text-[11px] leading-[1.45] text-slate-600">{it.behavior}</div>
              </div>
              <button
                type="button"
                onClick={() => onCopy(`${it.scene}：${it.behavior}`, key)}
                className="mt-0.5 inline-flex shrink-0 items-center rounded border border-transparent p-1 text-slate-400 opacity-0 transition hover:border-amber-200 hover:bg-amber-50 hover:text-amber-700 group-hover:opacity-100 cursor-pointer"
                title="复制该边界规则"
              >
                {copiedKey === key ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};
