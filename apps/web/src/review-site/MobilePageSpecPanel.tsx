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
  MapPin,
  MessageSquareQuote,
  Plus,
  X,
} from 'lucide-react';
import {
  getNotificationChannelLabel,
  type PageChangeItem,
  type PageFlowRule,
  type PageNotificationRule,
} from '@persim/shared';
import { MarkdownRenderer } from './MarkdownRenderer';
import { PageHoverPreviewTrigger } from './PageHoverPreview';
import { PageSpecEditorDrawer } from '../components/PageSpecEditorDrawer';
import {
  parseSpecSections,
  stripDuplicateLogicHeading,
  type DiffNoteItem,
} from '../lib/page-spec-sections';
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<'all' | 'diff' | 'copy' | 'logic'>('all');
  const [specDrawerOpen, setSpecDrawerOpen] = useState(false);

  // Structured page notifications (preloaded from review-data when available)
  const [localNotifs, setLocalNotifs] = useState<PageNotificationRule[]>(initialNotifications ?? []);
  const structuredNotifs = initialNotifications ?? localNotifs;
  const initialNotifsRef = useRef(initialNotifications);
  initialNotifsRef.current = initialNotifications;

  useEffect(() => {
    setPanelTab('all');
    if (initialNotifsRef.current) {
      setLocalNotifs(initialNotifsRef.current);
      return;
    }
    let cancelled = false;
    fetch(`/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}/notifications`, {
      credentials: 'include',
    })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { notifications?: PageNotificationRule[] } | null) => {
        if (!cancelled) setLocalNotifs(d?.notifications ?? []);
      })
      .catch(() => {
        if (!cancelled) setLocalNotifs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, pageId]);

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

  const handleCopySpecMarkdown = () => {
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
          ...structuredNotifs.map(n => `- [${getNotificationChannelLabel(n.channel)}] ${n.triggerEvent}：${n.bodyTemplate || n.title}`),
          ...notifItems.map(n => `- [${n.channel}] ${n.trigger}：${n.content}`),
        ].join('\n')
      );
    }
    handleCopy(parts.join('\n\n'), 'spec-md');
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
      {/* Header Card: Screen Identity + Segmented Filter Tabs */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs space-y-3">
        {!asDrawer && page && (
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
        )}

        {/* Segmented Tabs + Quick Actions */}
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
                onClick={handleCopySpecMarkdown}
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
            {canEditSpec && (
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

      {/* Card 1: 本次改版要点 */}
      {showDiff && (diffItems.length > 0 || panelTab === 'diff') && (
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
              {canEditSpec && (
                <button
                  type="button"
                  onClick={() => setSpecDrawerOpen(true)}
                  className="ui-press inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                >
                  <Edit3 className="h-3 w-3" />
                  编辑要点
                </button>
              )}
            </span>
          </div>
          {diffItems.length > 0 ? (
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
                    <span className="mr-1.5 inline-block rounded border border-rose-200/70 bg-rose-50 px-1.5 py-0.2 text-[10px] font-bold text-rose-700">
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

      {/* Card 2: 交互逻辑与页面说明 */}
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
                onClick={() => setSpecDrawerOpen(true)}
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

      {/* Card 3: 校验提示与文案 */}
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
                  handleCopy(copyItems.map(c => `${c.trigger}：${c.copyText}`).join('\n'), 'copy-all')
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

      {/* Card 4: 关联通知 / 消息触发 */}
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
                onClick={() => setSpecDrawerOpen(true)}
                className="inline-flex items-center gap-0.5 rounded-md border border-sky-200 bg-sky-50/60 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 hover:bg-sky-100 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>管理通知</span>
              </button>
            )}
          </div>

          {totalNotifCount > 0 ? (
            <div className="space-y-2">
              {structuredNotifs.map(nf => {
                const copyId = `notif-${nf.id}`;
                return (
                  <div key={nf.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                    <div className="mb-1 flex items-center justify-between gap-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                          {getNotificationChannelLabel(nf.channel)}
                        </span>
                        <span className="font-semibold text-slate-700">{nf.triggerEvent || '触发通知'}</span>
                      </div>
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
              暂无触发消息或推送通知，点击「管理通知」可配置。
            </div>
          )}
        </section>
      )}

      {/* Card 5: 本页打点评论摘要 */}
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

      {/* Empty state for non-PM viewers */}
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
    </div>
  );

  const editorDrawer = canEditSpec && page && (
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
      onNotificationsChanged={(pid, next) => {
        setLocalNotifs(next);
        onNotificationsChanged?.(pid, next);
      }}
    />
  );

  if (asDrawer) {
    return (
      <>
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
        {editorDrawer}
      </>
    );
  }

  return (
    <>
      <aside className="flex w-full max-w-[640px] shrink-0 flex-col gap-3 xl:max-h-[calc(100vh-144px)] xl:w-[480px] xl:max-w-none xl:overflow-y-auto xl:pr-1 2xl:w-[540px]">
        {bodyContent}
      </aside>
      {editorDrawer}
    </>
  );
};
