import { Check, Copy, ExternalLink, Layers, Pin } from 'lucide-react';
import type { EndpointItem, PageItem, WorkOrderOutputRecord } from '@persim/shared';
import type { AnnotationItem, WorkOrderItem } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { WorkOrderFlowOutputs } from '../../flows/WorkOrderFlowOutputs';
import type { getOrderPipeline } from '../constants';
import type { StageActionType } from '../WorkOrderPipelineBar';

interface WorkOrderDeliverablesSectionProps {
  projectId: string;
  projectSlug: string;
  selectedOrder: WorkOrderItem;
  pipeline: ReturnType<typeof getOrderPipeline>;
  flowOutputs: WorkOrderOutputRecord[];
  pages: PageItem[];
  endpoints: EndpointItem[];
  annotations: AnnotationItem[];
  openAnnotations: AnnotationItem[];
  annotationsReady: boolean;
  briefBusy: boolean;
  briefCopied: boolean;
  stageActionBusy: string | null;
  buildReviewPageUrl: (page: PageItem) => string;
  onJumpToAnnotations: () => void;
  onRunStageAction: (action: StageActionType) => void;
  onCopyAiBrief: () => Promise<void>;
  onOpenRequirementWorkspace?: (requirementId: string, pageId?: string) => void;
}

export function WorkOrderDeliverablesSection({
  projectId,
  projectSlug,
  selectedOrder,
  pipeline,
  flowOutputs,
  pages,
  endpoints,
  annotations,
  openAnnotations,
  annotationsReady,
  briefBusy,
  briefCopied,
  stageActionBusy,
  buildReviewPageUrl,
  onJumpToAnnotations,
  onRunStageAction,
  onCopyAiBrief,
  onOpenRequirementWorkspace,
}: WorkOrderDeliverablesSectionProps) {
  return (
    <div className="lg:col-span-8 rounded-2xl border border-stone-200 bg-white p-4 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-brand" />
            <span>{flowOutputs.length ? '原型与画板产物' : '原型页面产物'}</span>
          </h3>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-600">
            {pages.length} 页{flowOutputs.length ? ` · ${flowOutputs.length} 个画板` : ''}
          </span>
          {openAnnotations.length > 0 && (
            <button
              type="button"
              onClick={onJumpToAnnotations}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 hover:bg-rose-100 transition"
            >
              <Pin className="w-3 h-3" />
              <span>{openAnnotations.length} 条待修打点</span>
            </button>
          )}
        </div>

        {selectedOrder.requirementId && (
          <a
            href={`/preview/${encodeURIComponent(projectSlug)}?req=${encodeURIComponent(selectedOrder.requirementId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
          >
            <span>实时预览整套需求</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      <WorkOrderFlowOutputs key={selectedOrder.id} projectId={projectId} outputs={flowOutputs} onOpen={onOpenRequirementWorkspace} />
      {pages.length === 0 && flowOutputs.length ? null : pages.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-200 bg-canvas/60 py-10 px-4 text-center space-y-2">
          <Layers className="w-7 h-7 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">暂无原型页面</div>
          <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
            {pipeline.phase === 'discovery' && !pipeline.scopeConfirmed && (
              <Button
                variant="primary"
                size="xs"
                icon={Check}
                loading={stageActionBusy === 'confirm_scope'}
                disabled={stageActionBusy !== null}
                onClick={() => onRunStageAction('confirm_scope')}
              >
                <span>确认范围并进入制作</span>
              </Button>
            )}
            <button
              type="button"
              disabled={briefBusy}
              onClick={() => void onCopyAiBrief()}
              className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-white hover:bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand-ink transition"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{briefCopied ? '已复制接力指令' : '复制接力指令'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {pages.map(pg => {
            const pgEp = pg.endpointId ? endpoints.find(ep => ep.id === pg.endpointId) : null;
            const pageOpenAnns = openAnnotations.filter(a => a.pageId === pg.id).length;
            const pageAnyAnns = annotations.some(a => a.pageId === pg.id);
            return (
              <div
                key={pg.id}
                className="rounded-xl border border-stone-200/90 bg-canvas/55 p-3.5 flex flex-col justify-between gap-2.5 hover:border-brand/55 hover:bg-white transition"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-semibold text-brand">{pg.code}</span>
                    <div className="flex items-center gap-1">
                      {pageOpenAnns > 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                          <Pin className="w-2.5 h-2.5" />
                          {pageOpenAnns}
                        </span>
                      ) : !annotationsReady ? (
                        <span className="text-[10px] text-stone-400 font-medium">打点加载中</span>
                      ) : (
                        <span className="text-[10px] text-emerald-600 font-medium">
                          {pageAnyAnns ? '✓ 打点已处理' : '✓ 无打点'}
                        </span>
                      )}
                      {pgEp && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-200/60 text-stone-600">
                          {pgEp.name}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-xs font-bold text-stone-900 leading-snug break-words">{pg.title}</div>
                  <div className="text-[10.5px] text-stone-400">
                    {pg.confirmedVersion > 0 ? `已定稿 v${pg.confirmedVersion}` : '草稿'} ·{' '}
                    {pg.entries && pg.entries.length > 1 ? `${pg.entries.length} 个子屏` : '单屏'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 pt-2 border-t border-stone-200/70">
                  <a
                    href={buildReviewPageUrl(pg)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-brand-ink hover:bg-brand-deep text-white px-2.5 py-1.5 text-[11px] font-semibold transition"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>打开原型去打点</span>
                  </a>
                  {onOpenRequirementWorkspace && (
                    <button
                      type="button"
                      onClick={() => onOpenRequirementWorkspace(pg.requirementId, pg.id)}
                      className="rounded-lg border border-stone-200 bg-white hover:bg-stone-50 px-2.5 py-1.5 text-[11px] font-medium text-stone-600 transition"
                      title="在需求工作区查看"
                    >
                      在需求工作区查看
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
