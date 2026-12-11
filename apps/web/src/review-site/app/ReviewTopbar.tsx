import { useEffect, useRef, useState } from 'react';

import { Activity, ArrowLeft, Bell, BellRing, BookOpen, Bot, ChevronDown, Eye, History, KeyRound, Layers, LogOut, Menu, MessageSquareCode, MessageSquareText, RefreshCw, BookMarked, Search, X } from 'lucide-react';

import type { ViewMode } from '../types';
import { useSlidingIndicator } from '../../components/ui/motion';

import type { ReviewSiteModel } from './useReviewSiteModel';
import { formatTimestamp } from '../../lib/format';
import { useDismiss } from '../../hooks/useDismiss';
import { memberRoleLabel } from '../../lib/labels';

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
  // A menu that hover has just opened stays open when its button is then clicked; only a click on a
  // menu the user opened by clicking closes it. A click also cancels a hover open still pending.
  const openedByHover = useRef(false);
  const hoverIntent = (open: () => void) => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      openedByHover.current = true;
      open();
    }, 280);
  };
  const toggleOnClick = (setOpen: (update: (open: boolean) => boolean) => void) => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    const keepOpen = openedByHover.current;
    openedByHover.current = false;
    setOpen(open => keepOpen || !open);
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
    reloadReviewData,
    contracts,
    apiDocs,
    updateRecords,
    statusHistory,
    activeSnapshot,
    effectiveViewMode,
    canViewStatusLogs,
    canViewContracts,
    canViewDevIssues,
    handleSwitchMode,
    handleLogout,
  } = m;
  const [recordsOpen, setRecordsOpen] = useState(false);
  const recordsRef = useRef<HTMLDivElement>(null);
  useDismiss(recordsRef, () => setRecordsOpen(false), recordsOpen);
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
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-[#202d3d] hover:bg-slate-50 md:hidden"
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
              <span className="truncate text-[15px] font-bold leading-tight text-slate-800 max-w-[140px] sm:max-w-[200px] lg:max-w-[120px] xl:max-w-[200px]" title={project.name}>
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
                      active ? 'text-review-700' : 'text-slate-500 hover:text-slate-800'
                    }`}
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
                className="hidden items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary lg:inline-flex"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <span>实时预览</span>
              </span>
            ) : activeSnapshot ? (
              <span
                title={[
                  `当前正式版：${activeSnapshot.versionLabel}`,
                  activeSnapshot.note ? `说明：${activeSnapshot.note}` : '',
                  activeSnapshot.activatedAt
                    ? `冻结时间：${formatTimestamp(activeSnapshot.activatedAt)}`
                    : '',
                  typeof activeSnapshot.requirementCount === 'number' ||
                  typeof activeSnapshot.pageCount === 'number'
                    ? `范围：${activeSnapshot.requirementCount ?? 0} 个需求 · ${activeSnapshot.pageCount ?? 0} 个页面`
                    : ''
                ]
                  .filter(Boolean)
                  .join('\n')}
                className="hidden items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary lg:inline-flex"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                <span className="max-w-[150px] truncate">正式版 {activeSnapshot.versionLabel}</span>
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
              className="ui-press relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 transition hover:bg-[#f8f5f0] hover:text-slate-900"
            >
              <Bell className="h-4 w-4 text-slate-500" />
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
              className="ui-press inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-slate-700 transition hover:bg-[#f8f5f0] hover:text-slate-900"
            >
              <MessageSquareText className="h-4 w-4 text-slate-500" />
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

            {/* 2. Consolidated Records & Specs Menu (always folded at all viewport widths) */}
            <div ref={recordsRef} className="relative">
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
                className={`ui-press inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition cursor-pointer ${
                  recordsOpen ? 'bg-canvas text-ink' : 'text-ink-secondary hover:bg-canvas hover:text-ink'
                }`}
              >
                <History className="h-4 w-4 text-ink-muted" />
                <span className="hidden lg:inline">{recordsLabel}</span>
                {hasRecordMenu && <ChevronDown className={`h-3.5 w-3.5 text-stone-400 transition-transform ${recordsOpen ? 'rotate-180' : ''}`} />}
              </button>
              {hasRecordMenu && recordsOpen && (
                <div className="ui-pop origin-top-right absolute right-0 top-full z-40 pt-1.5">
                  <div className="w-56 overscroll-contain rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(28,25,23,0.12)]">
                    <button
                      type="button"
                      onClick={() => {
                        setRecordsOpen(false);
                        setLogsModalTab('updates');
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas hover:text-slate-900"
                    >
                      <span className="inline-flex items-center gap-2">
                        <History className="h-3.5 w-3.5 text-slate-500" />
                        更新日志
                      </span>
                      <span className="text-[10px] text-slate-400">{updateRecords.length}</span>
                    </button>
                    {canViewStatusLogs && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecordsOpen(false);
                          setLogsModalTab('status');
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas hover:text-slate-900"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Activity className="h-3.5 w-3.5 text-slate-500" />
                          状态日志
                        </span>
                        <span className="text-[10px] text-slate-400">{statusHistory.length}</span>
                      </button>
                    )}
                    {specialSpecs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecordsOpen(false);
                          setSpecialSpecsOpen(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas hover:text-slate-900"
                      >
                        <span className="inline-flex items-center gap-2">
                          <BookMarked className="h-3.5 w-3.5 text-review-600" />
                          全局规范
                        </span>
                        <span className="text-[10px] text-slate-400">{specialSpecs.length}</span>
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
              className="ui-press h-8 items-center gap-1.5 rounded-lg border border-line-control bg-wash px-2.5 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:bg-white hover:text-ink inline-flex cursor-pointer"
              title="按编号、旧编号或页面名快速跳转（Cmd+K / Ctrl+K）"
            >
              <Search className="h-3.5 w-3.5 text-ink-muted" />
              <span className="hidden xl:inline">快速跳转</span>
              <kbd className="hidden rounded border border-line-control bg-white px-1 py-0.2 font-mono text-[10px] text-ink-muted xl:inline">
                {IS_MAC ? '⌘K' : 'Ctrl K'}
              </kbd>
            </button>

            {/* 3. Engineering Tools Dropdown (Hover + Click) */}
            {(canViewContracts || canViewDevIssues) && (
              <div
                className="relative"
                onMouseEnter={() => hoverIntent(() => {
                  setRecordsOpen(false);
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
                    toggleOnClick(setToolsMenuOpen);
                  }}
                  className={`ui-press inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                    toolsMenuOpen
                      ? 'bg-[#f8f5f0] text-slate-900'
                      : 'text-slate-700 hover:bg-[#f8f5f0] hover:text-slate-900'
                  }`}
                >
                  <Layers className="h-4 w-4 text-slate-500" />
                  <span className="hidden lg:inline">研发工具</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                      toolsMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {toolsMenuOpen && (
                  <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-40">
                  <div className="w-52 overscroll-contain rounded-xl border border-[#e5dfd6] bg-white p-1.5 shadow-[0_12px_32px_rgba(28,25,23,0.12)]">
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setAgentGuideOpen(true);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-slate-900 transition hover:bg-canvas"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Bot className="h-3.5 w-3.5 text-review-700" />
                        Agent 接入指南
                      </span>
                      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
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
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas hover:text-slate-900"
                      >
                        <span className="inline-flex items-center gap-2">
                          <BookOpen className="h-3.5 w-3.5 text-slate-500" />
                          接口文档与契约
                        </span>
                        {contracts.length + apiDocs.length > 0 && (
                          <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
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
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas hover:text-slate-900"
                      >
                        <span className="inline-flex items-center gap-2">
                          <MessageSquareCode className="h-3.5 w-3.5 text-slate-500" />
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
                  setRecordsOpen(false);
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
                      toggleOnClick(setAccountMenuOpen);
                    }}
                    aria-label={`账号：${member.displayName || member.username}`}
                    className={`ui-press inline-flex h-8 items-center gap-2 rounded-full border px-2 pr-2.5 text-xs font-medium transition ${
                      accountMenuOpen
                        ? 'border-[#d6cfc4] bg-canvas text-slate-900'
                        : 'border-transparent hover:border-[#e8e1d7] hover:bg-canvas text-slate-700'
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
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  </button>

                  {accountMenuOpen && (
                    <div className="ui-pop origin-top-right absolute right-0 top-full pt-1.5 z-40">
                    <div className="w-56 overscroll-contain rounded-xl border border-[#e5dfd6] bg-white p-2 shadow-[0_12px_32px_rgba(28,25,23,0.12)]">
                      <div className="border-b border-[#f1ece4] px-2.5 pb-2.5 pt-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-slate-800">
                            {member.displayName || member.username}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {memberRoleLabel(member.role || 'customer')}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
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
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas"
                          >
                            <Bot className="h-3.5 w-3.5 text-review-700" />
                            <span>Agent 接入指南</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setPushModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas"
                        >
                          <BellRing className="h-3.5 w-3.5 text-slate-500" />
                          <span>消息推送设置</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setPasswordModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                          <span>修改登录密码</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void reloadReviewData();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-canvas"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 text-slate-500 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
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
                  className={`relative h-10 text-[13px] font-semibold ${active ? 'text-review-700' : 'text-slate-500'}`}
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
