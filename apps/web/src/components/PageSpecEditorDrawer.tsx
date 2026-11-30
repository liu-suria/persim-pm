import React, { useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  Code2,
  Flame,
  LayoutList,
  Loader2,
  MessageSquareQuote,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { PageChangeItem, PageNotificationChannel, PageNotificationRule } from '@persim/shared';
import {
  composeSpecMarkdown,
  parseSpecSections,
  stripDuplicateLogicHeading,
  type CopyNoteItem,
  type DiffNoteItem,
  type NotifNoteItem,
} from '../lib/page-spec-sections';
import { api } from '../lib/api';
import { confirmMessage, toast } from './ui/feedback';

export interface PageSpecTarget {
  id: string;
  code: string;
  title: string;
  endpointId?: string | null;
  changeRole?: string;
  changeNote?: string;
  changeItems?: PageChangeItem[];
  specMd?: string;
}

const CHANGE_TAGS = ['新增', '修改', '删除', '交互', '文案', '变更'];

const LOGIC_SNIPPETS: Array<{ label: string; snippet: string }> = [
  { label: '+ 显隐条件', snippet: '- **显隐条件**：当数据为空时隐藏该区块，展示空态引导\n' },
  { label: '+ 按钮交互', snippet: '- **按钮交互**：点击主按钮先做前端必填校验，提交中置灰防连点\n' },
  { label: '+ 计算公式', snippet: '- **计算公式**：`实付金额 = 服务费 + 上门费 - 优惠`（保留两位小数）\n' },
  { label: '+ 权限/状态', snippet: '- **状态限制**：仅待支付/待确认状态可操作，已完成状态隐藏操作栏\n' },
];

export const PageSpecEditorDrawer: React.FC<{
  open: boolean;
  projectId: string;
  page: PageSpecTarget | null;
  /** Optional list of pages for notification target-page picker */
  allPages?: Array<{ id: string; code: string; title: string; endpointId?: string | null }>;
  /** Enable "内置 AI 从原型生成说明" button (workbench context) */
  enableAiPolish?: boolean;
  onClose: () => void;
  onSaved?: (result: { pageId: string; specMd: string; changeItems: PageChangeItem[] }) => void;
  onNotificationsChanged?: (pageId: string, next: PageNotificationRule[]) => void;
}> = ({
  open,
  projectId,
  page,
  allPages = [],
  enableAiPolish = true,
  onClose,
  onSaved,
  onNotificationsChanged,
}) => {
  const [editorMode, setEditorMode] = useState<'visual' | 'raw'>('visual');

  // Section 1: Structured 改版要点 (pages.change_items_json)
  const [baseChangeItems, setBaseChangeItems] = useState<PageChangeItem[]>([]);
  const [changeItems, setChangeItems] = useState<PageChangeItem[]>([]);

  // Section 2 & 3: Structured 校验文案 + 交互逻辑 (backed by pages.spec_md)
  const [copyItems, setCopyItems] = useState<CopyNoteItem[]>([]);
  const [logicMd, setLogicMd] = useState('');
  // Preserve any legacy markdown-only diff/notif lines losslessly
  const [legacyMdDiffs, setLegacyMdDiffs] = useState<DiffNoteItem[]>([]);
  const [legacyMdNotifs, setLegacyMdNotifs] = useState<NotifNoteItem[]>([]);
  const [rawSpecMd, setRawSpecMd] = useState('');

  // Section 4: Structured 关联通知 (page_notifications)
  const [notifs, setNotifs] = useState<PageNotificationRule[]>([]);
  const [loadingNotifs, setLoadingNotifs] = useState(false);
  const [notifComposerOpen, setNotifComposerOpen] = useState(false);
  const [notifChannel, setNotifChannel] = useState<PageNotificationChannel>('in_app');
  const [notifTrigger, setNotifTrigger] = useState('');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifTargetPageId, setNotifTargetPageId] = useState('');
  const [savingNotif, setSavingNotif] = useState(false);

  const [saving, setSaving] = useState(false);
  const [aiPolishing, setAiPolishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !page) return;
    setError(null);
    setEditorMode('visual');
    setNotifComposerOpen(false);

    const initialItems = (page.changeItems ?? []).map(it => ({ tag: it.tag || '修改', text: it.text || '' }));
    setBaseChangeItems(initialItems);
    setChangeItems(initialItems);

    const md = String(page.specMd ?? '');
    setRawSpecMd(md);
    const parsed = parseSpecSections(md);
    setCopyItems(parsed.copyItems.map(c => ({ trigger: c.trigger, copyText: c.copyText })));
    setLogicMd(stripDuplicateLogicHeading(parsed.logicMd));
    setLegacyMdDiffs(parsed.diffItems);
    setLegacyMdNotifs(parsed.notifItems);

    let cancelled = false;
    setLoadingNotifs(true);
    fetch(`/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(page.id)}/notifications`, {
      credentials: 'include',
    })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { notifications?: PageNotificationRule[] } | null) => {
        if (!cancelled) setNotifs(d?.notifications ?? []);
      })
      .catch(() => {
        if (!cancelled) setNotifs([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingNotifs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, projectId, page?.id, page?.specMd, page?.changeItems]);

  if (!open || !page) return null;

  const switchMode = (nextMode: 'visual' | 'raw') => {
    if (nextMode === editorMode) return;
    if (nextMode === 'raw') {
      setRawSpecMd(
        composeSpecMarkdown({
          copyItems,
          logicMd,
          diffItems: legacyMdDiffs,
          notifItems: legacyMdNotifs,
        })
      );
    } else {
      const parsed = parseSpecSections(rawSpecMd);
      setCopyItems(parsed.copyItems.map(c => ({ trigger: c.trigger, copyText: c.copyText })));
      setLogicMd(stripDuplicateLogicHeading(parsed.logicMd));
      setLegacyMdDiffs(parsed.diffItems);
      setLegacyMdNotifs(parsed.notifItems);
    }
    setEditorMode(nextMode);
  };

  const handleAiPolish = async () => {
    setAiPolishing(true);
    setError(null);
    try {
      const currentSpecMd =
        editorMode === 'raw'
          ? rawSpecMd
          : composeSpecMarkdown({
              copyItems,
              logicMd,
              diffItems: legacyMdDiffs,
              notifItems: legacyMdNotifs,
            });
      const res = await api.polishPageSpec(projectId, page.id, {
        currentSpecMd,
        currentChangeNote: page.changeNote ?? '',
      });
      if (res.specMd) {
        setRawSpecMd(res.specMd);
        const parsed = parseSpecSections(res.specMd);
        setCopyItems(parsed.copyItems.map(c => ({ trigger: c.trigger, copyText: c.copyText })));
        setLogicMd(stripDuplicateLogicHeading(parsed.logicMd));
        setLegacyMdDiffs(parsed.diffItems);
        setLegacyMdNotifs(parsed.notifItems);
        toast(`已由 ${res.model || '内置 AI'} 生成页面规格说明`, { tone: 'success' });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'AI 生成页面说明失败');
    } finally {
      setAiPolishing(false);
    }
  };

  const handleAddNotif = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifBody.trim() && !notifTitle.trim()) return;
    setSavingNotif(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(page.id)}/notifications`,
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
      if (!res.ok) throw new Error(`保存通知规则失败（HTTP ${res.status}）`);
      const data = (await res.json()) as { notification: PageNotificationRule };
      const tp = notifTargetPageId ? allPages.find(p => p.id === notifTargetPageId) : undefined;
      const next = [
        ...notifs,
        { ...data.notification, targetPageCode: tp?.code, targetPageTitle: tp?.title },
      ];
      setNotifs(next);
      onNotificationsChanged?.(page.id, next);
      setNotifTrigger('');
      setNotifTitle('');
      setNotifBody('');
      setNotifTargetPageId('');
      setNotifComposerOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存通知规则失败', { tone: 'error' });
    } finally {
      setSavingNotif(false);
    }
  };

  const handleDeleteNotif = async (notifId: string) => {
    if (!(await confirmMessage('删除这条通知规则？', { confirmLabel: '删除', danger: true }))) return;
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(page.id)}/notifications/${encodeURIComponent(notifId)}`,
        { method: 'DELETE', credentials: 'include' }
      );
      if (!res.ok) throw new Error(`删除失败（HTTP ${res.status}）`);
      const next = notifs.filter(n => n.id !== notifId);
      setNotifs(next);
      onNotificationsChanged?.(page.id, next);
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除通知规则失败', { tone: 'error' });
    }
  };

  const handleSaveAll = async () => {
    setSaving(true);
    setError(null);
    try {
      const nextSpecMd =
        editorMode === 'raw'
          ? rawSpecMd.trim()
          : composeSpecMarkdown({
              copyItems,
              logicMd,
              diffItems: legacyMdDiffs,
              notifItems: legacyMdNotifs,
            });
      const cleanedChangeItems = changeItems
        .map(it => ({ tag: (it.tag || '变更').trim(), text: it.text.trim() }))
        .filter(it => it.text.length > 0);

      // 1. Save specMd
      const specRes = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(page.id)}/spec`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ specMd: nextSpecMd }),
        }
      );
      if (!specRes.ok) {
        const errBody = (await specRes.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `保存页面说明失败（HTTP ${specRes.status}）`);
      }

      // 2. Save structured changeItems if changed
      let savedChangeItems = baseChangeItems;
      const itemsChanged = JSON.stringify(cleanedChangeItems) !== JSON.stringify(baseChangeItems);
      if (itemsChanged) {
        const itemsRes = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(page.id)}/change-items`,
          {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ changeItems: cleanedChangeItems, baseItems: baseChangeItems }),
          }
        );
        if (!itemsRes.ok) {
          const errBody = (await itemsRes.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errBody?.error || `保存改版要点失败（HTTP ${itemsRes.status}）`);
        }
        const itemsData = (await itemsRes.json()) as { changeItems: PageChangeItem[] };
        savedChangeItems = itemsData.changeItems;
        setBaseChangeItems(savedChangeItems);
      }

      toast('单屏规格与文案已保存，评审站实时生效', { tone: 'success' });
      onSaved?.({ pageId: page.id, specMd: nextSpecMd, changeItems: savedChangeItems });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 flex h-full w-[580px] max-w-[94vw] flex-col border-l border-slate-200 bg-[#f7f8fa] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-white">
                {page.code}
              </span>
              <h3 className="truncate text-sm font-bold text-slate-900">{page.title}</h3>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              工作台与评审站共用同一份数据，保存后评审站单屏右侧实时生效
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => switchMode('visual')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold cursor-pointer ${
                  editorMode === 'visual' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutList className="h-3 w-3" />
                <span>可视化</span>
              </button>
              <button
                type="button"
                onClick={() => switchMode('raw')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold cursor-pointer ${
                  editorMode === 'raw' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Code2 className="h-3 w-3" />
                <span>源码</span>
              </button>
            </div>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Section 1: 本次改版要点 */}
          <section className="rounded-2xl border border-slate-200/90 border-l-[3px] border-l-rose-500 bg-white p-3.5 shadow-2xs">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Flame className="h-3.5 w-3.5 text-rose-500" />
                <span>本次改版要点</span>
                <span className="rounded-full bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-600">
                  {changeItems.filter(i => i.text.trim()).length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setChangeItems(prev => [...prev, { tag: '修改', text: '' }])}
                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50/70 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>添加要点</span>
              </button>
            </div>

            {changeItems.length > 0 ? (
              <div className="space-y-2">
                {changeItems.map((it, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <select
                      value={CHANGE_TAGS.includes(it.tag) ? it.tag : '变更'}
                      onChange={e =>
                        setChangeItems(prev => prev.map((x, i) => (i === idx ? { ...x, tag: e.target.value } : x)))
                      }
                      aria-label="要点类型"
                      className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-rose-700"
                    >
                      {CHANGE_TAGS.map(t => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={it.text}
                      placeholder="例如：提交按钮改为吸底，金额随选项实时计算"
                      onChange={e =>
                        setChangeItems(prev => prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x)))
                      }
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-rose-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="删除要点"
                      onClick={() => setChangeItems(prev => prev.filter((_, i) => i !== idx))}
                      className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2.5 text-[11px] text-slate-400">
                暂无结构化改版要点，点右上角「添加要点」逐条记录本次改动。
              </div>
            )}
          </section>

          {editorMode === 'raw' ? (
            /* Raw Markdown Mode */
            <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">完整页面规格 Markdown 源码</span>
                {enableAiPolish && (
                  <button
                    type="button"
                    disabled={aiPolishing}
                    onClick={() => void handleAiPolish()}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                  >
                    {aiPolishing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                    <span>{aiPolishing ? 'AI 生成中…' : '内置 AI 从原型生成'}</span>
                  </button>
                )}
              </div>
              <textarea
                rows={16}
                value={rawSpecMd}
                onChange={e => setRawSpecMd(e.target.value)}
                placeholder={'## 校验与文案\n- **未选上门时间**：请选择预约服务时间\n\n## 交互逻辑与页面说明\n- ...'}
                className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-mono text-slate-800 focus:border-slate-500 focus:outline-none"
              />
            </section>
          ) : (
            <>
              {/* Section 2: 校验提示与文案 (Structured List) */}
              <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <MessageSquareQuote className="h-3.5 w-3.5 text-amber-600" />
                    <span>校验提示与文案</span>
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                      {copyItems.filter(c => c.copyText.trim()).length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCopyItems(prev => [...prev, { trigger: '', copyText: '' }])}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>添加文案</span>
                  </button>
                </div>

                {copyItems.length > 0 ? (
                  <div className="space-y-2">
                    {copyItems.map((it, idx) => (
                      <div key={idx} className="grid grid-cols-[140px_1fr_auto] items-start gap-1.5">
                        <input
                          type="text"
                          value={it.trigger}
                          placeholder="触发场景（如：未选时间）"
                          onChange={e =>
                            setCopyItems(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, trigger: e.target.value } : x))
                            )
                          }
                          className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5 text-xs font-medium text-slate-700 focus:border-slate-400 focus:bg-white focus:outline-none"
                        />
                        <input
                          type="text"
                          value={it.copyText}
                          placeholder="提示文案（研发可直接一键复制）"
                          onChange={e =>
                            setCopyItems(prev =>
                              prev.map((x, i) => (i === idx ? { ...x, copyText: e.target.value } : x))
                            )
                          }
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="删除文案"
                          onClick={() => setCopyItems(prev => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2.5 text-[11px] text-slate-400">
                    暂无校验提示或 Toast 文案，点「添加文案」逐条维护，评审站自动提供一键复制。
                  </div>
                )}
              </section>

              {/* Section 3: 交互逻辑与页面说明 */}
              <section className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
                    <span>交互逻辑与页面说明</span>
                  </div>
                  {enableAiPolish && (
                    <button
                      type="button"
                      disabled={aiPolishing}
                      onClick={() => void handleAiPolish()}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                      title="读取当前页面 HTML 原型结构，自动生成校验文案与交互说明"
                    >
                      {aiPolishing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      <span>{aiPolishing ? 'AI 生成中…' : '内置 AI 从原型生成'}</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1">
                  {LOGIC_SNIPPETS.map(s => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => setLogicMd(prev => `${prev}${prev ? '\n' : ''}${s.snippet.trim()}`)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-slate-300 hover:bg-slate-100 cursor-pointer"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={8}
                  value={logicMd}
                  onChange={e => setLogicMd(e.target.value)}
                  placeholder="描述本页核心字段规则、显隐条件、按钮交互、边界状态等（支持 Markdown）…"
                  className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-mono leading-relaxed text-slate-800 focus:border-slate-400 focus:outline-none"
                />
              </section>
            </>
          )}

          {/* Section 4: 关联通知 / 消息触发 */}
          <section className="rounded-2xl border border-slate-200/90 border-l-[3px] border-l-sky-500 bg-white p-3.5 shadow-2xs">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Bell className="h-3.5 w-3.5 text-sky-600" />
                <span>关联通知 / 消息触发</span>
                <span className="rounded-full bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
                  {notifs.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setNotifComposerOpen(v => !v)}
                className="inline-flex items-center gap-0.5 rounded-md border border-sky-200 bg-sky-50/70 px-2 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 cursor-pointer"
              >
                {notifComposerOpen ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                <span>{notifComposerOpen ? '收起' : '新增通知'}</span>
              </button>
            </div>

            {notifComposerOpen && (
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
                      .filter(p => !page.endpointId || !p.endpointId || p.endpointId === page.endpointId)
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
                    {savingNotif ? '保存中…' : '添加'}
                  </button>
                </div>
              </form>
            )}

            {loadingNotifs ? (
              <div className="py-2 text-center text-[11px] text-slate-400">加载通知规则…</div>
            ) : notifs.length > 0 ? (
              <div className="space-y-1.5">
                {notifs.map(nf => {
                  const chLabel =
                    nf.channel === 'wechat_subscribe'
                      ? '微信订阅'
                      : nf.channel === 'push'
                        ? '应用推送'
                        : nf.channel === 'sms'
                          ? '短信'
                          : '站内消息';
                  return (
                    <div key={nf.id} className="flex items-start justify-between gap-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                            {chLabel}
                          </span>
                          <span className="font-semibold text-slate-700">{nf.triggerEvent || '触发通知'}</span>
                        </div>
                        {nf.title && <div className="mt-1 font-semibold text-slate-800">{nf.title}</div>}
                        {nf.bodyTemplate && <div className="mt-0.5 text-slate-600">{nf.bodyTemplate}</div>}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteNotif(nf.id)}
                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        title="删除通知"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2 text-[11px] text-slate-400">
                暂无触发消息或推送通知。
              </div>
            )}
          </section>
        </div>

        {/* Drawer Footer */}
        <div className="border-t border-slate-200 bg-white px-5 py-3">
          {error && <div className="mb-2 text-xs text-rose-600">{error}</div>}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAll()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>保存全部规格</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
