import type { ReactNode } from 'react';
import type { RequirementFieldKey } from '../requirement-ai-merge';

interface RequirementScopeAcceptanceFieldsProps {
  inScope: string;
  outOfScope: string;
  acceptanceText: string;
  onFieldChange: (key: RequirementFieldKey, value: string) => void;
  renderFieldBadge: (key: RequirementFieldKey) => ReactNode;
  fieldCls: (key: RequirementFieldKey, base: string) => string;
}

export function RequirementScopeAcceptanceFields({
  inScope,
  outOfScope,
  acceptanceText,
  onFieldChange,
  renderFieldBadge,
  fieldCls,
}: RequirementScopeAcceptanceFieldsProps) {
  return (
    <>
      <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center">
              2
            </span>
            <span>范围边界</span>
          </div>
          <span className="text-[11px] text-stone-400">先划清不做项，再定本期交付</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/65 p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-emerald-800">✓ 本期要做</label>
              {renderFieldBadge('inScope')}
            </div>
            <textarea
              rows={3}
              value={inScope}
              onChange={e => onFieldChange('inScope', e.target.value)}
              placeholder={'1. 本期包含的核心功能与页面\n2. ...'}
              className={fieldCls(
                'inScope',
                'w-full rounded-lg border px-2.5 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
              )}
            />
          </div>
          <div className="rounded-xl border border-rose-200/75 bg-rose-50/45 p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-rose-800">✕ 暂不做</label>
              {renderFieldBadge('outOfScope')}
            </div>
            <textarea
              rows={3}
              value={outOfScope}
              onChange={e => onFieldChange('outOfScope', e.target.value)}
              placeholder={'1. 本期明确排除的相邻能力\n2. ...'}
              className={fieldCls(
                'outOfScope',
                'w-full rounded-lg border px-2.5 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
              )}
            />
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-amber-200 bg-gradient-to-b from-amber-50/70 via-white to-white p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-lg bg-amber-500 text-white text-[11px] font-bold flex items-center justify-center">
              3
            </span>
            <span>核心验收标准（每行一条）</span>
          </div>
          {renderFieldBadge('acceptanceText')}
        </div>
        <textarea
          rows={4}
          value={acceptanceText}
          onChange={e => onFieldChange('acceptanceText', e.target.value)}
          placeholder={'1. 运营可按账期生成对账单并支持人工调账\n2. 服务商后台可逐笔核对并提交确认或申诉'}
          className={fieldCls(
            'acceptanceText',
            'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 leading-relaxed font-mono focus:border-brand focus:outline-none'
          )}
        />
      </div>
    </>
  );
}
