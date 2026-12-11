import { Check } from 'lucide-react';
import type { EndpointItem, PageItem, RequirementItem } from '@persim/shared';
import {
  retargetReferences,
  toggleAllReferencePages,
  toggleReferencePage,
  type CollabScene,
  type ReferenceSelection,
} from '../work-order-references';

export type ExistingModifyMode = 'refactor' | 'quick_fix';

export const TIDY_SCOPE_OPTIONS: Array<{ id: string; label: string; desc: string }> = [
  { id: 'brand', label: '品牌定位与项目简介校准', desc: '更新项目简介、业务边界、各产品端定位与视觉规范' },
  { id: 'inventory', label: '现行功能与页面盘点', desc: '梳理各产品端已实现页面、合并重复状态、校准菜单目录' },
  { id: 'flow', label: '流转泳道与关键跳转梳理', desc: '校准外部入口、条件分支、返回来源页与跨端联动' },
  { id: 'glossary', label: '业务术语与公共规则沉淀', desc: '提炼高频业务词、通用弹窗与校验规则写入项目知识库' },
];

interface CreateWorkOrderTargetSectionProps {
  scene: CollabScene;
  onSceneChange: (scene: CollabScene) => void;
  createRequirement: boolean;
  newReqTitle: string;
  onNewReqTitleChange: (value: string) => void;
  endpoints: EndpointItem[];
  selectedEndpointIds: string[];
  onToggleEndpoint: (endpointId: string) => void;
  existingMode: ExistingModifyMode;
  onExistingModeChange: (mode: ExistingModifyMode) => void;
  requirements: RequirementItem[];
  pages: PageItem[];
  targetReqId: string;
  onTargetReqIdChange: (reqId: string) => void;
  targetReqPages: PageItem[];
  refs: ReferenceSelection;
  onRefsChange: (next: ReferenceSelection) => void;
  tidyScopes: string[];
  onToggleTidyScope: (scopeId: string) => void;
}

export function CreateWorkOrderTargetSection({
  scene,
  onSceneChange,
  createRequirement,
  newReqTitle,
  onNewReqTitleChange,
  endpoints,
  selectedEndpointIds,
  onToggleEndpoint,
  existingMode,
  onExistingModeChange,
  requirements,
  pages,
  targetReqId,
  onTargetReqIdChange,
  targetReqPages,
  refs,
  onRefsChange,
  tidyScopes,
  onToggleTidyScope,
}: CreateWorkOrderTargetSectionProps) {
  const { pageIds: linkedPageIds } = refs;
  const refCtx = { pages, scene, targetReqId };

  return (
    <>
      <label className="flex items-center gap-2 text-xs font-semibold text-stone-800">
        工单归属
        <select
          value={scene}
          onChange={event => onSceneChange(event.target.value as CollabScene)}
          className="rounded-lg border border-line bg-white px-2 py-1.5"
        >
          <option value="new">{createRequirement || scene !== 'new' ? '新需求' : '独立工单'}</option>
          <option value="existing">已有需求</option>
          <option value="project_tidy">项目资料整理</option>
        </select>
      </label>

      {createRequirement && (
        <div className="rounded-xl border border-stone-200 bg-canvas/60 p-3.5 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-stone-800 mb-1">
              新需求名称（可选，留空则按想法首句自动提炼，编号自动沿用项目前缀）
            </label>
            <input
              type="text"
              value={newReqTitle}
              onChange={e => onNewReqTitleChange(e.target.value)}
              placeholder="例如：服务商月度结算对账与异常申诉"
              className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>

          {endpoints.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-stone-800 mb-1.5">
                所属产品端（可多选，不选则由 Agent 自动判断）
              </label>
              <div className="flex flex-wrap gap-2">
                {endpoints.map(ep => {
                  const checked = selectedEndpointIds.includes(ep.id);
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => onToggleEndpoint(ep.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        checked
                          ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                          checked ? 'bg-brand border-brand text-white' : 'border-stone-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span>{ep.name}</span>
                      <span className="text-[10px] opacity-60 font-mono">{ep.code}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {scene === 'existing' && (
        <div className="rounded-xl border border-stone-200 bg-canvas/60 p-3.5 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-stone-800 mb-1.5">修改方式</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onExistingModeChange('refactor')}
                className={`text-left rounded-xl border px-3 py-2 transition ${
                  existingMode === 'refactor'
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                }`}
              >
                <div className="text-xs font-bold">需求重构 / 方向变更</div>
                <div className="text-[11px] opacity-80 mt-0.5">调整交互方案、扩展核心流程，完整更新 PRD 与原型</div>
              </button>
              <button
                type="button"
                onClick={() => onExistingModeChange('quick_fix')}
                className={`text-left rounded-xl border px-3 py-2 transition ${
                  existingMode === 'quick_fix'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                    : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
                }`}
              >
                <div className="text-xs font-bold">⚡ 极速修补</div>
                <div className="text-[11px] opacity-80 mt-0.5">针对局部文案、样式或小逻辑快速修补，跳过追问 2 步直出</div>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-800 mb-1">
              选择要修改的目标需求 *（必须归属到已有需求）
            </label>
            {requirements.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                当前项目暂无已有需求，请切换为「新建需求」。
              </div>
            ) : (
              <select
                value={targetReqId}
                onChange={e => {
                  onTargetReqIdChange(e.target.value);
                  onRefsChange(retargetReferences(refs, { pages }, targetReqId, e.target.value));
                }}
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              >
                <option value="">请选择要修改的需求...</option>
                {requirements.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.code} · {r.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          {targetReqId && targetReqPages.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-stone-700">
                  勾选本次重点修改的页面（可选，不选则覆盖该需求全部页面）
                </span>
                <button
                  type="button"
                  onClick={() => onRefsChange(toggleAllReferencePages(refs, refCtx, targetReqId))}
                  className="text-[11px] font-medium text-brand hover:underline"
                >
                  {targetReqPages.every(p => linkedPageIds.includes(p.id)) ? '取消全选' : '全选本需求页面'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-stone-200/80 bg-white">
                {targetReqPages.map(pg => {
                  const checked = linkedPageIds.includes(pg.id);
                  return (
                    <button
                      key={pg.id}
                      type="button"
                      onClick={() => onRefsChange(toggleReferencePage(refs, refCtx, pg.id, targetReqId))}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                        checked
                          ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                          : 'border-stone-200 bg-stone-50/70 text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      <span className="font-mono text-[10px]">{pg.code}</span>
                      <span className="truncate max-w-[160px]">{pg.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {scene === 'project_tidy' && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 space-y-2.5">
          <div className="text-xs font-semibold text-teal-900">
            选择本次「项目整理师」要梳理的项目资料（可多选）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TIDY_SCOPE_OPTIONS.map(opt => {
              const checked = tidyScopes.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onToggleTidyScope(opt.id)}
                  className={`text-left rounded-xl border p-2.5 transition ${
                    checked
                      ? 'border-teal-500 bg-white ring-1 ring-teal-400'
                      : 'border-stone-200 bg-white/70 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 text-xs font-bold text-stone-800">
                    <span>{opt.label}</span>
                    {checked && <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />}
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5 leading-snug">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
