import { useState } from 'react';

import { ArrowRightCircle, Check, ChevronDown, Loader2 } from 'lucide-react';

import type { RequirementItem } from '@persim/shared';
import type { WorkOrderItem } from '../../lib/api';
import { circledIndex, getOrderPipeline } from './constants';
import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';


export type StageActionType =
  | 'confirm_scope'
  | 'authorize_delivery'
  | 'toggle_task'
  | 'submit_review'
  | 'rework'
  | 'accept';

export interface WorkOrderPipelineBarProps {
  order: WorkOrderItem;
  requirements: RequirementItem[];
  stageActionBusy: string | null;
  onRunStageAction: (action: StageActionType, taskId?: string) => void;
  compact?: boolean;
  onOpenRequirement?: (requirementId: string) => void;
}

export function WorkOrderPipelineBar({
  order,
  requirements,
  stageActionBusy,
  onRunStageAction,
  compact = false,
  onOpenRequirement,
}: WorkOrderPipelineBarProps) {
  const [tasksOpen, setTasksOpen] = useState(false);
  const pipeline = getOrderPipeline(order);
  const discoveryTasks = pipeline.tasks.filter((t) => t.phase === 'discovery');
  const deliveryTasks = pipeline.tasks.filter((t) => t.phase === 'delivery');
  const discoveryDone = discoveryTasks.filter((t) => t.status === 'completed').length;
  const deliveryDone = deliveryTasks.filter((t) => t.status === 'completed').length;
  const totalDone = pipeline.tasks.filter((t) => t.status === 'completed').length;
  const activeTask =
    pipeline.tasks.find((t) => t.status === 'working') ??
    pipeline.tasks.find((t) => t.status === 'pending') ??
    null;
  const linkedReq = order.requirementId
    ? requirements.find((r) => r.id === order.requirementId)
    : null;

  const phases = [
    {
      id: 'discovery' as const,
      step: '① 明确目标',
      desc: discoveryTasks.map(task => task.name).join(' · '),
      done: discoveryDone,
      total: discoveryTasks.length,
      state:
        pipeline.scopeConfirmed || discoveryDone === discoveryTasks.length
          ? 'completed'
          : pipeline.phase === 'discovery'
            ? 'active'
            : 'pending',
    },
    {
      id: 'delivery' as const,
      step: '② 制作完善',
      desc: deliveryTasks.map(task => task.name).join(' · '),
      done: deliveryDone,
      total: deliveryTasks.length,
      state:
        deliveryDone === deliveryTasks.length && pipeline.phase === 'review'
          ? 'completed'
          : pipeline.phase === 'delivery'
            ? 'active'
            : 'pending',
    },
    {
      id: 'review' as const,
      step: '③ 确认交付',
      desc: '负责人核对交付物与验收条件',
      done: order.status === 'accepted' ? 1 : 0,
      total: 1,
      state:
        order.status === 'accepted'
          ? 'completed'
          : ['awaiting_review', 'submitted'].includes(order.status) ||
              pipeline.phase === 'review'
            ? 'active'
            : 'pending',
    },
  ];

  if (compact) {
    return (
      <div className="pt-2 border-t border-stone-100 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
          <div className="flex flex-wrap items-center gap-2">
            {phases.map((p, idx) => {
              const isCompleted = p.state === 'completed';
              const isActive = p.state === 'active';
              return (
                <div key={p.id} className="inline-flex items-center gap-1.5">
                  {idx > 0 && <span className="text-stone-300">›</span>}
                  <span
                    title={p.desc}
                    className={
                      isCompleted
                        ? 'text-emerald-700 font-semibold'
                        : isActive
                          ? 'text-brand-ink font-semibold'
                          : 'text-stone-400'
                    }
                  >
                    {isCompleted ? '✓' : isActive ? '●' : '○'} {p.step}
                  </span>
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => setTasksOpen((v) => !v)}
              aria-expanded={tasksOpen}
              className="ml-1 inline-flex items-center gap-1 rounded-md bg-stone-100 hover:bg-stone-200/80 px-2 py-0.5 font-medium text-stone-700 transition"
              title="展开或收起全流程基线任务清单"
            >
              <span>
                基线任务 {totalDone}/{pipeline.tasks.length}
              </span>
              <ChevronDown
                className={`h-3 w-3 transition-transform ${tasksOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {pipeline.phase === 'discovery' && !pipeline.scopeConfirmed && (
              <Button
                variant="primary"
                size="xs"
                icon={Check}
                loading={stageActionBusy === 'confirm_scope'}
                disabled={stageActionBusy !== null}
                onClick={() => onRunStageAction('confirm_scope')}
              >
                <span>确认交付范围 →</span>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
            {linkedReq ? (
              <button
                type="button"
                onClick={() => onOpenRequirement?.(linkedReq.id)}
                className="text-stone-700 hover:text-brand-ink font-medium transition"
                title={`前往需求工作区查看 ${linkedReq.code} · ${linkedReq.title}`}
              >
                目标需求：<span className="font-mono font-semibold">{linkedReq.code}</span>
              </button>
            ) : (
              pipeline.deliveryKind && pipeline.deliveryKind !== 'product' ? null : <span className="text-amber-700 font-medium">未绑定需求</span>
            )}
            <span className="text-stone-400 uppercase">优先级 {order.priority}</span>
            {typeof order.reworkCount === 'number' && order.reworkCount > 0 && (
              <span className="text-amber-700 font-semibold">打回 {order.reworkCount} 轮</span>
            )}
            <span className="hidden sm:inline text-stone-400">
              更新于 {formatTimestamp(order.updatedAt)}
            </span>
          </div>
        </div>

        {tasksOpen && (
          <div className="pt-2 border-t border-stone-100 space-y-2">
            <div className="text-[11px] text-stone-600">
              <span className="font-semibold text-stone-500">当前待办：</span>
              <span className="font-medium text-stone-800">
                {order.progress?.nextActionLabel ||
                  (activeTask
                    ? `推进「${activeTask.name}」（交付物：${activeTask.deliverable}）`
                    : '全部基线任务已完成，待验收确认')}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {pipeline.tasks.map((task, idx) => {
                const isDone = task.status === 'completed';
                const isWorking = task.status === 'working';
                const isBusy = stageActionBusy === `toggle_task:${task.id}`;
                return (
                  <button
                    key={task.id}
                    type="button"
                    disabled={stageActionBusy !== null}
                    onClick={() => onRunStageAction('toggle_task', task.id)}
                    title={`${task.name}（交付要求：${task.deliverable}）— 点击切换状态`}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium border transition ${
                      isDone
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : isWorking
                          ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <span>{isDone ? '✓' : isWorking ? '●' : circledIndex(idx)}</span>
                    )}
                    <span>{task.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-canvas/90 p-3.5 space-y-3">
      {/* 3 Connected Stage Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {phases.map((p) => {
          const isCompleted = p.state === 'completed';
          const isActive = p.state === 'active';
          return (
            <div
              key={p.id}
              className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 transition ${
                isActive
                  ? 'border-brand bg-brand-soft shadow-2xs'
                  : isCompleted
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : 'border-stone-200/80 bg-white/80'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-xs font-bold ${
                      isActive
                        ? 'text-brand-ink'
                        : isCompleted
                          ? 'text-emerald-700'
                          : 'text-stone-700'
                    }`}
                  >
                    {p.step}
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                      isCompleted
                        ? 'bg-emerald-100 text-emerald-800'
                        : isActive
                          ? 'bg-brand-ink text-white'
                          : 'bg-stone-100 text-stone-500'
                    }`}
                  >
                    {isCompleted ? '已完成 ✓' : isActive ? '当前阶段' : '待推进'}
                  </span>
                </div>
                <p className="text-[11px] text-stone-500 truncate mt-0.5">{p.desc}</p>
              </div>
              <span className="text-xs font-mono font-bold text-stone-600 shrink-0">
                {p.done}/{p.total}
              </span>
            </div>
          );
        })}
      </div>

      {/* Current Todo & Stage Gate Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-stone-700">
          <span className="text-[11px] font-semibold text-stone-500">当前待办：</span>
          <span className="font-semibold text-stone-900">
            {order.progress?.nextActionLabel ||
              (activeTask
                ? `推进「${activeTask.name}」（交付物：${activeTask.deliverable}）`
                : '全部基线任务已完成，待验收确认')}
          </span>
          {linkedReq ? (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-white border border-stone-200 text-stone-700 font-medium">
              绑定需求：{linkedReq.code} · {linkedReq.title}
            </span>
          ) : (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800">
              待梳理创建需求（Agent 可通过 MCP 创建并关联需求）
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {pipeline.phase === 'discovery' && !pipeline.scopeConfirmed && (
            <Button
              variant="primary"
              size="xs"
              icon={Check}
              loading={stageActionBusy === 'confirm_scope'}
              disabled={stageActionBusy !== null}
              onClick={() => onRunStageAction('confirm_scope')}
            >
              <span>确认本阶段范围并进入制作 →</span>
            </Button>
          )}
          {pipeline.phase === 'delivery' &&
            !['awaiting_review', 'submitted', 'accepted'].includes(order.status) && (
              <button
                type="button"
                disabled={stageActionBusy !== null}
                onClick={() => onRunStageAction('submit_review')}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-3 py-1.5 text-[11px] font-semibold shadow-2xs"
              >
                {stageActionBusy === 'submit_review' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ArrowRightCircle className="w-3 h-3" />
                )}
                <span>完成制作并提交交付验收 →</span>
              </button>
            )}
        </div>
      </div>

      {/* 6 Clickable Baseline Task Pills */}
      <div className="pt-1 border-t border-line/80 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-semibold text-stone-500 mr-1">
          全流程基线任务（{totalDone}/{pipeline.tasks.length}，点击可切换状态）：
        </span>
        {pipeline.tasks.map((task, idx) => {
          const isDone = task.status === 'completed';
          const isWorking = task.status === 'working';
          const isBusy = stageActionBusy === `toggle_task:${task.id}`;
          return (
            <button
              key={task.id}
              type="button"
              disabled={stageActionBusy !== null}
              onClick={() => onRunStageAction('toggle_task', task.id)}
              title={`${task.name}（交付要求：${task.deliverable}）— 点击切换状态`}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium border transition ${
                isDone
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : isWorking
                    ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                    : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
              }`}
            >
              {isBusy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <span>{isDone ? '✓' : isWorking ? '●' : circledIndex(idx)}</span>
              )}
              <span>{task.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
