import { Loader2, MessageSquareCode, Sparkles, X } from 'lucide-react';
import {
  deliveryRuleScene,
  resolveTaskRuleScene,
  WORK_ORDER_DELIVERY_LABELS,
  type EndpointItem,
  type PageItem,
  type RequirementItem,
} from '@persim/shared';
import type { WorkOrderItem } from '../../lib/api';
import { Overlay } from '../../components/ui/Overlay';
import { CreateDelegation } from './StepDelegation';
import { WorkOrderReferencePicker } from './WorkOrderReferencePicker';
import { WorkOrderRulePreview } from './WorkOrderRulePreview';
import { CreateWorkOrderTargetSection } from './create/CreateWorkOrderTargetSection';
import { CreateWorkOrderGoalSection } from './create/CreateWorkOrderGoalSection';
import { CreateWorkOrderSuccessStep } from './create/CreateWorkOrderSuccessStep';
import { useCreateWorkOrderDraft } from './create/useCreateWorkOrderDraft';

interface CreateWorkOrderModalProps {
  open: boolean;
  projectId: string;
  requirements: RequirementItem[];
  endpoints: EndpointItem[];
  pages: PageItem[];
  defaultRequirementId?: string;
  defaultPageId?: string;
  onClose: () => void;
  onCreated: (order: WorkOrderItem) => void;
}

export function CreateWorkOrderModal(props: CreateWorkOrderModalProps) {
  if (!props.open) return null;
  const key = JSON.stringify([props.projectId, props.defaultRequirementId, props.defaultPageId]);
  return <WorkOrderDraft key={key} {...props} />;
}

function WorkOrderDraft(props: CreateWorkOrderModalProps) {
  const { open, projectId, requirements, endpoints, pages } = props;
  const draft = useCreateWorkOrderDraft(props);

  if (!open) return null;

  return (
    <Overlay guardsOwnInput onDismiss={() => void draft.close()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={draft.step === 1 ? '新建协作工单' : '工单已创建'}
        className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between bg-canvas">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-brand text-white flex items-center justify-center shrink-0">
              <MessageSquareCode className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-stone-900">
                {draft.step === 1 ? '新建协作工单' : '协作工单已创建 · 复制接力指令交给 Agent'}
              </h2>
              <p className="text-[11px] text-stone-500 mt-0.5">
                {draft.step === 1
                  ? '写下希望解决的问题和预期结果，系统会匹配项目规则。'
                  : '简报包含当前任务、交付物和验收依据。'}
              </p>
            </div>
          </div>
          <button
            aria-label="关闭"
            title="关闭"
            type="button"
            disabled={draft.busy || draft.filesBusy}
            onClick={() => void draft.close()}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="h-1 bg-stone-100">
          <div className="h-full bg-brand ui-meter" style={{ transform: draft.step === 1 ? 'scaleX(0.5)' : 'scaleX(1)' }} />
        </div>

        {draft.step === 1 ? (
          <form onSubmit={draft.handleSubmit} aria-busy={draft.busy} className="flex-1 flex flex-col min-h-0">
            {draft.error && (
              <div role="alert" className="ui-rise mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                {draft.error}
                {draft.previouslyCreated && (
                  <a
                    className="ml-2 underline"
                    target="_blank"
                    rel="noreferrer"
                    href={'/?' + new URLSearchParams({ project: projectId, tab: 'work-orders', wo: draft.previouslyCreated })}
                  >
                    查看已创建的工单
                  </a>
                )}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <fieldset disabled={draft.busy} className="min-w-0 p-5 space-y-4">
                <CreateWorkOrderTargetSection
                  scene={draft.scene}
                  onSceneChange={draft.setScene}
                  createRequirement={draft.createRequirement}
                  newReqTitle={draft.newReqTitle}
                  onNewReqTitleChange={draft.setNewReqTitle}
                  endpoints={endpoints}
                  selectedEndpointIds={draft.selectedEndpointIds}
                  onToggleEndpoint={draft.toggleEndpoint}
                  existingMode={draft.existingMode}
                  onExistingModeChange={draft.setExistingMode}
                  requirements={requirements}
                  pages={pages}
                  targetReqId={draft.targetReqId}
                  onTargetReqIdChange={draft.setTargetReqId}
                  targetReqPages={draft.targetReqPages}
                  refs={draft.refs}
                  onRefsChange={draft.setRefs}
                  tidyScopes={draft.tidyScopes}
                  onToggleTidyScope={draft.toggleTidyScope}
                />

                <CreateWorkOrderGoalSection
                  scene={draft.scene}
                  existingMode={draft.existingMode}
                  goal={draft.goal}
                  onEditGoal={draft.editGoal}
                  polishing={draft.polishing}
                  polishElapsedSec={draft.polishElapsedSec}
                  polishedModel={draft.polishedModel}
                  polishError={draft.polishError}
                  onPolish={draft.handlePolishWithBuiltinAi}
                  onUndoPolish={draft.handleUndoPolish}
                  files={draft.files}
                />

                {requirements.length > 0 && (
                  <WorkOrderReferencePicker
                    requirements={requirements}
                    pages={pages}
                    scene={draft.scene}
                    targetReqId={draft.targetReqId}
                    selection={draft.refs}
                    onChange={draft.setRefs}
                  />
                )}

                <div className="space-y-1.5 rounded-xl border border-line p-3">
                  {draft.goal.trim() && (
                    <p className="text-xs">
                      预计交付物 · <strong>{WORK_ORDER_DELIVERY_LABELS[draft.deliveryKind]}</strong>
                    </p>
                  )}
                  <WorkOrderRulePreview
                    projectId={projectId}
                    scene={deliveryRuleScene(draft.deliveryKind) ?? resolveTaskRuleScene(draft.workflowType, null, null, draft.goal || draft.title)}
                  />
                </div>

                <CreateDelegation
                  projectId={projectId}
                  workflow={draft.workflowType}
                  kind={draft.deliveryKind}
                  value={draft.delegation}
                  update={draft.setDelegation}
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      协作工单标题（留空自动按第一句生成）
                    </label>
                    <input
                      type="text"
                      value={draft.title}
                      onChange={e => draft.setTitle(e.target.value)}
                      placeholder="例如：服务商结算对账需求梳理与原型制作"
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">优先级</label>
                    <select
                      value={draft.priority}
                      aria-label="优先级"
                      onChange={e => draft.setPriority(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                    >
                      <option value="">使用项目默认优先级</option>
                      {draft.priorityOptions.map(item => (
                        <option key={item.key} value={item.key}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </fieldset>
            </div>

            <div className="shrink-0 px-5 py-3.5 border-t border-stone-100 bg-canvas/80 flex items-center justify-between gap-2">
              <span className="text-[11px] text-stone-500">创建后可复制完整简报</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={draft.busy || draft.filesBusy}
                  onClick={() => void draft.close()}
                  className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={draft.busy || draft.filesBusy || draft.polishing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold shadow-xs"
                >
                  {draft.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{draft.busy ? '正在创建工单…' : '创建协作工单并生成接力指令'}</span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <CreateWorkOrderSuccessStep
            createdOrder={draft.createdOrder}
            relayPrompt={draft.relayPrompt}
            copied={draft.copied}
            busy={draft.busy}
            filesBusy={draft.filesBusy}
            loadingBrief={draft.loadingBrief}
            error={draft.error}
            onCopyRelay={draft.handleCopyRelay}
            onRetryBrief={draft.retryBrief}
            onClose={draft.close}
          />
        )}
      </div>
    </Overlay>
  );
}
