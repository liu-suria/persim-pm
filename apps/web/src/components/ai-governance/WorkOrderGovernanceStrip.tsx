import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  GitBranch,
  MessageSquareQuote,
  Palette,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type { ModelPersonaDialect, RiskFlagKey } from '@persim/shared';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CopyHumanizerModal } from './CopyHumanizerModal';
import { governanceApi, type WorkOrderGovernanceState } from './governanceApi';

const PERSONA_OPTIONS: Array<{ id: ModelPersonaDialect; label: string; short: string }> = [
  { id: 'auto', label: '自动推荐', short: '自动' },
  { id: 'claude', label: 'Claude 审美主控', short: 'Claude 主控' },
  { id: 'gemini', label: 'Gemini 军师文案', short: 'Gemini 顾问' },
  { id: 'codex', label: 'Codex 严谨审查', short: 'Codex 严审' },
];

type PanelKey = 'breaker' | 'delivery' | 'settings' | 'siblings';

const CLOSED_STATUSES = new Set(['accepted', 'closed']);

/**
 * v2.7.11 quiet governance bar. At rest it is one 32px line above the prototype canvas; all
 * settings live in a popover that overlays the canvas instead of pushing it down. The line only
 * lights up for the three moments that need the PM: the 2-rework breaker tripped, a split
 * decision is waiting, or the AI handed in its three-sentence acceptance note.
 */
export function WorkOrderGovernanceStrip({
  projectId,
  workOrderId,
  orderStatus,
  reworkCount,
  selectedPageId,
  selectedEntryFile,
  onRefreshWorkOrder,
  onRefreshPageDraft,
  onNotify,
}: {
  projectId: string;
  workOrderId: string;
  orderStatus?: string;
  reworkCount?: number;
  requirementId?: string | null;
  selectedPageId?: string;
  selectedEntryFile?: string;
  orderTitle: string;
  orderGoal?: string;
  onRefreshWorkOrder: () => void;
  onRefreshPageDraft?: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [state, setState] = useState<WorkOrderGovernanceState | null>(null);
  const [panel, setPanel] = useState<PanelKey | null>(null);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [breakerNote, setBreakerNote] = useState('');
  const [busy, setBusy] = useState(false);

  const loadState = useCallback(async () => {
    if (!workOrderId) return;
    try {
      const res = await governanceApi.getWorkOrderState(workOrderId);
      setState(res);
    } catch {
      // governance is optional decoration; never block the work order view
    }
  }, [workOrderId]);

  useEffect(() => {
    setPanel(null);
  }, [workOrderId]);

  useEffect(() => {
    void loadState();
  }, [loadState, orderStatus, reworkCount]);

  if (!state) return null;

  const checkedSiblings = state.siblingChecklist.filter(s => s.status !== 'pending').length;
  const totalSiblings = state.siblingChecklist.length;
  const deliveryFresh = Boolean(state.humanDeliveryCard) && !CLOSED_STATUSES.has(orderStatus ?? '');
  const attention = state.circuitBreakerTriggered || deliveryFresh;
  const riskLabel = (key: RiskFlagKey) => state.riskFlagOptions.find(f => f.key === key)?.label ?? key;
  const effectivePersona =
    state.modelPersona === 'auto' ? state.recommendation.recommendedPersona : state.modelPersona;
  const personaShort = PERSONA_OPTIONS.find(p => p.id === effectivePersona)?.short ?? effectivePersona;

  const toggle = (key: PanelKey) => setPanel(cur => (cur === key ? null : key));

  const patch = async (
    body: Parameters<typeof governanceApi.patchWorkOrderState>[1],
    success: string,
    refreshOrder = false
  ) => {
    setBusy(true);
    try {
      await governanceApi.patchWorkOrderState(workOrderId, body);
      await loadState();
      if (refreshOrder) onRefreshWorkOrder();
      onNotify(success, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRisk = (flag: RiskFlagKey) => {
    const next = state.riskFlags.includes(flag)
      ? state.riskFlags.filter(f => f !== flag)
      : [...state.riskFlags, flag];
    void patch({ riskFlags: next }, next.length > 0 ? '已开启高风险深审清单' : '已恢复常规审查');
  };

  const handleCircuitBreaker = (action: 'force_pass_with_todo' | 'final_locked_rework' | 'switch_persona') => {
    void patch(
      {
        circuitBreakerAction: action,
        circuitBreakerNote: breakerNote.trim(),
        ...(action === 'switch_persona' ? { modelPersona: 'codex' as const } : {}),
      },
      action === 'force_pass_with_todo'
        ? '已放行，次要问题已转成一张待办协作工单'
        : action === 'final_locked_rework'
          ? '已下发最终改法'
          : '已切换到 Codex 严谨档重新派发',
      true
    ).then(() => {
      setBreakerNote('');
      setPanel(null);
    });
  };

  const handleToggleSiblingItem = async (
    itemId: string,
    currentStatus: 'pending' | 'checked' | 'not_applicable'
  ) => {
    const nextStatus =
      currentStatus === 'pending' ? 'checked' : currentStatus === 'checked' ? 'not_applicable' : 'pending';
    await governanceApi.patchWorkOrderState(workOrderId, { siblingUpdates: [{ id: itemId, status: nextStatus }] });
    await loadState();
  };

  const chip = 'inline-flex items-center gap-1 rounded-full border px-2 h-6 text-[11px] font-semibold whitespace-nowrap transition';

  return (
    <div className="relative px-5 pt-2" data-testid="governance-strip">
      {/* Resting line: one row, never taller than 32px */}
      <div
        className={`flex items-center gap-2 h-8 rounded-lg border px-2 text-[11px] ${
          attention ? 'border-amber-300 bg-amber-50/70' : 'border-line bg-white'
        }`}
      >
        <Button
          variant="ghost"
          className="min-w-0"
          onClick={() => toggle('settings')}
          title={`${state.recommendation.reason}\n${state.recommendation.delegationTip}`}
          aria-expanded={panel === 'settings'}
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0 text-brand" />
          <span className="font-semibold text-stone-800 shrink-0">{personaShort}</span>
          <span className="text-stone-300">·</span>
          <span className={`truncate ${state.riskFlags.length > 0 ? 'text-rose-700 font-medium' : ''}`}>
            {state.riskFlags.length > 0 ? `深审：${state.riskFlags.map(riskLabel).join('、')}` : '常规审查'}
          </span>
          {state.styleProbeMode && (
            <>
              <span className="text-stone-300">·</span>
              <span className="shrink-0 text-violet-700">{state.selectedStyleEntry ? '风格已定' : '先出小样'}</span>
            </>
          )}
        </Button>
        {totalSiblings > 0 && (
          <button
            type="button"
            onClick={() => toggle('siblings')}
            className="hidden sm:inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 h-6 text-stone-500 hover:bg-canvas hover:text-stone-800"
          >
            <GitBranch className="w-3 h-3" />
            连带核查 {checkedSiblings}/{totalSiblings}
          </button>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {state.circuitBreakerTriggered && (
            <button
              type="button"
              onClick={() => toggle('breaker')}
              className={`${chip} border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200`}
            >
              <AlertTriangle className="w-3 h-3" />
              已返工 {state.reworkCount} 轮，请拍板
            </button>
          )}
          {deliveryFresh && (
            <button
              type="button"
              onClick={() => toggle('delivery')}
              className={`${chip} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
            >
              <CheckCircle2 className="w-3 h-3" />
              AI 交付说明
            </button>
          )}
          <Button
            variant="ghost"
            size="xs"
            icon={SlidersHorizontal}
            iconOnly
            onClick={() => toggle('settings')}
            title="AI 协同设置"
            aria-label="AI 协同设置"
          />
        </div>
      </div>

      {/* Popover: overlays the canvas, takes no layout height */}
      {panel && (
        <>
          <button
            type="button"
            aria-label="关闭"
            className="fixed inset-0 z-30 cursor-default"
            onClick={() => setPanel(null)}
          />
          <div className="ui-pop absolute left-5 right-5 top-full z-40 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-white p-3.5 shadow-xl">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5 text-[11px]">
                {(
                  [
                    ...(state.circuitBreakerTriggered ? [['breaker', '返工拍板']] : []),
                    ...(state.humanDeliveryCard ? [['delivery', '交付说明']] : []),
                    ['settings', '协同设置'],
                    ['siblings', `连带核查 ${checkedSiblings}/${totalSiblings}`],
                  ] as Array<[PanelKey, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPanel(key)}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      panel === key ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Button variant="ghost" iconOnly icon={X} title="收起" onClick={() => setPanel(null)} />
            </div>

            {panel === 'breaker' && (
              <div className="space-y-2.5">
                <p className="text-xs text-stone-700">
                  这张协作工单已经返工 {state.reworkCount} 轮还没通过。继续让 AI 来回改容易越改越偏，请直接选一个处理方式：
                </p>
                <input
                  type="text"
                  value={breakerNote}
                  onChange={e => setBreakerNote(e.target.value)}
                  placeholder="选填：一句话说明，例如「边角样式下期再改，主流程先过」"
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-brand focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  <Button variant="success" disabled={busy} icon={Check} onClick={() => handleCircuitBreaker('force_pass_with_todo')}>
                    带建议通过，次要问题转待办
                  </Button>
                  <Button disabled={busy} onClick={() => handleCircuitBreaker('final_locked_rework')}>
                    给出明确改法，再修最后一轮
                  </Button>
                  <Button disabled={busy} onClick={() => handleCircuitBreaker('switch_persona')}>
                    换 Codex 严谨档重派
                  </Button>
                </div>
              </div>
            )}

            {panel === 'delivery' && state.humanDeliveryCard && (
              <div className="grid grid-cols-1 gap-2 text-xs md:grid-cols-3">
                {(
                  [
                    ['用户能看到的变化', state.humanDeliveryCard.visibleChanges],
                    ['一起对齐的页面', state.humanDeliveryCard.alignedSiblings],
                    ['需要你拍板的', state.humanDeliveryCard.pendingDecisions || '没有，核对预览无误即可验收'],
                  ] as const
                ).map(([title, body]) => (
                  <div key={title} className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                    <div className="mb-0.5 text-[11px] font-bold text-emerald-800">{title}</div>
                    <div className="leading-relaxed text-stone-800">{body}</div>
                  </div>
                ))}
                {state.humanDeliveryCard.submittedAt && (
                  <div className="text-[11px] text-stone-400 md:col-span-3">
                    提交于 {new Date(state.humanDeliveryCard.submittedAt).toLocaleString('zh-CN')}
                  </div>
                )}
              </div>
            )}

            {panel === 'settings' && (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="mb-1 font-semibold text-stone-700">派给哪个模型</div>
                  <div className="flex flex-wrap gap-1.5">
                    {PERSONA_OPTIONS.map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={busy}
                        onClick={() => void patch({ modelPersona: opt.id }, `已切换为：${opt.label}`)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                          state.modelPersona === opt.id
                            ? 'border-brand bg-brand-ink text-white'
                            : 'border-line bg-white text-stone-600 hover:bg-canvas'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 flex items-start gap-1 text-[11px] text-stone-500">
                    <Zap className="mt-0.5 w-3 h-3 shrink-0 text-amber-600" />
                    推荐 {state.recommendation.personaLabel}：{state.recommendation.delegationTip}
                  </p>
                </div>

                <div>
                  <div className="mb-1 flex items-center gap-1 font-semibold text-stone-700">
                    <ShieldAlert className="w-3.5 h-3.5 text-stone-400" />
                    高风险内容（勾选后 AI 必须逐条核对深审清单）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {state.riskFlagOptions.map(r => {
                      const on = state.riskFlags.includes(r.key);
                      return (
                        <label
                          key={r.key}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                            on ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-line bg-white text-stone-600'
                          }`}
                          title={r.deepChecks.join('\n')}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={busy}
                            onChange={() => handleToggleRisk(r.key)}
                            className="h-3 w-3 rounded border-stone-300 text-brand"
                          />
                          {r.label}
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-stone-400">标签和清单在「项目配置 → 项目规范 → 业务语言与字段 → 业务字典与字段枚举 → 高风险标签」维护。
                    <a className="ml-1 underline" href={`?project=${encodeURIComponent(projectId)}&tab=settings&section=dictionaries`}>打开业务字典</a></p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-stone-700">
                    <input
                      type="checkbox"
                      checked={state.styleProbeMode}
                      disabled={busy}
                      onChange={() =>
                        void patch(
                          { styleProbeMode: !state.styleProbeMode },
                          state.styleProbeMode ? '已关闭先出小样' : '已开启：AI 会先出 2~3 版主视觉小样'
                        )
                      }
                      className="rounded border-stone-300 text-brand"
                    />
                    <Palette className="w-3.5 h-3.5 text-violet-600" />
                    先出 2~3 版主视觉小样，选定后再铺开
                  </label>
                  {state.styleProbeMode && state.selectedStyleEntry && (
                    <Badge tone="info">已选定：{state.selectedStyleEntry}</Badge>
                  )}
                  {state.styleProbeMode && selectedPageId && (
                    <Button
                      disabled={busy}
                      icon={Check}
                      onClick={() =>
                        void patch(
                          { selectedStyleEntry: selectedEntryFile || '当前主屏方案' },
                          `已选定风格：${selectedEntryFile || '当前主屏方案'}`,
                          true
                        )
                      }
                    >
                      用当前这屏的风格
                    </Button>
                  )}
                </div>

                {selectedPageId && (
                  <div className="flex flex-wrap gap-2 border-t border-stone-100 pt-2.5">
                    <Button icon={MessageSquareQuote} onClick={() => setCopyModalOpen(true)}>
                      润色当前页文案
                    </Button>
                  </div>
                )}
              </div>
            )}

            {panel === 'siblings' && (
              <div className="space-y-1.5">
                <div className="text-[11px] text-stone-500">
                  根据页面跳转和跨端关系自动列出，点一下切换：待核对 → 已同步 → 无需改动
                </div>
                {state.siblingChecklist.length === 0 ? (
                  <div className="py-2 text-xs text-stone-400">协作工单关联需求或页面后会自动列出上下游和跨端页面。</div>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
                    {state.siblingChecklist.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void handleToggleSiblingItem(item.id, item.status)}
                        className={`flex items-start gap-2 rounded-lg border p-2 text-left transition ${
                          item.status === 'checked'
                            ? 'border-emerald-200 bg-emerald-50/50'
                            : item.status === 'not_applicable'
                              ? 'border-stone-200 bg-stone-50 opacity-70'
                              : 'border-line bg-white hover:border-brand/50'
                        }`}
                      >
                        <Badge
                          tone={item.status === 'checked' ? 'success' : item.status === 'not_applicable' ? 'neutral' : 'warning'}
                          className="mt-0.5"
                        >
                          {item.status === 'checked' ? '已同步' : item.status === 'not_applicable' ? '无需改' : '待核对'}
                        </Badge>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-stone-900">{item.label}</div>
                          <div className="mt-0.5 text-[11px] leading-snug text-stone-500">{item.detail}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {selectedPageId && (
        <CopyHumanizerModal
          open={copyModalOpen}
          pageId={selectedPageId}
          onClose={() => setCopyModalOpen(false)}
          onApplied={onRefreshPageDraft}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
