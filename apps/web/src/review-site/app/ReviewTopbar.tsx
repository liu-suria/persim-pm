import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, BadgeCheck, Bell, BellRing, BookOpen, Bot, ChevronDown, Eye, History, KeyRound, Layers, LogOut, Menu, MessageSquareCode, MessageSquareText, RefreshCw, BookMarked, Search, X } from 'lucide-react';
import type { ViewMode } from '../types';
import { useSlidingIndicator } from '../../components/ui/motion';
import type { ReviewSiteModel } from './useReviewSiteModel';

const ReviewLogsModal = lazy(() =>
  import('../ReviewLogsModal').then((m) => ({ default: m.ReviewLogsModal }))
);

const VIEW_TABS: Array<{ id: ViewMode; label: string }> = [
  { id: 'home', label: '首页' },
  { id: 'version', label: '按版本' },
  { id: 'requirements', label: '按需求' },
  { id: 'pages', label: '按页面' },
];

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function ReviewTopbar({ m }: { m: ReviewSiteModel }) {
  // v2.13 hover intent: panels open only after the pointer rests ~280ms and close 120ms after it leaves,
  // so sweeping across the bar no longer flashes panels and a diagonal move into a panel keeps it open.
  // One timer serves both, so re-entering cancels a pending close. Clicking still opens instantly.
  const hoverTimerRef = useRef<number | null>(null);
  const viewTabsRef = useRef<HTMLElement>(null);
  const viewIndicator = useSlidingIndicator(viewTabsRef, m.effectiveViewMode);
  const hoverIntent = (open: () => void) => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(open, 280);
  };
  const leaveWithGrace = (close: () => void) => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(close, 120);
  };
  useEffect(() => () => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
  }, []);
  const {
    project,
    authType,
    member,
    brandColor,
    reviewData,
    loading,
    loggingOut,
    isGuest,
    isInternalPreview,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    setAnnotationsOpen,
    setNotificationsOpen,
    unreadNotificationsCount,
    setAgentGuideOpen,
    setPushModalOpen,
    setPasswordModalOpen,
    setContractsOpen,
    setDevCollabOpen,
    setQuickJumpOpen,
    setSpecialSpecsOpen,
    setLogsModalTab,
    toolsMenuOpen,
    setToolsMenuOpen,
    accountMenuOpen,
    setAccountMenuOpen,
    topbarMenuRef,
    annotationCount,
    fetchReviewData,
    contracts,
    apiDocs,
    updateRecords,
    statusHistory,
    milestones,
    scopedRequirements,
    scopedPages,
    versions,
    handleSelectTarget,
    activeSnapshot,
    effectiveViewMode,
    canViewStatusLogs,
    canViewContracts,
    canViewDevIssues,
    handleSwitchMode,
    handleLogout,
  } = m;
  const [hoverPanel, setHoverPanel] = useState<'updates' | 'status' | 'specs' | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const recordsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!recordsOpen) return;
    const close = (e: MouseEvent) => {
      if (recordsRef.current && !recordsRef.current.contains(e.target as Node)) setRecordsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRecordsOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [recordsOpen]);
  const specialSpecs = reviewData?.specialSpecs ?? [];
  const hasRecordMenu = canViewStatusLogs || specialSpecs.length > 0;
  const recordsLabel = hasRecordMenu ? '记录与规范' : '更新日志';
  return (
    <>
      {!isGuest && (
        <header className="z-30 flex shrink-0 flex-wrap items-center justify-between gap-x-4 border-b border-[#ebe3d8] bg-white px-4 shadow-[0_1px_6px_rgba(68,45,20,0.03)] sm:h-[56px] sm:flex-nowrap sm:px-5">
          {/* Left: Mobile menu + Project Brand + 4 View Mode Tabs */}
          <div className="flex h-[56px] min-w-0 flex-1 basis-0 items-center gap-3 sm:h-full sm:flex-none sm:basis-auto sm:gap-5">
            {effectiveViewMode !== 'home' && (
              <button
                type="button"
                onClick={() => setMobileSidebarOpen((v) => !v)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#e2e8f0] text-[#202d3d] hover:bg-[#f8fafc] md:hidden"
                aria-label="打开导航目录"
              >
                {mobileSidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            )}

            {/* Brand */}
            <button
              type="button"
              onClick={() => handleSwitchMode('home')}
              className="flex min-w-0 items-center gap-2.5 text-left"
            >
              {project.brandLogoUrl ? (
                <img
                  src={project.brandLogoUrl}
                  alt={project.name}
                  className="h-7 w-7 shrink-0 rounded-lg border border-black/10 object-cover"
                />
              ) : (
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-xs"
                  style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
                >
                  {project.name.slice(0, 1)}
                </span>
              )}
              <span className="truncate text-[15px] font-bold leading-tight text-[#1e293b] max-w-[140px] sm:max-w-[200px] lg:max-w-[120px] xl:max-w-[200px]" title={project.name}>
                {project.name}
              </span>
            </button>

            <span className="hidden h-5 w-px bg-[#e6dfd5] sm:block" aria-hidden="true" />

            {/* 4 View Mode Tabs */}
            <nav ref={viewTabsRef} className="relative hidden h-full items-stretch gap-0.5 overflow-x-auto sm:flex" aria-label="评审视图切换">
              <span aria-hidden className="ui-tab-indicator rounded-t-full" style={{ ...viewIndicator, height: 2.5, backgroundColor: brandColor }} />
              {VIEW_TABS.map((tab) => {
                const active = effectiveViewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-tab-key={tab.id}
                    onClick={() => handleSwitchMode(tab.id)}
                    className={`relative flex h-full shrink-0 items-center px-3 text-[13.5px] font-semibold transition sm:px-3.5 sm:text-[14px] ${
                      active ? 'text-[#1e293b]' : 'text-[#64748b] hover:text-[#1e293b]'
                    }`}
                    style={active ? { color: brandColor } : undefined}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Clean Ghost Actions + Tools Popover + Account Avatar Pill */}
          <div ref={topbarMenuRef} className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {isInternalPreview ? (
              <span
                title="当前为工作台实时预览（读取实时需求、原型与草稿，便于验收与打点）；评审站严格只展示已发布的正式版本"
                className="hidden items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 lg:inline-flex"
              >
                <Eye className="h-3 w-3 shrink-0" />
                <span>实时预览</span>
              </span>
            ) : activeSnapshot ? (
              <span
                title={[
                  `当前正式版：${activeSnapshot.versionLabel}`,
                  activeSnapshot.note ? `说明：${activeSnapshot.note}` : '',
                  activeSnapshot.activatedAt
                    ? `冻结时间：${new Date(activeSnapshot.activatedAt).toLocaleString('zh-CN')}`
                    : '',
                  typeof activeSnapshot.requirementCount === 'number' ||
                  typeof activeSnapshot.pageCount === 'number'
                    ? `范围：${activeSnapshot.requirementCount ?? 0} 个需求 · ${activeSnapshot.pageCount ?? 0} 个页面`
                    : ''
                ]
                  .filter(Boolean)
                  .join('\n')}
                className="hidden items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 lg:inline-flex"
              >
                <BadgeCheck className="h-3 w-3 shrink-0" />
                <span className="max-w-[150px] truncate"><span className="hidden xl:inline">当前</span>正式版 {activeSnapshot.versionLabel}</span>
              </span>
            ) : null}

            {/* 0. Account Notification Bell */}
            <button
              type="button"
              onClick={() => {
                setToolsMenuOpen(false);
                setAccountMenuOpen(false);
                setNotificationsOpen(true);
              }}
              title="消息通知"
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#334155] transition hover:bg-[#f8f5f0] hover:text-[#0f172a]"
            >
              <Bell className="h-4 w-4 text-[#64748b]" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                  {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                </span>
              )}
            </button>

            {/* 1. Annotations (Primary Review Action) */}
            <button
              type="button"
              aria-label="评论"
              title="评论"
              onClick={() => {
                setToolsMenuOpen(false);
                setAccountMenuOpen(false);
                setAnnotationsOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-[#334155] transition hover:bg-[#f8f5f0] hover:text-[#0f172a]"
            >
              <MessageSquareText className="h-4 w-4 text-[#64748b]" />
              <span className="hidden lg:inline">评论</span>
              {annotationCount > 0 && (
                <span
                  className="rounded-full px-1.5 py-0.2 text-[10px] font-bold text-white"
                  style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
                >
                  {annotationCount}
                </span>
              )}
            </button>

            {/* 2a. Update Logs with Hover Preview */}
            <div
              className="relative hidden 2xl:block"
              onMouseEnter={() => hoverIntent(() => {
                setToolsMenuOpen(false);
                setAccountMenuOpen(false);
                setHoverPanel('updates');
              })}
              onMouseLeave={() => leaveWithGrace(() => setHoverPanel(p => (p === 'updates' ? null : p)))}
            >
              <button
                type="button"
                aria-label="更新日志"
                title="更新日志"
                onClick={() => {
                  setHoverPanel(null);
                  setLogsModalTab('updates');
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                  hoverPanel === 'updates'
                    ? 'bg-[#f8f5f0] text-[#0f172a]'
                    : 'text-[#334155] hover:bg-[#f8f5f0] hover:text-[#0f172a]'
                }`}
              >
                <History className="h-4 w-4 text-[#64748b]" />
                <span>更新日志</span>
              </button>

              {hoverPanel === 'updates' && (
                <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-50">
                  <Suspense fallback={null}>
                    <ReviewLogsModal
                      variant="popover"
                      open
                      initialTab="updates"
                      hideStatusTab={!canViewStatusLogs}
                      isRestrictedScope={isGuest || Boolean(member?.scopeType && member.scopeType !== 'project')}
                      onClose={() => setHoverPanel(null)}
                      updateRecords={updateRecords}
                      statusHistory={statusHistory}
                      milestones={milestones}
                      requirements={scopedRequirements}
                      pages={scopedPages}
                      versions={versions}
                      onSelect={handleSelectTarget}
                    />
                  </Suspense>
                </div>
              )}
            </div>

            {/* 2b. Status Logs with Full Hover Popover */}
            {canViewStatusLogs && (
              <div
                className="relative hidden 2xl:block"
                onMouseEnter={() => hoverIntent(() => {
                  setToolsMenuOpen(false);
                  setAccountMenuOpen(false);
                  setHoverPanel('status');
                })}
                onMouseLeave={() => leaveWithGrace(() => setHoverPanel(p => (p === 'status' ? null : p)))}
              >
                <button
                  type="button"
                aria-label="状态日志"
                title="状态日志"
                  onClick={() => {
                    setHoverPanel(null);
                    setLogsModalTab('status');
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                    hoverPanel === 'status'
                      ? 'bg-[#f8f5f0] text-[#0f172a]'
                      : 'text-[#334155] hover:bg-[#f8f5f0] hover:text-[#0f172a]'
                  }`}
                >
                  <Activity className="h-4 w-4 text-[#64748b]" />
                  <span>状态日志</span>
                </button>

                {hoverPanel === 'status' && (
                  <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-50">
                    <Suspense fallback={null}>
                      <ReviewLogsModal
                        variant="popover"
                        open
                        initialTab="status"
                        hideStatusTab={!canViewStatusLogs}
                        isRestrictedScope={isGuest || Boolean(member?.scopeType && member.scopeType !== 'project')}
                        onClose={() => setHoverPanel(null)}
                        updateRecords={updateRecords}
                        statusHistory={statusHistory}
                        milestones={milestones}
                        requirements={scopedRequirements}
                        pages={scopedPages}
                        versions={versions}
                        onSelect={handleSelectTarget}
                      />
                    </Suspense>
                  </div>
                )}
              </div>
            )}

            {/* v2.14.4: below 2xl the logs and specs live in one labelled menu, for every role and width. */}
            <div ref={recordsRef} className="relative 2xl:hidden">
              <button
                type="button"
                aria-expanded={hasRecordMenu ? recordsOpen : undefined}
                aria-label={recordsLabel}
                title={recordsLabel}
                onClick={() => {
                  setToolsMenuOpen(false);
                  setAccountMenuOpen(false);
                  if (!hasRecordMenu) setLogsModalTab('updates');
                  else setRecordsOpen((v) => !v);
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                  recordsOpen ? 'bg-[#f8f5f0] text-[#0f172a]' : 'text-[#334155] hover:bg-[#f8f5f0] hover:text-[#0f172a]'
                }`}
              >
                <History className="h-4 w-4 text-[#64748b]" />
                <span className="hidden xl:inline">{recordsLabel}</span>
                {hasRecordMenu && <ChevronDown className={`h-3.5 w-3.5 text-[#94a3b8] transition-transform ${recordsOpen ? 'rotate-180' : ''}`} />}
              </button>
              {hasRecordMenu && recordsOpen && (
                <div className="ui-pop origin-top-right absolute right-0 top-full z-40 pt-1.5">
                  <div className="w-56 rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.12)]">
                    <button
                      type="button"
                      onClick={() => {
                        setRecordsOpen(false);
                        setLogsModalTab('updates');
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas hover:text-[#0f172a]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <History className="h-3.5 w-3.5 text-[#64748b]" />
                        更新日志
                      </span>
                      <span className="text-[10px] text-[#94a3b8]">{updateRecords.length}</span>
                    </button>
                    {canViewStatusLogs && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecordsOpen(false);
                          setLogsModalTab('status');
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas hover:text-[#0f172a]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Activity className="h-3.5 w-3.5 text-[#64748b]" />
                          状态日志
                        </span>
                        <span className="text-[10px] text-[#94a3b8]">{statusHistory.length}</span>
                      </button>
                    )}
                    {specialSpecs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecordsOpen(false);
                          setSpecialSpecsOpen(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas hover:text-[#0f172a]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <BookMarked className="h-3.5 w-3.5 text-review-600" />
                          全局规范
                        </span>
                        <span className="text-[10px] text-[#94a3b8]">{specialSpecs.length}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Quick Jump Palette Trigger (Cmd/Ctrl + K) */}
            <button
              type="button"
              aria-label="快速跳转" onClick={() => setQuickJumpOpen(true)}
              className="h-8 items-center gap-1.5 rounded-lg border border-[#e5dfd6] bg-canvas px-2.5 text-xs font-medium text-[#475569] transition hover:border-review-300 hover:bg-white hover:text-review-700 inline-flex cursor-pointer"
              title="按编号、旧编号或页面名快速跳转（Cmd+K / Ctrl+K）"
            >
              <Search className="h-3.5 w-3.5 text-[#64748b]" />
              <span className="hidden xl:inline">快速跳转</span>
              <kbd className="hidden rounded border border-[#dcd5cb] bg-white px-1 py-0.2 font-mono text-[10px] text-[#64748b] xl:inline">
                {IS_MAC ? '⌘K' : 'Ctrl K'}
              </kbd>
            </button>

            {/* Project Global Special Specs with Hover Preview */}
            {specialSpecs.length > 0 && (
              <div
                className="relative hidden 2xl:block"
                onMouseEnter={() => hoverIntent(() => {
                  setToolsMenuOpen(false);
                  setAccountMenuOpen(false);
                  setHoverPanel('specs');
                })}
                onMouseLeave={() => leaveWithGrace(() => setHoverPanel(p => (p === 'specs' ? null : p)))}
              >
                <button
                  type="button"
                aria-label="全局规范"
                title="全局规范"
                  onClick={() => {
                    setHoverPanel(null);
                    setSpecialSpecsOpen(true);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition cursor-pointer ${
                    hoverPanel === 'specs'
                      ? 'bg-[#f8f5f0] text-review-700'
                      : 'text-[#334155] hover:bg-[#f8f5f0] hover:text-review-700'
                  }`}
                >
                  <BookMarked className="h-4 w-4 text-review-600" />
                  <span>全局规范</span>
                </button>

                {hoverPanel === 'specs' && (
                  <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-40">
                    <div className="w-80 rounded-xl border border-[#e5dfd6] bg-white p-3 shadow-[0_12px_32px_rgba(15,23,42,0.12)]">
                      <div className="mb-2 flex items-center justify-between border-b border-[#f1ece4] pb-1.5">
                        <span className="text-xs font-bold text-[#1e293b]">
                          项目全局专项规范 ({specialSpecs.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setHoverPanel(null);
                            setSpecialSpecsOpen(true);
                          }}
                          className="text-[11px] font-semibold text-review-600 hover:underline"
                        >
                          查看全文 →
                        </button>
                      </div>
                      <div className="space-y-1.5 max-h-64 overflow-y-auto">
                        {specialSpecs.slice(0, 6).map((sp) => (
                          <div
                            key={sp.id}
                            className="rounded-lg bg-[#f8fafc] px-2.5 py-1.5 text-xs"
                          >
                            <div className="truncate font-semibold text-[#1e293b]">
                              {sp.label}
                            </div>
                            {sp.markdown && (
                              <p className="mt-0.5 line-clamp-2 text-[11px] text-[#64748b]">
                                {sp.markdown.replace(/[#*`>\-]/g, '').trim()}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. Engineering Tools Dropdown (Hover + Click) */}
            {(canViewContracts || canViewDevIssues) && (
              <div
                className="relative"
                onMouseEnter={() => hoverIntent(() => {
                  setHoverPanel(null);
                  setAccountMenuOpen(false);
                  setToolsMenuOpen(true);
                })}
                onMouseLeave={() => leaveWithGrace(() => setToolsMenuOpen(false))}
              >
                <button
                  type="button"
                aria-label="研发工具"
                title="研发工具"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    setToolsMenuOpen((v) => !v);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                    toolsMenuOpen
                      ? 'bg-[#f8f5f0] text-[#0f172a]'
                      : 'text-[#334155] hover:bg-[#f8f5f0] hover:text-[#0f172a]'
                  }`}
                >
                  <Layers className="h-4 w-4 text-[#64748b]" />
                  <span className="hidden lg:inline">研发工具</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#94a3b8] transition-transform ${
                      toolsMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {toolsMenuOpen && (
                  <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-40">
                  <div className="w-52 rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.12)]">
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setAgentGuideOpen(true);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-[#0f172a] transition hover:bg-canvas"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Bot className="h-3.5 w-3.5" style={{ color: brandColor }} />
                        Agent 接入指南
                      </span>
                      <span className="rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                        MCP
                      </span>
                    </button>
                    <div className="my-1 border-t border-[#f1ece4]" />
                    {canViewContracts && (
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          setContractsOpen(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas hover:text-[#0f172a]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <BookOpen className="h-3.5 w-3.5 text-[#64748b]" />
                          接口文档与契约
                        </span>
                        {contracts.length + apiDocs.length > 0 && (
                          <span className="rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-semibold text-[#64748b]">
                            {contracts.length + apiDocs.length}
                          </span>
                        )}
                      </button>
                    )}

                    {canViewDevIssues && (
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          setDevCollabOpen(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas hover:text-[#0f172a]"
                      >
                        <span className="inline-flex items-center gap-2">
                          <MessageSquareCode className="h-3.5 w-3.5 text-[#64748b]" />
                          研发协同
                        </span>
                      </button>
                    )}

                  </div>
                  </div>
                )}
              </div>
            )}

            {/* 4. Account Avatar Pill + Profile/Refresh/Logout Popover (Hover + Click) */}
            <div
              className="relative ml-1 border-l border-[#ebe3d8] pl-2"
              onMouseEnter={() => hoverIntent(() => {
                if (authType === 'member' && member) {
                  setHoverPanel(null);
                  setToolsMenuOpen(false);
                  setAccountMenuOpen(true);
                }
              })}
              onMouseLeave={() => leaveWithGrace(() => setAccountMenuOpen(false))}
            >
              {authType === 'member' && member ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setAccountMenuOpen((v) => !v);
                    }}
                    aria-label={`账号：${member.displayName || member.username}`}
                    className={`inline-flex h-8 items-center gap-2 rounded-full border px-2 pr-2.5 text-xs font-medium transition ${
                      accountMenuOpen
                        ? 'border-[#d6cfc4] bg-canvas text-[#0f172a]'
                        : 'border-transparent hover:border-[#e8e1d7] hover:bg-canvas text-[#334155]'
                    }`}
                  >
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                      style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
                    >
                      {[...(member.displayName || member.username || 'U')][0]?.toUpperCase()}
                    </span>
                    <span className="hidden max-w-[88px] truncate xl:inline">
                      {member.displayName || member.username}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-[#94a3b8]" />
                  </button>

                  {accountMenuOpen && (
                    <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-40">
                    <div className="w-56 rounded-xl border border-[#e5dfd6] bg-white p-2 shadow-[0_12px_32px_rgba(15,23,42,0.12)]">
                      <div className="border-b border-[#f1ece4] px-2.5 pb-2.5 pt-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-[#1e293b]">
                            {member.displayName || member.username}
                          </span>
                          <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10px] font-semibold text-[#475569]">
                            {(
                              {
                                admin: '项目管理员',
                                pm: '产品经理',
                                designer: 'UI/UX 设计师',
                                fullstack: '全栈研发',
                                frontend: '前端研发',
                                backend: '后端研发',
                                qa: '测试工程师',
                                customer: '客户 / 业务方',
                                dev: '全栈研发'
                              } as Record<string, string>
                            )[member.role?.toLowerCase() ?? 'customer'] ?? member.role}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-[#94a3b8]">
                          <span className="font-mono">@{member.username}</span>
                          <span>
                            {member.scopeType === 'version'
                              ? '按版本范围'
                              : member.scopeType === 'requirement'
                                ? '按需求范围'
                                : '全项目权限'}
                          </span>
                        </div>
                      </div>

                      <div className="pt-1.5 space-y-0.5">
                        {/* Shown here only for people without the 研发工具 menu, which already lists it. */}
                        {member.role?.toLowerCase() !== 'customer' && !(canViewContracts || canViewDevIssues) && (
                          <button
                            type="button"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              setAgentGuideOpen(true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas"
                          >
                            <Bot className="h-3.5 w-3.5" style={{ color: brandColor }} />
                            <span>Agent 接入指南</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setPushModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas"
                        >
                          <BellRing className="h-3.5 w-3.5 text-[#64748b]" />
                          <span>消息推送设置</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setPasswordModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-[#64748b]" />
                          <span>修改登录密码</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void fetchReviewData();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#334155] transition hover:bg-canvas"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-[#64748b] ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
                          />
                          <span>刷新评审数据</span>
                        </button>
                        <button
                          type="button"
                          disabled={loggingOut}
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void handleLogout();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>退出登录</span>
                        </button>
                      </div>
                    </div>
                    </div>
                  )}
                </>
              ) : authType === 'workbench' ? (
                // v2.13: a PM arriving from the workbench has full rights here; say so instead of "访客只读".
                <a
                  href="/"
                  title="你正以工作台账号（可编辑）查看，点击返回工作台"
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  返回工作台
                </a>
              ) : (
                <span className="inline-flex h-8 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 text-xs font-medium text-amber-800">
                  <Eye className="h-3.5 w-3.5" />
                  访客预览（只读）
                </span>
              )}
            </div>
          </div>
          {/* v2.7.6: phones get the view tabs on their own row (the top row has no room). */}
          <nav className="-mx-4 grid w-[calc(100%+2rem)] basis-full grid-cols-4 border-t border-[#e6dfd5] bg-white sm:hidden" aria-label="评审视图切换（移动端）">
            {VIEW_TABS.map((tab) => {
              const active = effectiveViewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSwitchMode(tab.id)}
                  className={`relative h-10 text-[13px] font-semibold ${active ? '' : 'text-[#64748b]'}`}
                  style={active ? { color: brandColor } : undefined}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute inset-x-4 bottom-0 h-[2.5px] rounded-t-full" style={{ backgroundColor: brandColor }} />
                  )}
                </button>
              );
            })}
          </nav>
        </header>
      )}
    </>
  );
}
