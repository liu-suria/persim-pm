import { ObjectAudit } from '../system/ObjectAudit';
import { MaterialReferences } from '../materials/MaterialReferences';
import { IntakeSources } from '../../components/ProjectIntake';
import { ResearchSources } from '../work-orders/ResearchDecision';
import { getPrdScoreMeta } from '../../lib/prd-score';
import { plainTextPreview } from '@persim/shared';
import { CheckCircle2, FileText, Layers, Pencil, Sparkles, Target } from 'lucide-react';
import type { EndpointItem, RequirementItem } from '@persim/shared';
import {
  hasRequirementDefinition,
  parseRequirementDefinition,
} from './requirementDefinition';
import { RequirementOutcomePanel } from './RequirementOutcomePanel';
import { Button } from '../../components/ui/Button';

export function RequirementOverviewTab({
  requirement,
  endpoints,
  pageCount,
  prdScore,
  hasPrdContent = false,
  onEdit,
  onAiComplete,
  onOpenPrd,
  onOpenPages,
}: {
  requirement: RequirementItem;
  endpoints: EndpointItem[];
  pageCount: number;
  prdScore: number | null;
  hasPrdContent?: boolean;
  onEdit: () => void;
  onAiComplete?: () => void;
  onOpenPrd: () => void;
  onOpenPages: () => void;
}) {
  const def = parseRequirementDefinition(requirement.jtbdJson);
  const hasDef = hasRequirementDefinition(def);
  const reqEndpointNames = (
    requirement.endpointIds && requirement.endpointIds.length > 0
      ? requirement.endpointIds
      : requirement.endpointId
        ? [requirement.endpointId]
        : []
  )
    .map((id) => endpoints.find((e) => e.id === id)?.name)
    .filter((n): n is string => Boolean(n));

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {!hasDef ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 sm:p-8 text-center space-y-3">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <Target className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-bold text-stone-900">尚未补全结构化需求定义</div>
            <p className="text-xs text-stone-500 max-w-md mx-auto leading-relaxed">
              补充业务背景、核心目标与衡量指标、本期范围及验收标准后，评审、研发与 AI Agent 都能一眼对齐上下文。
            </p>
          </div>
          {requirement.summary && (
            <div className="max-w-xl mx-auto rounded-xl border border-stone-200/80 bg-canvas/70 px-4 py-2.5 text-left text-xs text-stone-600 leading-relaxed">
              <span className="font-semibold text-stone-700 mr-1">当前摘要：</span>
              {plainTextPreview(requirement.summary)}
            </div>
          )}
          <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
            {onAiComplete && (
              <button
                type="button"
                onClick={onAiComplete}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 px-3.5 py-2 text-xs font-semibold text-indigo-800 transition cursor-pointer"
                title={
                  hasPrdContent
                    ? '打开编辑弹窗并自动调用内置 AI，从当前 PRD、摘要与原型页提取补全结构化定义'
                    : '打开编辑弹窗并自动调用内置 AI，结合当前摘要与项目规范补全结构化定义'
                }
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>内置 AI 一键补全定义</span>
              </button>
            )}
            <Button variant="primary" icon={Pencil} onClick={onEdit}>
              <span>补全背景、目标与范围</span>
            </Button>
            <Button icon={FileText} onClick={onOpenPrd}>
              <span>查看 PRD 文档</span>
            </Button>
            <Button icon={Layers} onClick={onOpenPages}>
              <span>查看原型页面 ({pageCount})</span>
            </Button>
          </div>
        </div>
      ) : (
        <>
          {/* Top 2-Col Bento: Background & Goal/Metrics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-2">
              <div className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
                <span className="w-1.5 h-4 rounded-full bg-stone-400" />
                <span>业务背景（为什么做）</span>
              </div>
              {def.background ? (
                <p className="text-[13px] text-stone-700 leading-relaxed whitespace-pre-wrap">
                  {def.background}
                </p>
              ) : (
                <p className="text-xs text-stone-400">
                  {requirement.summary || '暂未填写业务背景，点击右上角「编辑需求定义」补充。'}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-brand-border bg-gradient-to-br from-brand-soft/45 to-white p-5 space-y-2.5">
              <div className="text-xs font-bold text-brand-ink flex items-center gap-1.5">
                <span className="w-1.5 h-4 rounded-full bg-brand" />
                <span>核心目标与衡量指标</span>
              </div>
              {def.goal ? (
                <p className="text-[13px] text-stone-800 leading-relaxed whitespace-pre-wrap">
                  {def.goal}
                </p>
              ) : (
                <p className="text-xs text-stone-400">暂未填写核心目标。</p>
              )}
              {def.metrics.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {def.metrics.map((m, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-brand-border text-[11px] font-medium text-brand-ink"
                    >
                      <Target className="w-3 h-3 shrink-0 text-brand" />
                      <span>{m}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Bottom 8:4 Bento: Scope + Acceptance / Meta & Quick Links */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-8 rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-stone-900">需求范围与边界</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 space-y-1">
                    <div className="font-bold text-emerald-800">✓ 本期要做</div>
                    <p className="text-stone-700 leading-relaxed whitespace-pre-wrap">
                      {def.inScope || '未单独限定，详见 PRD 文档。'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50/80 p-3.5 space-y-1">
                    <div className="font-bold text-stone-600">✕ 暂不做</div>
                    <p className="text-stone-600 leading-relaxed whitespace-pre-wrap">
                      {def.outOfScope || '暂无显式排除项。'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-stone-100 space-y-2">
                <div className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>核心验收标准</span>
                </div>
                {def.acceptance.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-stone-700">
                    {def.acceptance.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 leading-relaxed">
                        <span className="mt-0.5 w-4 h-4 rounded-full bg-stone-100 text-stone-600 font-mono text-[10px] font-semibold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-stone-400">暂未填写验收标准。</p>
                )}
              </div>
            </div>

            <div className="lg:col-span-4 rounded-2xl border border-stone-200 bg-white p-5 space-y-3 text-xs">
              <div className="font-bold text-stone-900">基础属性与交付概览</div>
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-stone-400 shrink-0">目标角色</span>
                  <span className="text-stone-800 font-medium text-right">
                    {def.targetUsers.length > 0 ? def.targetUsers.join('、') : '未指定'}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-stone-400 shrink-0">涉及产品端</span>
                  <span className="text-stone-800 font-medium text-right">
                    {reqEndpointNames.length > 0 ? reqEndpointNames.join('、') : '未指定'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-400">优先级</span>
                  <span className="font-mono font-bold uppercase text-amber-700">
                    {requirement.priority || 'P1'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-400">文档模式</span>
                  <span className="text-stone-700">
                    {requirement.docMode === 'quick_spec' ? '轻量变更单' : '标准 PRD'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-400">里程碑版本</span>
                  <span className="font-mono text-stone-700 tabular-nums">
                    {requirement.confirmedVersion > 0 ? `v${requirement.confirmedVersion}` : '尚未定稿'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-400">PRD 完整度</span>
                  <span className={`font-mono font-semibold tabular-nums ${getPrdScoreMeta(prdScore).text}`}>
                    {prdScore != null ? `${prdScore} 分 · ${getPrdScoreMeta(prdScore).label}` : '待质检'}
                  </span>
                </div>
              </div>

              {requirement.summary && (
                <div className="pt-2.5 border-t border-stone-100 space-y-1">
                  <div className="text-[11px] font-semibold text-stone-400">一句话简介</div>
                  <p className="text-[11.5px] text-stone-600 leading-relaxed">{plainTextPreview(requirement.summary)}</p>
                </div>
              )}

              <div className="pt-3 border-t border-stone-100 flex gap-2">
                <button
                  type="button"
                  onClick={onOpenPrd}
                  className="flex-1 py-1.5 rounded-lg border border-stone-200 hover:bg-stone-50 font-semibold text-stone-700 transition"
                >
                  看 PRD 文档
                </button>
                <button
                  type="button"
                  onClick={onOpenPages}
                  className="flex-1 py-1.5 rounded-lg bg-brand-soft border border-brand-border text-brand-ink font-semibold hover:bg-brand-soft-hover transition tabular-nums"
                >
                  看 {pageCount} 个原型
                </button>
              </div>
            </div>
          </div>
        </>
      )}
      <details className="rounded-xl border border-line bg-white px-4 py-2.5 text-xs">
        <summary className="cursor-pointer font-semibold text-stone-700 select-none">引用资料、来源与审计</summary>
        <div className="mt-3 space-y-3">
          <ResearchSources key={'research-sources-' + requirement.id} projectId={requirement.projectId} requirementId={requirement.id} />
          <IntakeSources projectId={requirement.projectId} kind="requirement" target={requirement.id}/>
          <MaterialReferences key={'material-references-' + requirement.id} projectId={requirement.projectId} type="requirement" id={requirement.id}/>
          <RequirementOutcomePanel key={requirement.id} projectId={requirement.projectId} requirementId={requirement.id} />
          <div className="flex justify-end">
            <ObjectAudit projectId={requirement.projectId} entityType="requirement" entityId={requirement.id}/>
          </div>
        </div>
      </details>
    </div>
  );
}
