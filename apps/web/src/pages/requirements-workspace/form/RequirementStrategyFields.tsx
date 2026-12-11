import type { ReactNode } from 'react';
import type { ProjectKpiItem } from '../../../lib/api/lifecycle';
import type { RequirementFieldKey } from '../requirement-ai-merge';
import { splitTokens } from '../requirementDefinition';

interface RequirementStrategyFieldsProps {
  isEdit: boolean;
  title: string;
  summary: string;
  background: string;
  goal: string;
  targetUsersText: string;
  metricsText: string;
  appetiteDaysInput: string;
  primaryKpiId: string;
  projectKpis: ProjectKpiItem[];
  onFieldChange: (key: RequirementFieldKey, value: string) => void;
  onAppetiteDaysChange: (value: string) => void;
  onPrimaryKpiChange: (value: string) => void;
  renderFieldBadge: (key: RequirementFieldKey) => ReactNode;
  fieldCls: (key: RequirementFieldKey, base: string) => string;
}

export function RequirementStrategyFields({
  isEdit,
  title,
  summary,
  background,
  goal,
  targetUsersText,
  metricsText,
  appetiteDaysInput,
  primaryKpiId,
  projectKpis,
  onFieldChange,
  onAppetiteDaysChange,
  onPrimaryKpiChange,
  renderFieldBadge,
  fieldCls,
}: RequirementStrategyFieldsProps) {
  return (
    <>
      <div className="space-y-3">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-bold text-stone-800">
              需求标题 <span className="text-brand">*</span>
            </label>
            {renderFieldBadge('title')}
          </div>
          <input
            type="text"
            autoFocus={!isEdit}
            value={title}
            onChange={e => onFieldChange('title', e.target.value)}
            placeholder="输入清晰、具体的需求名称，例如：服务商月度自动对账与线上确认"
            className={fieldCls(
              'title',
              'w-full rounded-xl border px-3.5 py-2.5 text-sm font-bold text-stone-900 focus:border-brand focus:outline-none'
            )}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-semibold text-stone-500">
              一句话简介（用于列表卡片与分享摘要）
            </label>
            {renderFieldBadge('summary')}
          </div>
          <input
            type="text"
            value={summary}
            onChange={e => onFieldChange('summary', e.target.value)}
            placeholder="简要概括核心用户价值与业务范围..."
            className={fieldCls(
              'summary',
              'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none'
            )}
          />
        </div>
      </div>

      <div className="rounded-2xl border border-brand-border bg-gradient-to-b from-[#fffaf7] via-white to-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-brand-ink flex items-center gap-1.5">
            <span className="w-5 h-5 rounded-lg bg-brand text-white text-[11px] font-bold flex items-center justify-center">
              1
            </span>
            <span>背景与目标</span>
          </div>
          <span className="text-[11px] text-stone-400">对齐业务动因与成功标准</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-stone-700">业务背景（为什么要做）</label>
              {renderFieldBadge('background')}
            </div>
            <textarea
              rows={3}
              value={background}
              onChange={e => onFieldChange('background', e.target.value)}
              placeholder="描述当前痛点、业务触发场景或现状瓶颈..."
              className={fieldCls(
                'background',
                'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
              )}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-stone-700">核心目标（做成什么样）</label>
              {renderFieldBadge('goal')}
            </div>
            <textarea
              rows={3}
              value={goal}
              onChange={e => onFieldChange('goal', e.target.value)}
              placeholder="明确本期要达成的业务流程或核心成果..."
              className={fieldCls(
                'goal',
                'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none'
              )}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="req-appetite-days-input" className="block text-xs font-semibold text-stone-700 mb-1">
              投入胃口（最多工作日）
            </label>
            <input
              id="req-appetite-days-input"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={appetiteDaysInput}
              onChange={e => onAppetiteDaysChange(e.target.value)}
              placeholder="如 5（正整数，留空表示不限）"
              className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="req-primary-kpi-select" className="block text-xs font-semibold text-stone-700 mb-1">
              关联主 KPI
            </label>
            <select
              id="req-primary-kpi-select"
              value={primaryKpiId}
              onChange={e => onPrimaryKpiChange(e.target.value)}
              className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            >
              <option value="">不关联主 KPI</option>
              {projectKpis.map(k => (
                <option key={k.id} value={k.id}>
                  {k.name}{k.targetValue ? `（目标：${k.targetValue}）` : ''}
                </option>
              ))}
              {primaryKpiId && !projectKpis.some(k => k.id === primaryKpiId) && (
                <option value={primaryKpiId}>已关联 KPI ({primaryKpiId})</option>
              )}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-stone-700">目标用户 / 涉及角色（顿号或逗号分隔）</label>
              {renderFieldBadge('targetUsersText')}
            </div>
            <input
              type="text"
              value={targetUsersText}
              onChange={e => onFieldChange('targetUsersText', e.target.value)}
              placeholder="如：平台财务运营、服务商管理员"
              className={fieldCls(
                'targetUsersText',
                'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none'
              )}
            />
            {splitTokens(targetUsersText).length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {splitTokens(targetUsersText).map((role, idx, arr) => (
                  <span
                    key={`${role}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10.5px] font-medium text-stone-700"
                  >
                    <span>{role}</span>
                    <button
                      type="button"
                      aria-label={`移除角色 ${role}`}
                      onClick={() => onFieldChange('targetUsersText', arr.filter((_, i) => i !== idx).join('、'))}
                      className="text-stone-400 hover:text-rose-600 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-stone-700">核心衡量指标（逗号分隔，每条简短量化）</label>
              {renderFieldBadge('metricsText')}
            </div>
            <input
              type="text"
              value={metricsText}
              onChange={e => onFieldChange('metricsText', e.target.value)}
              placeholder="如：对账耗时 ≤ 1 天，线上确认率 ≥ 95%"
              className={fieldCls(
                'metricsText',
                'w-full rounded-xl border px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none'
              )}
            />
            {splitTokens(metricsText).length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {splitTokens(metricsText).map((metric, idx, arr) => (
                  <span
                    key={`${metric}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-md border border-brand-border bg-brand-soft/60 px-1.5 py-0.5 text-[10.5px] font-medium text-brand-ink"
                  >
                    <span>{metric}</span>
                    <button
                      type="button"
                      aria-label={`移除指标 ${metric}`}
                      onClick={() => onFieldChange('metricsText', arr.filter((_, i) => i !== idx).join('，'))}
                      className="text-brand-ink/60 hover:text-rose-600 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
