import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  Check,
  Copy,
  Edit3,
  Flame,
  History,
  Loader2,
  MapPin,
  MessageSquareQuote,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { MarkdownRenderer } from './MarkdownRenderer';
import { confirmMessage, toast } from '../components/ui/feedback';
import { PageHoverPreviewTrigger } from './PageHoverPreview';
import { useReviewStatusConfig } from './statusConfig';
import { PageSpecEditorDrawer } from '../components/PageSpecEditorDrawer';
import {
  parseSpecSections,
  stripDuplicateLogicHeading,
  type DiffNoteItem,
} from '../lib/page-spec-sections';
import type { PageChangeItem, PageFlowRule, PageNotificationChannel, PageNotificationRule } from '@persim/shared';
import type { ReviewAnnotation, ReviewPage, ReviewRequirementFlow } from './types';

export { parseSpecSections };

export interface UpstreamJumpItem {
  linkId?: string;
  sourcePageId?: string;
  sourceCode?: string;
  sourceTitle?: string;
  sourceEndpointId?: string | null;
  sourceEndpointName?: string | null;
  sourceRequirementId?: string;
  sourceRequirementCode?: string;
  triggerLabel?: string;
  linkType?: string;
  requirementId?: string | null;
}

export interface DownstreamJumpItem {
  linkId?: string;
  targetPageId?: string | null;
  targetCode?: string;
  targetTitle?: string;
  targetEndpointId?: string | null;
  targetEndpointName?: string | null;
  targetRequirementId?: string;
  targetRequirementCode?: string;
  triggerLabel?: string;
  linkType?: string;
  requirementId?: string | null;
  broken?: boolean;
}

const SPEC_QUICK_SNIPPETS: Array<{ label: string; snippet: string }> = [
  { label: '+ 改版要点', snippet: '\n## 本次改动\n- **[文案]**：原「立即支付」改为「确认并支付」\n- **[新增]**：补充期望上门时间回显\n' },
  { label: '+ 触发通知', snippet: '\n## 关联通知\n- **[站内消息] 订单创建成功**：订单已创建，请在30分钟内完成支付\n' },
  { label: '+ 校验文案', snippet: '\n## 校验与文案\n- **触发场景**：提示文案内容\n' },
  { label: '+ 交互规则', snippet: '\n## 交互逻辑与规则\n- **显隐条件**：当数据为空时隐藏该区块\n' },
  { label: '+ 计算公式', snippet: '\n- **计算公式**：`总额 ÷ 周期`（只舍不入，保留两位小数）\n' },
];

export const MobilePageSpecPanel: React.FC<{
  projectId: string;
  pageId: string;
  page?: ReviewPage;
  endpointId?: string | null;
  currentRequirementId?: string | null;
  currentRequirementCode?: string | null;
  activeEntryCode?: string;
  allPages?: ReviewPage[];
  flowRules?: PageFlowRule[];
  onFlowRulesChanged?: (next: PageFlowRule[]) => void;
  flowScopeMode?: 'requirement' | 'global';
  onChangeFlowScopeMode?: (mode: 'requirement' | 'global') => void;
  contextRefPageIds?: Set<string>;
  upstream?: UpstreamJumpItem[];
  downstream?: DownstreamJumpItem[];
  matchingFlows?: ReviewRequirementFlow[];
  activeFlowId?: string | null;
  onOpenFlowStoryboard?: (flowId: string) => void;
  pinnedAnnotations?: ReviewAnnotation[];
  highlightedAnnotationId?: string | null;
  onHoverAnnotation?: (id: string | null) => void;
  onOpenAnnotations?: () => void;
  relatedVersionCount?: number;
  onOpenVersionCompare?: () => void;
  specMd?: string;
  canEditSpec?: boolean;
  onOpenSpecialSpecs?: () => void;
  asDrawer?: boolean;
  onCloseDrawer?: () => void;
  onSpecSaved?: (pageId: string, nextSpecMd: string) => void;
  onChangeItemsSaved?: (pageId: string, next: PageChangeItem[]) => void;
  initialNotifications?: PageNotificationRule[];
  onNotificationsChanged?: (pageId: string, next: PageNotificationRule[]) => void;
  onSelectPage: (pageId: string) => void;
}> = ({
  projectId,
  pageId,
  page,
  endpointId,
  activeEntryCode,
  allPages = [],
  flowRules = [],
  pinnedAnnotations = [],
  highlightedAnnotationId,
  onHoverAnnotation,
  onOpenAnnotations,
  relatedVersionCount = 0,
  onOpenVersionCompare,
  specMd = '',
  canEditSpec = false,
  onOpenSpecialSpecs,
  asDrawer = false,
  onCloseDrawer,
  onSpecSaved,
  onChangeItemsSaved,
  initialNotifications,
  onNotificationsChanged,
  onSelectPage,
}) => {
  const { dictionaries } = useReviewStatusConfig();
  const quickSnippets = useMemo(() => {
    const custom = dictionaries?.specQuickSnippets?.filter(s => s.enabled !== false);
    return custom && custom.length > 0 ? custom : SPEC_QUICK_SNIPPETS;
  }, [dictionaries?.specQuickSnippets]);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<'all' | 'diff' | 'copy' | 'logic'>('all');
  const [specDrawerOpen, setSpecDrawerOpen] = useState(false);

  // Inline PM/Admin spec editing
  const [editing, setEditing] = useState(false);
  const [draftSpec, setDraftSpec] = useState(specMd);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Structured page notifications (from page_notifications table)
  const [localNotifs, setStructuredNotifsState] = useState<PageNotificationRule[]>(initialNotifications ?? []);
  const structuredNotifs = initialNotifications ?? localNotifs;
  const initialNotifsRef = useRef(initialNotifications);
  initialNotifsRef.current = initialNotifications;
  const setStructuredNotifs = (
    update: PageNotificationRule[] | ((prev: PageNotificationRule[]) => PageNotificationRule[]),
    sync = true
  ) => {
    if (initialNotifsRef.current) {
      const next = typeof update === 'function' ? update(initialNotifsRef.current) : update;
      if (sync) onNotificationsChanged?.(pageId, next);
      return;
    }
    setStructuredNotifsState(prev => (typeof update === 'function' ? update(prev) : update));
  };

  const [notifComposerOpen, setNotifComposerOpen] = useState(false);
  const [notifChannel, setNotifChannel] = useState<PageNotificationChannel>('in_app');
  const [notifTrigger, setNotifTrigger] = useState('');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifTargetPageId, setNotifTargetPageId] = useState('');
  const [savingNotif, setSavingNotif] = useState(false);

  useEffect(() => {
    setDraftSpec(specMd);
    setEditing(false);
    setSaveError(null);
    setPanelTab('all');
    setNotifComposerOpen(false);
    if (initialNotifsRef.current) {
      setStructuredNotifs(initialNotifsRef.current, false);
      return;
    }
    let cancelled = false;
    fetch(`/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}/notifications`, {
      credentials: 'include',
    })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { notifications?: PageNotificationRule[] } | null) => {
        if (!cancelled && d?.notifications) setStructuredNotifs(d.notifications, false);
      })
      .catch(() => {
        if (!cancelled) setStructuredNotifs([], false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, pageId, specMd]);

  const handleAddNotif = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifBody.trim() && !notifTitle.trim()) return;
    setSavingNotif(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}/notifications`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: notifChannel,
            triggerEvent: notifTrigger.trim() || '操作成功',
            title: notifTitle.trim(),
            bodyTemplate: notifBody.trim(),
            targetPageId: notifTargetPageId || null,
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { notification: PageNotificationRule };
        const tp = notifTargetPageId ? allPages.find(p => p.id === notifTargetPageId) : undefined;
        setStructuredNotifs(prev => [
          ...prev,
          {
            ...data.notification,
            targetPageCode: tp?.code,
            targetPageTitle: tp?.title,
          },
        ]);
        setNotifTrigger('');
        setNotifTitle('');
        setNotifBody('');
        setNotifTargetPageId('');
        setNotifComposerOpen(false);
      } else throw new Error(`保存通知规则失败（${res.status}）`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存通知规则失败，请重试', { tone: 'error' });
    } finally {
      setSavingNotif(false);
    }
  };

  const handleDeleteNotif = async (notifId: string) => {
    if (
      !(await confirmMessage('删除这条通知规则？该规则将不再出现在本页的通知说明中。', {
        confirmLabel: '删除',
        danger: true,
      }))
    ) {
      return;
    }
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}/notifications/${encodeURIComponent(notifId)}`,
        { method: 'DELETE', credentials: 'include' }
      );
      if (!res.ok) throw new Error(`删除通知规则失败（${res.status}）`);
      setStructuredNotifs(prev => prev.filter(n => n.id !== notifId));
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除通知规则失败，请重试', { tone: 'error' });
    }
  };

  const { copyItems: rawCopyItems, diffItems: parsedDiffItems, notifItems, logicMd: rawLogicMd } = useMemo(
    () => parseSpecSections(specMd),
    [specMd]
  );

  const logicMd = useMemo(() => stripDuplicateLogicHeading(rawLogicMd), [rawLogicMd]);

  const copyItems = useMemo(() => {
    const toastTexts = new Set(
      flowRules
        .filter(r => r.pageId === pageId && r.actionType === 'toast_stay' && r.feedbackText)
        .map(r => r.feedbackText.replace(/\*\*/g, '').trim())
    );
    return rawCopyItems.filter(it => !toastTexts.has(it.copyText.trim()));
  }, [rawCopyItems, flowRules, pageId]);

  const diffItems = useMemo(() => {
    const list: DiffNoteItem[] = [
      ...(page?.changeItems ?? []).map(ci => ({ tag: ci.tag || '变更', text: ci.text })),
      ...parsedDiffItems,
    ];
    const note = (page?.changeNote ?? '').trim();
    if (note && !list.some(d => d.text === note)) {
      const roleTag =
        page?.changeRole === 'new' ? '新增页面' : page?.changeRole === 'modified' ? '本次改动' : '变更说明';
      list.unshift({ tag: roleTag, text: note });
    }
    return list;
  }, [parsedDiffItems, page?.changeItems, page?.changeNote, page?.changeRole]);

  const totalNotifCount = structuredNotifs.length + notifItems.length;
  const hasSpec = copyItems.length > 0 || diffItems.length > 0 || totalNotifCount > 0 || logicMd.length > 0;

  const handleCopy = (text: string, key: string) => {
    try {
      void navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  // Structured 改版要点 inline editor
  const CHANGE_TAGS = ['新增', '修改', '删除', '交互', '文案', '变更'];
  const [itemsEditing, setItemsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<PageChangeItem[]>([]);
  const [baseItems, setBaseItems] = useState<PageChangeItem[]>([]);
  const [savingItems, setSavingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);

  useEffect(() => {
    setItemsEditing(false);
    setItemsError(null);
  }, [pageId]);

  const startItemsEdit = () => {
    const current = page?.changeItems ?? [];
    setBaseItems(current);
    setDraftItems(current.length ? current.map(ci => ({ ...ci })) : [{ tag: '修改', text: '' }]);
    setItemsError(null);
    setItemsEditing(true);
  };

  const handleSaveItems = async () => {
    setSavingItems(true);
    setItemsError(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/change-items`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ changeItems: draftItems.filter(it => it.text.trim()), baseItems }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || `保存失败（HTTP ${res.status}）`);
      }
      const data = (await res.json()) as { changeItems: PageChangeItem[] };
      setItemsEditing(false);
      onChangeItemsSaved?.(pageId, data.changeItems);
    } catch (e) {
      setItemsError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSavingItems(false);
    }
  };

  const handleSaveSpec = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/spec`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ specMd: draftSpec }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error || `保存失败（HTTP ${res.status}）`);
      }
      const data = (await res.json()) as { specMd?: string };
      const saved = data.specMd ?? draftSpec.trim();
      setEditing(false);
      onSpecSaved?.(pageId, saved);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const showDiff = panelTab === 'all' || panelTab === 'diff';
  const showCopy = panelTab === 'all' || panelTab === 'copy';
  const showLogicAndNotif = panelTab === 'all' || panelTab === 'logic';

  const roleBadge =
    page?.changeRole === 'new'
      ? { label: '新增', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' }
      : page?.changeRole === 'modified'
        ? { label: '改版', cls: 'bg-amber-50 text-amber-700 border-amber-200/80' }
        : page?.changeRole === 'context'
          ? { label: '复用', cls: 'bg-slate-100 text-slate-600 border-slate-200/80' }
          : null;

  const openPinCount = pinnedAnnotations.filter(a => a.status === 'open').length;

  const bodyContent = (
    <div className="flex flex-col gap-3">
      {/* Header Card: Screen Identity + Flow Context + Clean Filter Tabs */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs space-y-3">
        {!asDrawer && page && (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-white">
                    {activeEntryCode || page.code}
                  </span>
                  {roleBadge && (
                    <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${roleBadge.cls}`}>
                      {roleBadge.label}
                    </span>
                  )}
                  {relatedVersionCount > 1 && onOpenVersionCompare && (
                    <button
                      type="button"
                      onClick={onOpenVersionCompare}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                    >
                      <History className="h-2.5 w-2.5" />
                      <span>{relatedVersionCount} 个版本</span>
                    </button>
                  )}
                </div>
                <h2 className="mt-1.5 truncate text-[15px] font-bold tracking-tight text-slate-900" title={page.title}>
                  {page.title}
                </h2>
              </div>

              {onOpenAnnotations && pinnedAnnotations.length > 0 && (
                <button
                  type="button"
                  onClick={onOpenAnnotations}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-rose-200/80 bg-rose-50/80 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                  title="查看本页打点评论"
                >
                  <MapPin className="h-3 w-3" />
                  <span>{pinnedAnnotations.length}</span>
                  {openPinCount > 0 && <span className="text-[10px] text-rose-500">({openPinCount}待处理)</span>}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Segmented Tabs + Quick Edit */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap rounded-lg bg-slate-100/90 p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: '全部', count: 0 },
                { id: 'diff', label: '改版要点', count: diffItems.length },
                { id: 'copy', label: '文案提示', count: copyItems.length },
                { id: 'logic', label: '规则通知', count: totalNotifCount },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPanelTab(tab.id)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition cursor-pointer ${
                  panelTab === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0 font-mono text-[9.5px] font-bold ${
                      panelTab === tab.id ? 'bg-slate-100 text-slate-700' : 'bg-slate-200/70 text-slate-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasSpec && (
              <button
                type="button"
                onClick={() => {
                  const parts: string[] = [`# ${activeEntryCode || page?.code || ''} ${page?.title || ''}`.trim()];
                  if (diffItems.length > 0) {
                    parts.push(['## 本次改版要点', ...diffItems.map(d => `- [${d.tag}] ${d.text}`)].join('\n'));
                  }
                  if (copyItems.length > 0) {
                    parts.push(['## 校验提示与文案', ...copyItems.map(c => `- **${c.trigger}**：${c.copyText}`)].join('\n'));
                  }
                  if (logicMd) {
                    parts.push(`## 交互逻辑与页面说明\n${logicMd}`);
                  }
                  if (structuredNotifs.length > 0 || notifItems.length > 0) {
                    parts.push(
                      [
                        '## 关联通知',
                        ...structuredNotifs.map(n => `- [${n.channel}] ${n.triggerEvent}：${n.bodyTemplate || n.title}`),
                        ...notifItems.map(n => `- [${n.channel}] ${n.trigger}：${n.content}`),
                      ].join('\n')
                    );
                  }
                  handleCopy(parts.join('\n\n'), 'spec-md');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                title="一键复制本屏完整规格 Markdown（可直接贴给研发或 AI 助手）"
              >
                {copiedKey === 'spec-md' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    <span className="text-emerald-700">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>复制规格</span>
                  </>
                )}
              </button>
            )}
            {canEditSpec && !editing && (
              <button
                type="button"
                onClick={() => setSpecDrawerOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                title="打开可视化单屏规格编辑器"
              >
                <Edit3 className="h-3 w-3" />
                <span>编辑规格</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Inline Spec Markdown Editor for PM / Admin */}
      {editing ? (
        <section className="rounded-2xl border-2 border-review-400 bg-white p-3.5 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-review-800">编辑本页交互与文案说明</span>
            <button
              aria-label="取消编辑"
              title="取消编辑"
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {quickSnippets.map(s => (
              <button
                key={s.label}
                type="button"
                onClick={() => setDraftSpec(prev => `${prev}${prev ? '\n' : ''}${s.snippet.trim()}`)}
                className="px-2 py-0.5 rounded-md border border-review-200 bg-review-50/70 text-[10px] font-semibold text-review-700 hover:bg-review-100 cursor-pointer"
              >
                {s.label}
              </button>
            ))}
          </div>
          <textarea
            rows={12}
            value={draftSpec}
            onChange={e => setDraftSpec(e.target.value)}
            placeholder={'## 校验与文案\n- **未选时间**：请选择预约服务时间\n\n## 交互逻辑与规则\n- ...'}
            className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-mono text-slate-800 focus:border-review-500 focus:outline-none"
          />
          {saveError && <div className="text-[11px] text-rose-600">{saveError}</div>}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveSpec()}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-review-600 text-white text-xs font-semibold hover:bg-review-700 disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              保存生效
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Card 1: Version Change Diff Highlights (本次改版要点) */}
          {showDiff && (diffItems.length > 0 || itemsEditing || panelTab === 'diff') && (
            <section className="rounded-2xl border border-slate-200/90 border-l-[3px] border-l-rose-500 bg-white p-3.5 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Flame className="h-3.5 w-3.5 text-rose-500" />
                  本次改版要点{page?.versionNum && page.versionNum > 1 ? `（对比 v${page.versionNum - 1}）` : ''}
                </span>
                <span className="flex items-center gap-1.5">
                  {diffItems.length > 0 && (
                    <span className="ui-num rounded-full bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-600">
                      {diffItems.length} 处
                    </span>
                  )}
                  {canEditSpec && !itemsEditing && (
                    <button
                      type="button"
                      onClick={startItemsEdit}
                      className="ui-press inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3" />
                      编辑要点
                    </button>
                  )}
                </span>
              </div>
              {itemsEditing ? (
                <div className="ui-fade space-y-1.5">
                  {draftItems.map((it, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <select
                        value={CHANGE_TAGS.includes(it.tag) ? it.tag : '变更'}
                        onChange={e =>
                          setDraftItems(prev => prev.map((x, i) => (i === idx ? { ...x, tag: e.target.value } : x)))
                        }
                        aria-label="要点类型"
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-[11px] font-semibold text-rose-700"
                      >
                        {CHANGE_TAGS.map(t => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <textarea
                        value={it.text}
                        rows={1}
                        autoFocus={idx === draftItems.length - 1 && !it.text}
                        placeholder="改了什么，例如：提交按钮改为吸底，金额实时计算"
                        onChange={e =>
                          setDraftItems(prev => prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x)))
                        }
                        className="min-h-[32px] flex-1 resize-y rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-rose-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label="删除这条要点"
                        onClick={() => setDraftItems(prev => prev.filter((_, i) => i !== idx))}
                        className="ui-press shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDraftItems(prev => [...prev, { tag: '修改', text: '' }])}
                    className="ui-press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    添加一条
                  </button>
                  {itemsError && <p className="ui-rise text-[11px] text-rose-600">{itemsError}</p>}
                  <div className="flex justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setItemsEditing(false)}
                      className="ui-press rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={savingItems}
                      onClick={() => void handleSaveItems()}
                      className="ui-press inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      {savingItems ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                      保存要点
                    </button>
                  </div>
                  {parsedDiffItems.length > 0 && (
                    <p className="text-[10.5px] text-slate-400">
                      另有 {parsedDiffItems.length} 条来自页面说明，请在右上角「编辑」里修改。
                    </p>
                  )}
                </div>
              ) : diffItems.length > 0 ? (
                <div className="space-y-1.5">
                  {diffItems.map((d, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-xl bg-slate-50/80 px-2.5 py-2 text-xs text-slate-800"
                    >
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 leading-relaxed">
                        <span className="mr-1.5 inline-block rounded bg-rose-50 px-1.5 py-0.2 text-[10px] font-bold text-rose-700 border border-rose-200/70">
                          {d.tag}
                        </span>
                        <span>{d.text}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-3 text-center text-[11px] text-slate-400">
                  {canEditSpec ? '暂未填写改版要点，点击右上角「编辑要点」添加。' : '本页暂无改版要点记录。'}
                </div>
              )}
            </section>
          )}

          {/* Card 2: Interaction Logic & Page Rules (交互逻辑与页面说明) */}
          {showLogicAndNotif && (logicMd || panelTab === 'logic' || (!hasSpec && canEditSpec)) && (
            <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{asDrawer ? '页面字段与交互规则' : '交互逻辑与页面说明'}</span>
                </div>
                {canEditSpec && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    编辑说明
                  </button>
                )}
              </div>
              {logicMd ? (
                <div className="prose prose-xs max-w-none text-slate-700 leading-relaxed [&_h2]:text-xs [&_h2]:font-bold [&_h2]:text-slate-900 [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h3]:text-[11.5px] [&_h3]:font-semibold [&_h3]:text-slate-800 [&_ul]:my-1.5 [&_li]:my-1 [&_p]:my-1.5 [&_code]:text-[11px] [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded">
                  <MarkdownRenderer content={logicMd} />
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-4 text-center text-[11px] text-slate-400">
                  {canEditSpec
                    ? '暂未填写本页交互逻辑与字段规则，点击右上角「编辑说明」快速补充。'
                    : '暂未补充本页交互与字段规则，可结合原型预览查看。'}
                </div>
              )}
            </section>
          )}

          {/* Card 3: Validation Copy & Toast Messages (校验提示与文案) */}
          {showCopy && (copyItems.length > 0 || panelTab === 'copy') && (
            <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <MessageSquareQuote className="h-3.5 w-3.5 text-review-600" />
                  <span className="text-xs font-bold text-slate-800">校验提示与文案</span>
                  {copyItems.length > 0 && (
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                      {copyItems.length}
                    </span>
                  )}
                </div>
                {copyItems.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        copyItems.map(c => `${c.trigger}：${c.copyText}`).join('\n'),
                        'copy-all'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                  >
                    {copiedKey === 'copy-all' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        <span className="text-emerald-700">已复制全部</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>复制全部</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {copyItems.length > 0 ? (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/40">
                  {copyItems.map((it, idx) => {
                    const key = `copy-${idx}`;
                    return (
                      <div
                        key={idx}
                        className="group flex items-start justify-between gap-2.5 px-3 py-2.5 transition hover:bg-white"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[10.5px] font-semibold text-slate-400">{it.trigger}</div>
                          <div className="mt-0.5 text-xs font-medium text-slate-900 leading-relaxed break-words">
                            {it.copyText}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(it.copyText, key)}
                          title="复制该提示文案"
                          className="mt-0.5 shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                        >
                          {copiedKey === key ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span className="text-emerald-700">已复制</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>复制</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-4 text-center text-[11px] text-slate-400">
                  本页暂无独立的校验与提示文案。
                </div>
              )}
            </section>
          )}

          {/* Card 4: Associated Notifications / Push Messages (关联通知) */}
          {showLogicAndNotif && (totalNotifCount > 0 || (canEditSpec && panelTab === 'logic')) && (
            <section className="rounded-2xl border border-slate-200/90 border-l-[3px] border-l-sky-500 bg-white p-3.5 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Bell className="h-3.5 w-3.5 text-sky-600" />
                  <span className="text-xs font-bold text-slate-800">关联通知 / 消息触发</span>
                  {totalNotifCount > 0 && (
                    <span className="rounded-full bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
                      {totalNotifCount}
                    </span>
                  )}
                </div>
                {canEditSpec && (
                  <button
                    type="button"
                    onClick={() => setNotifComposerOpen(v => !v)}
                    className="inline-flex items-center gap-0.5 rounded-md border border-sky-200 bg-sky-50/60 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 hover:bg-sky-100 cursor-pointer"
                  >
                    {notifComposerOpen ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                    <span>{notifComposerOpen ? '收起' : '新增通知'}</span>
                  </button>
                )}
              </div>

              {notifComposerOpen && canEditSpec && (
                <form
                  onSubmit={e => void handleAddNotif(e)}
                  className="mb-2.5 space-y-2 rounded-xl border border-sky-200 bg-sky-50/40 p-2.5 text-xs"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={notifChannel}
                      onChange={e => setNotifChannel(e.target.value as PageNotificationChannel)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                    >
                      <option value="in_app">站内消息</option>
                      <option value="wechat_subscribe">微信订阅消息</option>
                      <option value="push">应用推送</option>
                      <option value="sms">短信</option>
                    </select>
                    <input
                      type="text"
                      value={notifTrigger}
                      onChange={e => setNotifTrigger(e.target.value)}
                      placeholder="触发时机，如：支付成功"
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                    />
                  </div>
                  <input
                    type="text"
                    value={notifTitle}
                    onChange={e => setNotifTitle(e.target.value)}
                    placeholder="消息标题（可选）"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                  <textarea
                    rows={2}
                    value={notifBody}
                    onChange={e => setNotifBody(e.target.value)}
                    placeholder="消息正文模板，如：您的订单 {orderNo} 已派单"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <select
                      value={notifTargetPageId}
                      onChange={e => setNotifTargetPageId(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                    >
                      <option value="">点击消息跳转目标页（可选）</option>
                      {allPages
                        .filter(p => !endpointId || !p.endpointId || p.endpointId === endpointId)
                        .map(p => (
                          <option key={p.id} value={p.id}>
                            {p.code} · {p.title}
                          </option>
                        ))}
                    </select>
                    <button
                      type="submit"
                      disabled={savingNotif}
                      className="shrink-0 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                    >
                      {savingNotif ? '保存中…' : '保存'}
                    </button>
                  </div>
                </form>
              )}

              {totalNotifCount > 0 ? (
                <div className="space-y-2">
                  {structuredNotifs.map(nf => {
                    const chLabel =
                      nf.channel === 'wechat_subscribe'
                        ? '微信订阅'
                        : nf.channel === 'push'
                          ? '应用推送'
                          : nf.channel === 'sms'
                            ? '短信'
                            : '站内消息';
                    const copyId = `notif-${nf.id}`;
                    return (
                      <div key={nf.id} className="group rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                        <div className="mb-1 flex items-center justify-between gap-1.5 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                              {chLabel}
                            </span>
                            <span className="font-semibold text-slate-700">{nf.triggerEvent || '触发通知'}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            {nf.bodyTemplate && (
                              <button
                                type="button"
                                onClick={() => handleCopy(nf.bodyTemplate, copyId)}
                                className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-white hover:text-slate-700 cursor-pointer"
                                title="复制消息模板"
                              >
                                {copiedKey === copyId ? '已复制' : '复制'}
                              </button>
                            )}
                            {canEditSpec && (
                              <button
                                aria-label="删除通知"
                                type="button"
                                onClick={() => void handleDeleteNotif(nf.id)}
                                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 rounded p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="删除通知"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                        {nf.title && <div className="mb-1 text-xs font-bold text-slate-800">{nf.title}</div>}
                        {nf.bodyTemplate && (
                          <div className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-700">
                            {nf.bodyTemplate}
                          </div>
                        )}
                        {nf.targetPageId && (
                          <div className="mt-1.5">
                            <PageHoverPreviewTrigger
                              projectId={projectId}
                              target={{
                                pageId: nf.targetPageId,
                                code: nf.targetPageCode,
                                title: nf.targetPageTitle,
                                triggerLabel: '点击通知跳转',
                              }}
                              onSelectPage={onSelectPage}
                              className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer"
                            >
                              <span>点击跳转：</span>
                              <span className="font-mono">{nf.targetPageCode || '目标页'}</span>
                              <span>{nf.targetPageTitle || ''}</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </PageHoverPreviewTrigger>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {notifItems.map((nf, idx) => (
                    <div key={`md-${idx}`} className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px]">
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                          {nf.channel}
                        </span>
                        <span className="font-semibold text-slate-700">{nf.trigger}</span>
                      </div>
                      <div className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 text-xs leading-relaxed text-slate-700">
                        {nf.content}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-3 text-center text-[11px] text-slate-400">
                  暂无触发消息或推送通知，点击「新增通知」可配置。
                </div>
              )}
            </section>
          )}

          {/* Card 5: Pinned Annotations Summary on This Screen */}
          {panelTab === 'all' && pinnedAnnotations.length > 0 && (
            <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <MapPin className="h-3.5 w-3.5 text-rose-500" />
                  <span>本页打点评论</span>
                  <span className="rounded-full bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-600">
                    {pinnedAnnotations.length}
                  </span>
                </div>
                {onOpenAnnotations && (
                  <button
                    type="button"
                    onClick={onOpenAnnotations}
                    className="text-[11px] font-semibold text-review-600 hover:text-review-700 hover:underline cursor-pointer"
                  >
                    打开评论抽屉
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {pinnedAnnotations.map((ann, idx) => {
                  const resolved = ann.status === 'resolved';
                  return (
                    <button
                      key={ann.id}
                      type="button"
                      onClick={() => onOpenAnnotations?.()}
                      onMouseEnter={() => onHoverAnnotation?.(ann.id)}
                      onMouseLeave={() => onHoverAnnotation?.(null)}
                      className={`flex w-full items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition cursor-pointer ${
                        highlightedAnnotationId === ann.id
                          ? 'border-rose-300 bg-rose-50/70 shadow-2xs'
                          : 'border-slate-100 bg-slate-50/70 hover:border-slate-200 hover:bg-white'
                      }`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white ${
                          resolved ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-semibold text-slate-700">{ann.authorName}</span>
                          <span className={resolved ? 'text-emerald-600' : 'text-rose-500'}>
                            {resolved ? '已解决' : '待处理'}
                          </span>
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-xs text-slate-600">{ann.content}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Empty state for non-PM viewers when entire page has no spec */}
          {panelTab === 'all' && !hasSpec && !canEditSpec && (
            <section className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-6 text-center">
              <BookOpen className="mx-auto h-6 w-6 text-slate-300" />
              <div className="mt-2 text-xs font-semibold text-slate-600">暂未补充本页交互与文案说明</div>
              <div className="mt-1 text-[11px] text-slate-400">
                可直接参考左侧原型界面与交互效果。
                {onOpenSpecialSpecs && (
                  <button type="button" className="ml-2 text-review-600 underline cursor-pointer" onClick={onOpenSpecialSpecs}>
                    查看项目全局规范
                  </button>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );

  if (asDrawer) {
    return (
      <div className="ui-overlay ui-overlay-right fixed inset-0 z-50 flex justify-end">
        <div className="fixed inset-0 bg-slate-900/25" onClick={onCloseDrawer} />
        <div className="relative z-10 flex h-full w-[420px] max-w-[92vw] flex-col border-l border-slate-200 bg-[#f7f8fa] shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <BookOpen className="h-4 w-4 text-review-600" />
              <span>本页字段规则与弹窗文案</span>
            </div>
            <button
              aria-label="关闭"
              title="关闭"
              type="button"
              onClick={onCloseDrawer}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3.5">{bodyContent}</div>
        </div>
      </div>
    );
  }

  return (
    <>
      <aside className="flex w-full max-w-[640px] shrink-0 flex-col gap-3 xl:max-h-[calc(100vh-144px)] xl:w-[480px] xl:max-w-none xl:overflow-y-auto xl:pr-1 2xl:w-[540px]">
        {bodyContent}
      </aside>
      {canEditSpec && page && (
        <PageSpecEditorDrawer
          open={specDrawerOpen}
          projectId={projectId}
          page={{
            id: page.id,
            code: activeEntryCode || page.code,
            title: page.title,
            endpointId: page.endpointId,
            changeRole: page.changeRole,
            changeNote: page.changeNote,
            changeItems: page.changeItems,
            specMd,
          }}
          allPages={allPages}
          enableAiPolish={false}
          onClose={() => setSpecDrawerOpen(false)}
          onSaved={({ pageId: savedId, specMd: nextSpec, changeItems: nextItems }) => {
            onSpecSaved?.(savedId, nextSpec);
            onChangeItemsSaved?.(savedId, nextItems);
          }}
          onNotificationsChanged={onNotificationsChanged}
        />
      )}
    </>
  );
};
