import React, { useMemo, useState } from 'react';
import {
  arePagesCrossEndpoint,
  EXTERNAL_ENTRY_OPTIONS,
  FLOW_ACTION_OPTIONS,
  getExternalEntryLabel,
  type FlowActionType,
  type FlowExternalEntryType,
  type FlowSourceType,
  type PageFlowRule,
} from '@persim/shared';
import {
  ArrowUpRight,
  CornerUpLeft,
  GitBranch,
  Loader2,
  MessageSquare,
  Plus,
  Rocket,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ReviewPage } from './types';
import { confirmMessage } from '../components/ui/feedback';
import type { DownstreamJumpItem, UpstreamJumpItem } from './MobilePageSpecPanel';
import { PageHoverPreviewTrigger } from './PageHoverPreview';

function cleanRuleText(raw?: string | null): string {
  return String(raw ?? '')
    .replace(/\*\*/g, '')
    .replace(/^\s*[-*•]\s*/, '')
    .trim();
}

interface FlowRulesSectionProps {
  projectId: string;
  pageId: string;
  currentRequirementId?: string | null;
  activeEntryCode?: string;
  allPages: ReviewPage[];
  flowRules: PageFlowRule[];
  legacyUpstream?: UpstreamJumpItem[];
  legacyDownstream?: DownstreamJumpItem[];
  canEdit?: boolean;
  onFlowRulesChanged?: (next: PageFlowRule[]) => void;
  onSelectPage: (pageId: string) => void;
}

const ACTION_BADGE_STYLE: Record<FlowActionType, string> = {
  forward: 'border-sky-200 bg-sky-50 text-sky-700',
  return_to_source: 'border-violet-200 bg-violet-50 text-violet-700',
  toast_stay: 'border-amber-200 bg-amber-50 text-amber-800',
  stay_end: 'border-slate-200 bg-slate-100 text-slate-600',
};

export async function deleteReviewFlowRule(projectId: string, ruleId: string, rules: PageFlowRule[]) {
  // v2.13.1: send the child branches this reader can see; the server refuses (409) if the live tree has
  // others (e.g. unpublished drafts) instead of silently deleting them along with the parent.
  const expectedDescendantIds: string[] = [];
  const queue = [ruleId];
  while (queue.length) {
    const parent = queue.shift()!;
    for (const r of rules) {
      if (r.parentRuleId === parent && !expectedDescendantIds.includes(r.id)) {
        expectedDescendantIds.push(r.id);
        queue.push(r.id);
      }
    }
  }
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/flow-rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    // Exactly which rules (this one + its branches) the reader saw, at which version.
    body: JSON.stringify({
      expectedDescendantIds,
      expectedVersions: Object.fromEntries(
        [ruleId, ...expectedDescendantIds].map(id => [id, rules.find(r => r.id === id)?.updatedAt ?? ''])
      ),
    }),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    if (res.status === 409) {
      throw new Error('这条规则在发布后又改过（或草稿里新增了分支），为避免误删未发布的内容，请到工作台草稿中确认后再删除。');
    }
    if (res.status === 428) {
      throw new Error('页面内容已更新，请刷新页面后再删除。');
    }
    throw new Error(error.message || error.error || `删除失败 (${res.status})`);
  }
  const { affectedRuleIds } = await res.json() as { affectedRuleIds: string[] };
  const deleted = new Set(affectedRuleIds);
  return rules.filter(rule => !deleted.has(rule.id));
}

export const FlowRulesSection: React.FC<FlowRulesSectionProps> = ({
  projectId,
  pageId,
  currentRequirementId,
  activeEntryCode,
  allPages,
  flowRules,
  legacyUpstream = [],
  legacyDownstream = [],
  canEdit = false,
  onFlowRulesChanged,
  onSelectPage,
}) => {
  const [composerOpen, setComposerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  // Form state
  const [scenarioName, setScenarioName] = useState('主流程');
  const [parentRuleId, setParentRuleId] = useState('');
  const [sourceType, setSourceType] = useState<FlowSourceType>('page');
  const [sourcePageId, setSourcePageId] = useState('');
  const [externalEntryType, setExternalEntryType] = useState<FlowExternalEntryType>('qrcode');
  const [externalEntryLabel, setExternalEntryLabel] = useState('');
  const [triggerLabel, setTriggerLabel] = useState('');
  const [conditionExpr, setConditionExpr] = useState('');
  const [actionType, setActionType] = useState<FlowActionType>('forward');
  const [targetPageId, setTargetPageId] = useState('');
  const [feedbackText, setFeedbackText] = useState('');
  const [paramsNote, setParamsNote] = useState('');

  const pageMap = useMemo(() => new Map(allPages.map(p => [p.id, p])), [allPages]);
  const currentPage = pageMap.get(pageId);
  const sameEndpointPages = useMemo(() => allPages.filter(p => p.id !== pageId &&
    !arePagesCrossEndpoint(currentPage?.code ?? '', currentPage?.endpointId, p.code, p.endpointId)),
    [allPages, pageId, currentPage]);

  // Rules owned by this page (entries + triggers/conditions)
  const pageRules = useMemo(
    () => flowRules.filter(r => r.pageId === pageId),
    [flowRules, pageId]
  );

  // Incoming rules from OTHER pages that jump forward to this page
  const incomingFromOthers = useMemo(
    () =>
      flowRules.filter(
        r => r.pageId !== pageId && r.actionType === 'forward' && r.targetPageId === pageId
      ),
    [flowRules, pageId]
  );

  // Deduplicated entry scenarios for Section 1 ("入口场景")
  const entryScenarios = useMemo(() => {
    const list: Array<{
      key: string;
      scenarioName: string;
      sourceType: FlowSourceType;
      sourcePageId?: string | null;
      sourceCode?: string;
      sourceTitle?: string;
      externalType?: string;
      externalLabel?: string;
      triggerLabel?: string;
      paramsNote?: string;
    }> = [];
    const seen = new Set<string>();

    // 1. Explicit entries declared on this page's rules
    for (const r of pageRules) {
      if (r.sourceType === 'external') {
        const label = getExternalEntryLabel(r.externalEntryType, r.externalEntryLabel);
        const key = `ext:${r.scenarioName}:${r.externalEntryType}:${label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({
          key,
          scenarioName: r.scenarioName || '主流程',
          sourceType: 'external',
          externalType: r.externalEntryType,
          externalLabel: label,
          paramsNote: r.paramsNote,
        });
      } else if (r.sourcePageId) {
        const sp = pageMap.get(r.sourcePageId);
        const key = `pg:${r.scenarioName}:${r.sourcePageId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({
          key,
          scenarioName: r.scenarioName || '主流程',
          sourceType: 'page',
          sourcePageId: r.sourcePageId,
          sourceCode: r.sourcePageCode || sp?.code,
          sourceTitle: r.sourcePageTitle || sp?.title,
          paramsNote: r.paramsNote,
        });
      }
    }

    // 2. Incoming forward rules from other pages targeting this page
    for (const r of incomingFromOthers) {
      const sp = pageMap.get(r.pageId);
      const key = `pg:${r.scenarioName}:${r.pageId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        key,
        scenarioName: r.scenarioName || '主流程',
        sourceType: 'page',
        sourcePageId: r.pageId,
        sourceCode: sp?.code,
        sourceTitle: sp?.title,
        triggerLabel: [r.triggerLabel, r.conditionExpr].filter(Boolean).join(' · '),
        paramsNote: r.paramsNote,
      });
    }

    // 3. Fallback to legacy upstream if no structured flow rules exist yet
    if (list.length === 0 && legacyUpstream.length > 0) {
      for (const u of legacyUpstream) {
        if (!u.sourcePageId) continue;
        const key = `legacy:${u.sourcePageId}:${u.triggerLabel ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({
          key,
          scenarioName: '历史连线',
          sourceType: 'page',
          sourcePageId: u.sourcePageId,
          sourceCode: u.sourceCode,
          sourceTitle: u.sourceTitle,
          triggerLabel: u.triggerLabel,
        });
      }
    }

    return list;
  }, [pageRules, incomingFromOthers, legacyUpstream, pageMap]);

  // Group this page's top-level rules by triggerLabel, and index nested child rules by parentRuleId
  const { triggerGroups, childrenByParentId } = useMemo(() => {
    const groups = new Map<string, PageFlowRule[]>();
    const childrenMap = new Map<string, PageFlowRule[]>();
    const pageRuleIds = new Set(pageRules.map(r => r.id));

    for (const r of pageRules) {
      if (r.parentRuleId && pageRuleIds.has(r.parentRuleId)) {
        const arr = childrenMap.get(r.parentRuleId) ?? [];
        arr.push(r);
        childrenMap.set(r.parentRuleId, arr);
        continue;
      }
      const hasOutcome =
        Boolean(r.triggerLabel) ||
        Boolean(r.conditionExpr) ||
        Boolean(r.targetPageId) ||
        Boolean(r.feedbackText) ||
        r.actionType !== 'forward';
      if (!hasOutcome) continue;
      const key = r.triggerLabel.trim() || '页面默认交互';
      const arr = groups.get(key) ?? [];
      arr.push(r);
      groups.set(key, arr);
    }
    return { triggerGroups: [...groups.entries()], childrenByParentId: childrenMap };
  }, [pageRules]);

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!triggerLabel.trim() && sourceType !== 'external') {
      setFormError('请填写触发控件/动作，或选择外部入口');
      return;
    }
    if (actionType === 'forward' && !targetPageId) {
      setFormError('正向跳转请选择目标页面');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/flow-rules`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageId,
          requirementId: currentRequirementId ?? null,
          parentRuleId: parentRuleId || null,
          entryCode: activeEntryCode || '',
          scenarioName: scenarioName.trim() || '主流程',
          sourceType,
          sourcePageId: sourceType === 'page' ? sourcePageId || null : null,
          externalEntryType: sourceType === 'external' ? externalEntryType : '',
          externalEntryLabel: sourceType === 'external' ? externalEntryLabel.trim() : '',
          triggerLabel: triggerLabel.trim(),
          conditionExpr: conditionExpr.trim(),
          actionType,
          targetPageId: actionType === 'forward' ? targetPageId || null : null,
          feedbackText: feedbackText.trim(),
          paramsNote: paramsNote.trim(),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(err.message || err.error || `保存失败 (${res.status})`);
      }
      const data = (await res.json()) as { rule: PageFlowRule };
      onFlowRulesChanged?.([...flowRules, data.rule]);
      setTriggerLabel('');
      setConditionExpr('');
      setFeedbackText('');
      setParamsNote('');
      setTargetPageId('');
      setParentRuleId('');
      setComposerOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (deletingId) return;
    // v2.13: a rule (and its child branches) also drives the page graph — confirm before removing.
    const hasChildren = flowRules.some(r => r.parentRuleId === ruleId);
    const ok = await confirmMessage(
      hasChildren ? '删除这条跳转规则？\n它下面的子分支会一起删除，页面关系网同步更新。' : '删除这条跳转规则？\n页面关系网会同步移除对应连线。',
      { confirmLabel: '删除', danger: true }
    );
    if (!ok) return;
    setFormError('');
    setDeletingId(ruleId);
    try {
      const remaining = await deleteReviewFlowRule(projectId, ruleId, flowRules);
      onFlowRulesChanged?.(remaining);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-3">
      {formError && <div className="text-[11px] font-medium text-rose-600">{formError}</div>}
      {/* 1. Entry Scenarios (External + Page Entries) */}
      <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
            <Rocket className="h-3.5 w-3.5 text-emerald-600" />
            <span>入口场景（从哪来）</span>
            <span className="rounded-full bg-white px-1.5 py-0.2 font-mono text-[10px] text-slate-500 border border-slate-200">
              {entryScenarios.length}
            </span>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => setComposerOpen(v => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-review-200 bg-white px-2 py-0.5 text-[11px] font-medium text-review-700 transition hover:bg-review-50 cursor-pointer"
            >
              {composerOpen ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
              <span>{composerOpen ? '收起' : '新增规则'}</span>
            </button>
          )}
        </div>

        {entryScenarios.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-400">
            暂未声明入口来源（可点击「新增规则」添加外部入口或上游来源页）
          </div>
        ) : (
          <div className="space-y-1.5">
            {entryScenarios.map(en => (
              <div
                key={en.key}
                className="flex flex-col gap-1 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                    {en.scenarioName}
                  </span>
                  {en.paramsNote && (
                    <span className="truncate font-mono text-[10px] text-slate-400" title={en.paramsNote}>
                      参数：{en.paramsNote}
                    </span>
                  )}
                </div>
                {en.sourceType === 'external' ? (
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-800">
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      外部入口
                    </span>
                    <span className="truncate">{en.externalLabel}</span>
                  </div>
                ) : en.sourcePageId ? (
                  <PageHoverPreviewTrigger
                    projectId={projectId}
                    target={{
                      pageId: en.sourcePageId,
                      code: en.sourceCode || '页面',
                      title: en.sourceTitle || '来源页面',
                      triggerLabel: cleanRuleText(en.triggerLabel),
                      note: cleanRuleText(en.paramsNote),
                    }}
                    onSelectPage={onSelectPage}
                    className="group flex items-center gap-1.5 text-left text-[11.5px] text-slate-700 hover:text-review-700 cursor-pointer"
                  >
                    <span className="shrink-0 rounded bg-review-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-review-700">
                      {en.sourceCode || '页面'}
                    </span>
                    <span className="truncate font-medium">{en.sourceTitle || '来源页面'}</span>
                    {en.triggerLabel && (
                      <span className="truncate text-[10.5px] text-slate-400">· {cleanRuleText(en.triggerLabel)}</span>
                    )}
                  </PageHoverPreviewTrigger>
                ) : (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-slate-600">
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                      {en.sourceCode || '页面'}
                    </span>
                    <span className="truncate font-medium">{en.sourceTitle || '来源页面'}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inline Composer for Adding a Flow / Condition Rule */}
      {composerOpen && canEdit && (
        <form
          onSubmit={e => void handleCreateRule(e)}
          className="space-y-2.5 rounded-xl border border-review-200 bg-review-50/40 p-3 text-xs"
        >
          <div className="font-semibold text-review-900">新增场景流转 / 条件分支</div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">场景泳道名</label>
              <input
                type="text"
                value={scenarioName}
                onChange={e => setScenarioName(e.target.value)}
                placeholder="如：主流程 / 下单选地址"
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">入口来源类型</label>
              <select
                value={sourceType}
                onChange={e => setSourceType(e.target.value as FlowSourceType)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              >
                <option value="page">系统内页面进入</option>
                <option value="external">外部入口（扫码/打开APP等）</option>
              </select>
            </div>
          </div>

          {pageRules.length > 0 && (
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">上级父分支（可选，用于浮层/二次确认子分支）</label>
              <select
                value={parentRuleId}
                onChange={e => setParentRuleId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              >
                <option value="">作为顶层规则</option>
                {pageRules
                  .filter(pr => !pr.parentRuleId)
                  .map(pr => (
                    <option key={pr.id} value={pr.id}>
                      {cleanRuleText(pr.triggerLabel) || '交互'} {pr.conditionExpr ? `· ${cleanRuleText(pr.conditionExpr)}` : ''}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {sourceType === 'external' ? (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[10.5px] font-medium text-slate-600">外部入口方式</label>
                <select
                  value={externalEntryType}
                  onChange={e => setExternalEntryType(e.target.value as FlowExternalEntryType)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
                >
                  {EXTERNAL_ENTRY_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] font-medium text-slate-600">入口说明</label>
                <input
                  type="text"
                  value={externalEntryLabel}
                  onChange={e => setExternalEntryLabel(e.target.value)}
                  placeholder="如：扫描门店活动二维码"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">来源页面（可选）</label>
              <select
                value={sourcePageId}
                onChange={e => setSourcePageId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              >
                <option value="">不限定来源页</option>
                {sameEndpointPages.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.title}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">触发控件 / 动作</label>
              <input
                type="text"
                value={triggerLabel}
                onChange={e => setTriggerLabel(e.target.value)}
                placeholder="如：点击【去支付】"
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">约束条件（可选）</label>
              <input
                type="text"
                value={conditionExpr}
                onChange={e => setConditionExpr(e.target.value)}
                placeholder="如：选微信支付 / 产品端未绑定"
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-medium text-slate-600">执行结果类型</label>
            <select
              value={actionType}
              onChange={e => setActionType(e.target.value as FlowActionType)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
            >
              {FLOW_ACTION_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {actionType === 'forward' && (
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">跳转目标页面</label>
              <select
                value={targetPageId}
                onChange={e => setTargetPageId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              >
                <option value="">选择目标页面…</option>
                {sameEndpointPages.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.title}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">
                {actionType === 'toast_stay'
                  ? '提示/弹窗文案'
                  : actionType === 'return_to_source'
                    ? '返回与回传说明'
                    : '补充说明（可选）'}
              </label>
              <input
                type="text"
                value={feedbackText}
                onChange={e => setFeedbackText(e.target.value)}
                placeholder={
                  actionType === 'toast_stay'
                    ? '如：3s提示：当前产品端已绑定'
                    : actionType === 'return_to_source'
                      ? '如：返回下单页并回传 addressId'
                      : '可选说明'
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-medium text-slate-600">传参 / 前提（可选）</label>
              <input
                type="text"
                value={paramsNote}
                onChange={e => setParamsNote(e.target.value)}
                placeholder="如：orderId / 需登录"
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-review-400 focus:outline-none"
              />
            </div>
          </div>


          <div className="flex justify-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 rounded-lg bg-review-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-review-700 disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>保存规则</span>
            </button>
          </div>
        </form>
      )}

      {/* 2. Trigger-Grouped Condition Branch Decision Tree */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
            <GitBranch className="h-3.5 w-3.5 text-review-600" />
            <span>交互与条件分支</span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.2 font-mono text-[10px] text-slate-500">
              {pageRules.length > 0 ? pageRules.length : legacyDownstream.length}
            </span>
          </div>
        </div>

        {triggerGroups.length > 0 ? (
          <div className="space-y-2.5">
            {triggerGroups.map(([trigger, rules]) => (
              <div key={trigger} className="rounded-lg border border-slate-200/80 bg-slate-50/50 p-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <span className="h-2 w-2 rounded-full bg-review-500" />
                  <span>{cleanRuleText(trigger)}</span>
                </div>
                <div className="space-y-1.5 pl-2.5 border-l-2 border-review-200/80">
                  {rules.map((r, idx) => {
                    const targetPage = r.targetPageId ? pageMap.get(r.targetPageId) : null;
                    const isEntryHighlighted =
                      Boolean(activeEntryCode) && Boolean(r.entryCode) && r.entryCode === activeEntryCode;
                    const actionOpt = FLOW_ACTION_OPTIONS.find(o => o.value === r.actionType);
                    const condText = cleanRuleText(r.conditionExpr);
                    const feedbackClean = cleanRuleText(r.feedbackText);
                    const paramsClean = cleanRuleText(r.paramsNote);
                    return (
                      <div
                        key={r.id}
                        className={[
                          'group relative rounded-lg border bg-white px-2.5 py-2 text-[12px] transition',
                          isEntryHighlighted
                            ? 'border-amber-300 ring-1 ring-amber-200'
                            : 'border-slate-200/80',
                        ].join(' ')}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {condText && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                {rules.length > 1 ? `情况${idx + 1} · ` : ''}
                                {condText}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${ACTION_BADGE_STYLE[r.actionType]}`}
                            >
                              {r.actionType === 'forward' && <ArrowUpRight className="h-2.5 w-2.5" />}
                              {r.actionType === 'return_to_source' && <CornerUpLeft className="h-2.5 w-2.5" />}
                              {r.actionType === 'toast_stay' && <MessageSquare className="h-2.5 w-2.5" />}
                              {r.actionType === 'stay_end' && <Square className="h-2.5 w-2.5" />}
                              <span>{actionOpt?.shortLabel || r.actionType}</span>
                            </span>
                            {r.entryCode && (
                              <span className="rounded bg-amber-50 px-1 py-0.5 font-mono text-[9.5px] font-semibold text-amber-800">
                                {r.entryCode}
                              </span>
                            )}
                          </div>
                          {canEdit && (
                            <button aria-label="删除此规则"
                              type="button"
                              disabled={deletingId === r.id}
                              onClick={() => void handleDeleteRule(r.id)}
                              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer"
                              title="删除此规则"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {/* Outcome Body */}
                        <div className="mt-1.5 space-y-1">
                          {r.actionType === 'forward' && (r.targetPageId || r.targetPageCode) && (
                            r.targetPageId ? (
                              <PageHoverPreviewTrigger
                                projectId={projectId}
                                target={{
                                  pageId: r.targetPageId,
                                  code: r.targetEntryCode || r.targetPageCode || targetPage?.code,
                                  title: r.targetPageTitle || targetPage?.title,
                                  triggerLabel: cleanRuleText(trigger),
                                  note: paramsClean || feedbackClean,
                                }}
                                onSelectPage={onSelectPage}
                                className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50/70 px-2 py-0.5 text-[11.5px] font-semibold text-sky-800 hover:bg-sky-100 transition cursor-pointer"
                              >
                                <span className="font-mono">
                                  {r.targetEntryCode || r.targetPageCode || targetPage?.code}
                                </span>
                                <span>{r.targetPageTitle || targetPage?.title}</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </PageHoverPreviewTrigger>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50/70 px-2 py-0.5 text-[11.5px] font-semibold text-sky-800">
                                <span className="font-mono">{r.targetEntryCode || r.targetPageCode}</span>
                                <span>{r.targetPageTitle}</span>
                              </span>
                            )
                          )}

                          {r.actionType === 'return_to_source' && (
                            <div className="text-[11.5px] font-medium text-violet-800">
                              ↩ 返回来源页
                              {r.sourcePageCode ? `（${r.sourcePageCode} ${r.sourcePageTitle ?? ''}）` : ''}
                              {feedbackClean ? ` · ${feedbackClean}` : ''}
                            </div>
                          )}

                          {r.actionType === 'toast_stay' && feedbackClean && (
                            <div className="rounded-md border border-amber-200/70 bg-amber-50/90 px-2.5 py-1.5 text-[11.5px] font-medium text-amber-950">
                              💬 提示文案：「{feedbackClean}」
                            </div>
                          )}

                          {r.actionType === 'stay_end' && (
                            <div className="text-[11.5px] text-slate-600">
                              ⏹ {feedbackClean || '本页闭环，无后续跳页'}
                            </div>
                          )}

                          {r.actionType === 'forward' && feedbackClean && (
                            <div className="text-[11.5px] text-slate-500">{feedbackClean}</div>
                          )}

                          {paramsClean && (
                            <div className="font-mono text-[10.5px] text-slate-400">
                              传参/前提：{paramsClean}
                            </div>
                          )}

                          {/* Nested child branches (e.g. secondary modal / confirmation actions) */}
                          {(childrenByParentId.get(r.id)?.length ?? 0) > 0 && (
                            <div className="mt-2 space-y-1 border-l-2 border-amber-300/80 pl-2.5">
                              {(childrenByParentId.get(r.id) ?? []).map(child => {
                                const childTarget = child.targetPageId ? pageMap.get(child.targetPageId) : null;
                                const childCond = cleanRuleText(child.conditionExpr);
                                const childTrig = cleanRuleText(child.triggerLabel);
                                const childFb = cleanRuleText(child.feedbackText);
                                return (
                                  <div
                                    key={child.id}
                                    className="group/child flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-amber-200/70 bg-amber-50/40 px-2 py-1 text-[11px]"
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-semibold text-amber-900">
                                        ↳ {childTrig || childCond || '子操作'}
                                      </span>
                                      {childTrig && childCond && (
                                        <span className="rounded bg-white px-1 py-0.2 text-[10px] text-slate-600 border border-slate-200">
                                          {childCond}
                                        </span>
                                      )}
                                      {child.actionType === 'forward' && child.targetPageId && (
                                        <PageHoverPreviewTrigger
                                          projectId={projectId}
                                          target={{
                                            pageId: child.targetPageId,
                                            code: child.targetPageCode || childTarget?.code,
                                            title: child.targetPageTitle || childTarget?.title,
                                            triggerLabel: childTrig,
                                          }}
                                          onSelectPage={onSelectPage}
                                          className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer"
                                        >
                                          <span className="font-mono">{child.targetPageCode || childTarget?.code}</span>
                                          <span>{child.targetPageTitle || childTarget?.title}</span>
                                        </PageHoverPreviewTrigger>
                                      )}
                                      {child.actionType !== 'forward' && childFb && (
                                        <span className="text-slate-600">· {childFb}</span>
                                      )}
                                    </div>
                                    {canEdit && (
                                      <button aria-label="删除子规则"
                                        type="button"
                                        disabled={deletingId === child.id}
                                        onClick={() => void handleDeleteRule(child.id)}
                                        className="opacity-0 group-hover/child:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 rounded p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                        title="删除子规则"
                                      >
                                        <Trash2 className="h-2.5 w-2.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : legacyDownstream.length > 0 ? (
          <div className="space-y-1.5">
            {legacyDownstream.map((d, i) =>
              d.targetPageId ? (
                <PageHoverPreviewTrigger
                  key={d.linkId || `${d.targetPageId}-${i}`}
                  projectId={projectId}
                  target={{
                    pageId: d.targetPageId,
                    code: d.targetCode,
                    title: d.targetTitle,
                    triggerLabel: d.triggerLabel,
                  }}
                  onSelectPage={onSelectPage}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/60 px-2.5 py-1.5 text-left text-[11.5px] transition hover:border-review-300 hover:bg-review-50/40 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800">
                      {d.triggerLabel || '跳转'}
                    </div>
                    <div className="flex items-center gap-1 text-[10.5px] text-slate-500">
                      <span className="font-mono font-semibold text-review-700">{d.targetCode}</span>
                      <span className="truncate">{d.targetTitle}</span>
                    </div>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </PageHoverPreviewTrigger>
              ) : (
                <div
                  key={d.linkId || `broken-${i}`}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/60 px-2.5 py-1.5 text-left text-[11.5px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800">{d.triggerLabel || '跳转'}</div>
                    <div className="flex items-center gap-1 text-[10.5px] text-slate-500">
                      <span className="font-mono font-semibold text-review-700">{d.targetCode}</span>
                      <span className="truncate">{d.targetTitle}</span>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-2.5 py-2.5 text-center text-[11px] text-slate-400">
            本页暂无后续跳转（产品端闭环页）
          </div>
        )}
      </div>
    </div>
  );
};
