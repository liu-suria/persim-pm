import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  Check,
  Copy,
  Edit3,
  Flame,
  Loader2,
  MessageSquareQuote,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { MarkdownRenderer } from './MarkdownRenderer';
import { confirmMessage, toast } from '../components/ui/feedback';
import { FlowRulesSection } from './FlowRulesSection';
import { PageHoverPreviewTrigger } from './PageHoverPreview';
import { useReviewStatusConfig } from './statusConfig';
import type { PageChangeItem, PageFlowRule, PageNotificationChannel, PageNotificationRule } from '@persim/shared';
import type { ReviewPage } from './types';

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

interface CopyNoteItem {
  trigger: string;
  copyText: string;
  raw: string;
}

interface DiffNoteItem {
  tag: string;
  text: string;
}

interface NotifNoteItem {
  channel: string;
  trigger: string;
  content: string;
}

const SPEC_QUICK_SNIPPETS: Array<{ label: string; snippet: string }> = [
  { label: '+ 改版要点', snippet: '\n## 本次改动\n- **[文案]**：原「立即支付」改为「确认并支付」\n- **[新增]**：补充期望上门时间回显\n' },
  { label: '+ 触发通知', snippet: '\n## 关联通知\n- **[站内消息] 订单创建成功**：订单已创建，请在30分钟内完成支付\n' },
  { label: '+ 校验文案', snippet: '\n## 校验与文案\n- **触发场景**：提示文案内容\n' },
  { label: '+ 交互规则', snippet: '\n## 交互逻辑与规则\n- **显隐条件**：当数据为空时隐藏该区块\n' },
  { label: '+ 计算公式', snippet: '\n- **计算公式**：`总额 ÷ 周期`（只舍不入，保留两位小数）\n' },
];

export function parseSpecSections(specMd: string): {
  copyItems: CopyNoteItem[];
  diffItems: DiffNoteItem[];
  notifItems: NotifNoteItem[];
  logicMd: string;
} {
  const raw = String(specMd ?? '').trim();
  if (!raw) return { copyItems: [], diffItems: [], notifItems: [], logicMd: '' };

  const lines = raw.split(/\r?\n/);
  const copyLines: string[] = [];
  const diffLines: string[] = [];
  const notifLines: string[] = [];
  const logicLines: string[] = [];
  let section: 'logic' | 'copy' | 'diff' | 'notif' = 'logic';

  for (const line of lines) {
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const h = headingMatch[1].trim();
      if (/本次改动|改版要点|变更说明|改动说明|版本变更/i.test(h)) {
        section = 'diff';
        continue;
      } else if (/通知|消息推送|站内信|短信|模板消息|订阅消息/i.test(h)) {
        section = 'notif';
        continue;
      } else if (/校验|文案|提示|Toast|浮层|报错/i.test(h)) {
        section = 'copy';
        continue;
      } else {
        section = 'logic';
        logicLines.push(line);
        continue;
      }
    }
    if (section === 'copy') {
      if (line.trim()) copyLines.push(line.trim());
    } else if (section === 'diff') {
      if (line.trim()) diffLines.push(line.trim());
    } else if (section === 'notif') {
      if (line.trim()) notifLines.push(line.trim());
    } else {
      logicLines.push(line);
    }
  }

  const copyItems: CopyNoteItem[] = [];
  for (const l of copyLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').trim();
    if (!cleaned) continue;
    const quoteMatch = /^(.+?)[：:]\s*[「“"](.+?)[」”"]\s*(.*)$/.exec(cleaned);
    if (quoteMatch) {
      copyItems.push({
        trigger: quoteMatch[1].replace(/\*\*/g, '').trim(),
        copyText: quoteMatch[2].trim(),
        raw: cleaned,
      });
      continue;
    }
    const colonMatch = /^(.+?)[：:]\s*(.+)$/.exec(cleaned);
    if (colonMatch) {
      copyItems.push({
        trigger: colonMatch[1].replace(/\*\*/g, '').trim(),
        copyText: colonMatch[2].replace(/\*\*/g, '').trim(),
        raw: cleaned,
      });
      continue;
    }
    copyItems.push({ trigger: '提示文案', copyText: cleaned.replace(/\*\*/g, ''), raw: cleaned });
  }

  const diffItems: DiffNoteItem[] = [];
  for (const l of diffLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').replace(/\*\*/g, '').trim();
    if (!cleaned) continue;
    const tagMatch = /^\[([^\]]+)\]\s*[：:]?\s*(.+)$/.exec(cleaned);
    if (tagMatch) {
      diffItems.push({ tag: tagMatch[1].trim(), text: tagMatch[2].trim() });
    } else {
      diffItems.push({ tag: '变更', text: cleaned });
    }
  }

  const notifItems: NotifNoteItem[] = [];
  for (const l of notifLines) {
    const cleaned = l.replace(/^[-*•\d.)]+\s*/, '').replace(/\*\*/g, '').trim();
    if (!cleaned) continue;
    const m = /^\[([^\]]+)\]\s*([^：:]+)[：:]\s*(.+)$/.exec(cleaned);
    if (m) {
      notifItems.push({ channel: m[1].trim(), trigger: m[2].trim(), content: m[3].trim() });
    } else {
      const c = /^([^：:]+)[：:]\s*(.+)$/.exec(cleaned);
      if (c) notifItems.push({ channel: '消息通知', trigger: c[1].trim(), content: c[2].trim() });
      else notifItems.push({ channel: '消息通知', trigger: '触发通知', content: cleaned });
    }
  }

  return {
    copyItems,
    diffItems,
    notifItems,
    logicMd: logicLines.join('\n').trim(),
  };
}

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
  flowScopeMode: 'requirement' | 'global';
  onChangeFlowScopeMode?: (mode: 'requirement' | 'global') => void;
  contextRefPageIds?: Set<string>;
  upstream?: UpstreamJumpItem[];
  downstream: DownstreamJumpItem[];
  specMd?: string;
  canEditSpec?: boolean;
  onOpenSpecialSpecs?: () => void;
  asDrawer?: boolean;
  onCloseDrawer?: () => void;
  onSpecSaved?: (pageId: string, nextSpecMd: string) => void;
  /** v2.13.4: structured 改版要点 saved from the visual editor. */
  onChangeItemsSaved?: (pageId: string, next: PageChangeItem[]) => void;
  /** v2.13.4: this page's notifications already sent with review-data; when given, no extra request on page switch. */
  initialNotifications?: PageNotificationRule[];
  /** Keeps the review-data copy in sync after adding / deleting here. */
  onNotificationsChanged?: (pageId: string, next: PageNotificationRule[]) => void;
  onSelectPage: (pageId: string) => void;
}> = ({
  projectId,
  pageId,
  page,
  endpointId,
  currentRequirementId,
  currentRequirementCode,
  activeEntryCode,
  allPages = [],
  flowRules = [],
  onFlowRulesChanged,
  flowScopeMode,
  onChangeFlowScopeMode,
  contextRefPageIds,
  upstream = [],
  downstream,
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
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [panelTab, setPanelTab] = useState<'all' | 'diff' | 'flow' | 'extra'>('all');

  // Inline PM/Admin spec editing
  const [editing, setEditing] = useState(false);
  const [draftSpec, setDraftSpec] = useState(specMd);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Structured page notifications (from page_notifications table)
  const [localNotifs, setStructuredNotifsState] = useState<PageNotificationRule[]>(initialNotifications ?? []);
  // When review-data delivered this page's notifications, always render that (it is re-filtered by the
  // server on every refresh, e.g. after a member's access narrows); local state is only the fallback.
  const structuredNotifs = initialNotifications ?? localNotifs;
  const initialNotifsRef = useRef(initialNotifications);
  initialNotifsRef.current = initialNotifications;
  const setStructuredNotifs = (update: PageNotificationRule[] | ((prev: PageNotificationRule[]) => PageNotificationRule[]), sync = true) => {
    if (initialNotifsRef.current) {
      // Preloaded: the parent's review-data is the source; push the change there.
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
    // Already delivered with review-data: use it, no request.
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
    if (!(await confirmMessage('删除这条通知规则？该规则将不再出现在本页的通知说明中。', { confirmLabel: '删除', danger: true }))) return;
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

  const { copyItems: rawCopyItems, diffItems: parsedDiffItems, notifItems, logicMd } = useMemo(
    () => parseSpecSections(specMd),
    [specMd]
  );

  // Deduplicate validation copy items that are already shown inside this page's toast_stay flow rules
  const copyItems = useMemo(() => {
    const toastTexts = new Set(
      flowRules
        .filter(r => r.pageId === pageId && r.actionType === 'toast_stay' && r.feedbackText)
        .map(r => r.feedbackText.replace(/\*\*/g, '').trim())
    );
    return rawCopyItems.filter(it => !toastTexts.has(it.copyText.trim()));
  }, [rawCopyItems, flowRules, pageId]);

  // Merge page.changeItems + page.changeNote + parsed ## 本次改动 items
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

  const isInCurrentReqFlow = (
    linkReqId?: string | null,
    otherPageId?: string | null,
    otherReqId?: string
  ): boolean => {
    if (!currentRequirementId) return true;
    if (linkReqId && linkReqId === currentRequirementId) return true;
    if (otherReqId && otherReqId === currentRequirementId) return true;
    if (otherPageId && contextRefPageIds?.has(otherPageId)) return true;
    return false;
  };

  const { primaryDownstream, otherDownstream } = useMemo(() => {
    if (flowScopeMode === 'global' || !currentRequirementId) {
      return { primaryDownstream: downstream, otherDownstream: [] as DownstreamJumpItem[] };
    }
    const p: DownstreamJumpItem[] = [];
    const o: DownstreamJumpItem[] = [];
    for (const item of downstream) {
      if (isInCurrentReqFlow(item.requirementId, item.targetPageId, item.targetRequirementId)) {
        p.push(item);
      } else {
        o.push(item);
      }
    }
    return { primaryDownstream: p, otherDownstream: o };
  }, [downstream, flowScopeMode, currentRequirementId, contextRefPageIds]);

  const handleCopy = (text: string, idx: number) => {
    try {
      void navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx(prev => (prev === idx ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  // v2.13.4: visual editor for structured 改版要点 (page.changeItems); spec-text items stay read-only.
  const CHANGE_TAGS = ['新增', '修改', '删除', '交互', '文案', '变更'];
  const [itemsEditing, setItemsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<PageChangeItem[]>([]);
  // The list this edit started from; the server refuses the save if the live list moved on since.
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
        // 409 / 428: the stored list moved on since this view loaded. Nothing is overwritten; the editor
        // stays open with what was typed so it can be copied after refreshing.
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

  const pageRuleCount = useMemo(
    () => flowRules.filter(r => r.pageId === pageId).length,
    [flowRules, pageId]
  );

  const showDiff = panelTab === 'all' || panelTab === 'diff';
  const showFlow = panelTab === 'all' || panelTab === 'flow';
  const showExtra = panelTab === 'all' || panelTab === 'extra';

  const bodyContent = (
    <div className="flex flex-col gap-3">
      {/* Compact Top Bar: Panel Filter Tabs + Flow Scope Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white px-2.5 py-2 shadow-2xs">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: '全部规格' },
                { id: 'diff', label: `改了哪${diffItems.length ? ` (${diffItems.length})` : ''}` },
                { id: 'flow', label: `交互分支 (${pageRuleCount || primaryDownstream.length})` },
                { id: 'extra', label: `通知与说明${totalNotifCount ? ` (${totalNotifCount})` : ''}` },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPanelTab(tab.id)}
                className={`rounded-md px-2 py-1 font-semibold transition cursor-pointer ${
                  panelTab === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {currentRequirementId && onChangeFlowScopeMode && (upstream.length > 0 || downstream.length > 0) && (
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => onChangeFlowScopeMode('requirement')}
                className={`px-2 py-0.5 rounded-md font-semibold transition cursor-pointer ${
                  flowScopeMode === 'requirement'
                    ? 'bg-white text-review-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                本期{currentRequirementCode ? ` ${currentRequirementCode}` : ''}
              </button>
              <button
                type="button"
                onClick={() => onChangeFlowScopeMode('global')}
                className={`px-2 py-0.5 rounded-md font-semibold transition cursor-pointer ${
                  flowScopeMode === 'global'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                全站
              </button>
            </div>
          )}
        </div>


      {/* Card 0: Version Change Diff Highlights (改了哪) */}
      {showDiff && (diffItems.length > 0 || panelTab === 'diff' || canEditSpec) && (
        <section className="rounded-2xl border border-rose-200/90 bg-gradient-to-b from-rose-50/60 to-white p-3 shadow-2xs">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-900">
              <Flame className="h-3.5 w-3.5 text-rose-600" />
              本次改版要点{page?.versionNum && page.versionNum > 1 ? `（对比 v${page.versionNum - 1}）` : ''}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="ui-num rounded-full bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700">
                {diffItems.length} 处
              </span>
              {canEditSpec && !itemsEditing && (
                <button
                  type="button"
                  onClick={startItemsEdit}
                  className="ui-press inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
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
                    onChange={e => setDraftItems(prev => prev.map((x, i) => (i === idx ? { ...x, tag: e.target.value } : x)))}
                    aria-label="要点类型"
                    className="shrink-0 rounded-lg border border-rose-200 bg-white px-1.5 py-1.5 text-[11px] font-semibold text-rose-700"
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
                    onChange={e => setDraftItems(prev => prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x)))}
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
                className="ui-press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
              >
                <Plus className="h-3 w-3" />
                添加一条
              </button>
              {itemsError && <p className="ui-rise text-[11px] text-rose-600">{itemsError}</p>}
              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setItemsEditing(false)}
                  className="ui-press rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingItems}
                  onClick={() => void handleSaveItems()}
                  className="ui-press inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {savingItems ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                  保存要点
                </button>
              </div>
              {parsedDiffItems.length > 0 && (
                <p className="text-[10.5px] text-slate-400">另有 {parsedDiffItems.length} 条来自页面说明，请在「编辑说明」里修改。</p>
              )}
            </div>
          ) : diffItems.length > 0 ? (
            <div className="space-y-1.5">
              {diffItems.map((d, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-2 rounded-xl border border-rose-100 bg-white px-2.5 py-2 text-xs text-slate-800"
                >
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-rose-600 text-[10px] font-bold text-white">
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
            <div className="rounded-lg border border-dashed border-rose-200 bg-white/80 px-2.5 py-2 text-[11px] text-slate-500">
              {canEditSpec ? '暂未填写本页改版要点。点「编辑要点」逐条写下改了什么，研发不用再找不同。' : '本页暂无改版要点。'}
            </div>
          )}
        </section>
      )}

      {/* Card 1: Unified Entry Scenarios (External + Page) & Condition Branch Decision Tree */}
      {showFlow && (
        <FlowRulesSection
          projectId={projectId}
          pageId={pageId}
          currentRequirementId={currentRequirementId}
          activeEntryCode={activeEntryCode}
          allPages={allPages}
          flowRules={flowRules}
          legacyUpstream={upstream}
          legacyDownstream={primaryDownstream}
          canEdit={canEditSpec}
          onFlowRulesChanged={onFlowRulesChanged}
          onSelectPage={onSelectPage}
        />
      )}

      {/* Inline Editor for PM / Admin */}
      {editing ? (
        <section className="rounded-2xl border-2 border-review-400 bg-white p-3 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-review-800">现场编辑本页交互与文案说明</span>
            <button aria-label="取消编辑" title="取消编辑"
              type="button"
              onClick={() => setEditing(false)}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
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
            rows={10}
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
          {/* Card 2a: Associated Notifications / Push Messages (结构化 + Markdown 兼容) */}
          {showExtra && (totalNotifCount > 0 || (canEditSpec && panelTab === 'extra')) && (
            <section className="rounded-2xl border border-sky-200/90 bg-gradient-to-b from-sky-50/50 to-white p-3 shadow-2xs">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-950">
                    <Bell className="h-3.5 w-3.5 text-sky-600" />
                    关联通知 / 消息触发
                  </span>
                  <span className="rounded-full bg-sky-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
                    {totalNotifCount}
                  </span>
                </div>
                {canEditSpec && (
                  <button
                    type="button"
                    onClick={() => setNotifComposerOpen(v => !v)}
                    className="inline-flex items-center gap-0.5 rounded-md border border-sky-200 bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-700 hover:bg-sky-50 cursor-pointer"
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
                  return (
                    <div
                      key={nf.id}
                      className="group rounded-xl border border-sky-100 bg-white p-2.5 shadow-2xs"
                    >
                      <div className="mb-1 flex items-center justify-between gap-1.5 text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                            {chLabel}
                          </span>
                          <span className="font-semibold text-slate-700">{nf.triggerEvent || '触发通知'}</span>
                        </div>
                        {canEditSpec && (
                          <button aria-label="删除通知"
                            type="button"
                            onClick={() => void handleDeleteNotif(nf.id)}
                            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 rounded p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="删除通知"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      {nf.title && <div className="mb-1 text-xs font-bold text-slate-800">{nf.title}</div>}
                      {nf.bodyTemplate && (
                        <div className="rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1.5 text-xs leading-relaxed text-slate-700">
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
                              triggerLabel: `点击通知跳转`,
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
                  <div
                    key={`md-${idx}`}
                    className="rounded-xl border border-sky-100 bg-white p-2.5 shadow-2xs"
                  >
                    <div className="mb-1 flex items-center gap-1.5 text-[11px]">
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                        {nf.channel}
                      </span>
                      <span className="font-semibold text-slate-700">{nf.trigger}</span>
                    </div>
                    <div className="rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1.5 text-xs leading-relaxed text-slate-700">
                      {nf.content}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Card 2b: Validation Copy & Toast Messages (已自动去重 flowRules 中已展示文案) */}
          {showExtra && copyItems.length > 0 && (
            <section className="rounded-2xl border border-review-200/80 bg-gradient-to-b from-review-50/40 to-white p-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-review-900">
                  <MessageSquareQuote className="h-3.5 w-3.5 text-review-600" />
                  校验提示与文案
                </span>
                <span className="rounded-full bg-review-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-review-700">
                  {copyItems.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {copyItems.map((it, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-review-100 bg-white px-2.5 py-2 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-slate-500">{it.trigger}</div>
                      <div className="mt-0.5 text-xs font-medium text-slate-900 leading-relaxed break-words">
                        {it.copyText}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(it.copyText, idx)}
                      title="复制该提示文案"
                      className="shrink-0 inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10px] font-medium text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                    >
                      {copiedIdx === idx ? (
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
                ))}
              </div>
            </section>
          )}

          {/* Empty state for non-PM viewers in Desktop Admin Drawer */}
          {asDrawer && !hasSpec && !canEditSpec && (
            <section className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-6 text-center">
              <BookOpen className="mx-auto h-6 w-6 text-slate-300" />
              <div className="mt-2 text-xs font-semibold text-slate-600">暂未补充本页字段规则与弹窗文案</div>
              <div className="mt-1 text-[11px] text-slate-400">
                可参考原型交互与表格字段示例。
                {onOpenSpecialSpecs && <button className="ml-2 underline" onClick={onOpenSpecialSpecs}>查看项目全局专项规范</button>}
              </div>
            </section>
          )}

          {/* Card 3: Interaction Logic & Business Rules (交互逻辑与说明) */}
          {showExtra && (logicMd || canEditSpec) && (
            <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
                  {asDrawer ? '页面字段与交互规则' : '交互逻辑与页面说明'}
                </div>
                {canEditSpec && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-review-300 hover:bg-review-50 hover:text-review-700 transition cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    编辑说明
                  </button>
                )}
              </div>
              {logicMd ? (
                <div className="prose prose-xs max-w-none text-slate-700 leading-relaxed [&_h2]:text-xs [&_h2]:font-bold [&_h2]:text-slate-800 [&_h2]:mt-2.5 [&_h2]:mb-1 [&_h3]:text-[11px] [&_h3]:font-semibold [&_ul]:my-1 [&_li]:my-0.5 [&_p]:my-1 [&_code]:text-[11px] [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:rounded">
                  <MarkdownRenderer content={logicMd} />
                </div>
              ) : (
                <div className="text-[11px] text-slate-400 py-2">
                  暂未填写本页交互与文案说明，点击右上角「编辑说明」可快速补充。
                </div>
              )}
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
        <div className="relative z-10 flex h-full w-[410px] max-w-[92vw] flex-col border-l border-slate-200 bg-[#f7f8fa] shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <BookOpen className="h-4 w-4 text-review-600" />
              <span>本页字段规则与弹窗文案</span>
            </div>
            <button aria-label="关闭" title="关闭"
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
    <aside
      className="flex w-full max-w-[640px] shrink-0 flex-col gap-3 pt-1 xl:max-h-[calc(100vh-196px)] xl:w-[440px] xl:max-w-none xl:overflow-y-auto xl:pr-1 2xl:w-[500px]"
    >
      {bodyContent}
    </aside>
  );
};
