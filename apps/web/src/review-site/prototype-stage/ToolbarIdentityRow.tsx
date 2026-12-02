import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Crosshair, Download, FileText, GitBranch } from 'lucide-react';
import { ReviewStatusBadge } from '../badges';
import { CanvasViewControls } from './CanvasViewControls';
import { FlowStepQuickJump, FlowUpstreamChips, FlowZoomToggle } from './FlowPortalCards';
import { ScreenNavStrip } from './ScreenNavStrip';
import type { PrototypeStageModel } from './usePrototypeStageModel';

/**
 * v2.7.28 Single-Row Prototype Toolbar:
 * Left-aligned:  编号 ｜ 状态 ｜ PRD ｜ 子视图
 * Right-aligned: 目录 ｜ 标点 ｜ 交互说明
 * (Removed 适应屏幕, 专注画布, 流转, 分享链接, 新窗口.)
 */
export function ToolbarIdentityRow({ m }: { m: PrototypeStageModel }) {
  const {
    page,
    requirement,
    viewMode,
    pinMode,
    canChangeStatus,
    readOnly,
    hideStatus,
    onTogglePinMode,
    onOpenRequirementPrd,
    onDownloadPrd,
    dictionaries,
    breadcrumbSegments,
    copied,
    displayCode,
    handleCopyCode,
    openPageStatusMenu,
    isQuickSpec,
    showPrdToolbarBtn,
    showPrdDownloadBtn,
    navItems,
    isMobile,
    mobileDisplay,
    setMobileDisplay,
    activeRequirementFlow,
    activeFlowCounts,
    flowLinearScreens,
    activeFlowScreenIdx,
    prevFlowScreen,
    nextFlowScreen,
    openSingleScreen,
    flowRoleFilter,
    setFlowRoleFilter,
    flowViewLatest,
    setFlowViewLatest,
    isFlowStoryboardActive,
    storyboardZoom,
    setStoryboardZoom,
    scrollToFlowStep,
    flowGraphLinks,
    flowStepNavItems,
    onSelectFlow,
    setActiveFlowId,
  } = m;

  const isPagesView = viewMode === 'pages';
  const showPrd = !isPagesView && !readOnly && Boolean(requirement) && (showPrdToolbarBtn || showPrdDownloadBtn);
  const showSubViews = navItems.length > 1 && !isFlowStoryboardActive;

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [toolbarWidth, setToolbarWidth] = useState<number>(1280);

  useEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    setToolbarWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number' && w > 0) setToolbarWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasFlowNav =
    isFlowStoryboardActive &&
    Boolean(activeRequirementFlow) &&
    (flowGraphLinks.upstreamLinks.length > 0 || flowStepNavItems.length >= 4);

  const estimatedSingleRowWidth = (() => {
    if (!isFlowStoryboardActive || !activeRequirementFlow) return 0;
    let w = 360; // code + title + counts
    if (!hideStatus && !isPagesView) w += 170; // status badge + change-role badge
    if (showPrd) w += 130;
    if (showSubViews) w += 180;
    if (flowGraphLinks.upstreamLinks.length > 0) w += 104 * flowGraphLinks.upstreamLinks.length;
    if (flowStepNavItems.length >= 4) w += 48 + 28 * flowStepNavItems.length;
    if (!isPagesView) {
      w += 260;
      if (activeFlowCounts.updatable > 0) w += 165;
    }
    w += 420; // zoom + pin + single-screen toggle + history button + padding
    return w;
  })();

  const useTwoRowFlowBar =
    isFlowStoryboardActive &&
    Boolean(activeRequirementFlow) &&
    (hasFlowNav || !isPagesView) &&
    toolbarWidth < estimatedSingleRowWidth;

  const estimatedSubViewsSingleRowWidth = (() => {
    if (!showSubViews || useTwoRowFlowBar) return 0;
    let w = 280; // code + title
    if (!hideStatus && !isPagesView) w += 82;
    if (showPrd) w += 110;
    if (!isMobile && breadcrumbSegments.length > 0) w += 220;
    w += 240; // pin + spec + controls + padding
    w += 84 + Math.max(2, navItems.length) * 86;
    return w;
  })();

  const useTwoRowSubViewsBar =
    showSubViews &&
    !useTwoRowFlowBar &&
    toolbarWidth < estimatedSubViewsSingleRowWidth;

  const handleUpstreamJump = (flow: NonNullable<typeof activeRequirementFlow>, targetPageId?: string) => {
    if (onSelectFlow) {
      onSelectFlow(flow, targetPageId);
    } else {
      setActiveFlowId(flow.id);
    }
  };

  const flowFilterControls =
    isFlowStoryboardActive && activeRequirementFlow && !isPagesView ? (
      <div className="flex shrink-0 items-center gap-1.5">
        {activeFlowCounts.updatable > 0 && (
          <div className="flex items-center rounded-md bg-sky-50 p-0.5 ring-1 ring-sky-200 text-[10.5px]">
            <button
              type="button"
              onClick={() => setFlowViewLatest(false)}
              className={`rounded px-1.5 py-0.5 font-semibold transition-all cursor-pointer ${
                !flowViewLatest ? 'bg-white text-slate-900 shadow-2xs' : 'text-sky-700 hover:text-sky-900'
              }`}
            >
              本需求版
            </button>
            <button
              type="button"
              onClick={() => setFlowViewLatest(true)}
              className={`rounded px-1.5 py-0.5 font-semibold transition-all cursor-pointer ${
                flowViewLatest ? 'bg-sky-600 text-white shadow-2xs' : 'text-sky-700 hover:text-sky-900'
              }`}
            >
              最新演进 ({activeFlowCounts.updatable})
            </button>
          </div>
        )}
        <div className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setFlowRoleFilter('all')}
            className={`rounded px-2 py-0.5 font-semibold cursor-pointer ${
              flowRoleFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            全部 {activeFlowCounts.total}
          </button>
          <button
            type="button"
            onClick={() => setFlowRoleFilter('new')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold cursor-pointer ${
              flowRoleFilter === 'new' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-emerald-700/80 hover:text-emerald-800'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            新增 {activeFlowCounts.new}
          </button>
          <button
            type="button"
            onClick={() => setFlowRoleFilter('modified')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold cursor-pointer ${
              flowRoleFilter === 'modified' ? 'bg-white text-amber-700 shadow-2xs' : 'text-amber-700/80 hover:text-amber-800'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            改版 {activeFlowCounts.modified}
          </button>
          <button
            type="button"
            onClick={() => setFlowRoleFilter('reused')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold cursor-pointer ${
              flowRoleFilter === 'reused' ? 'bg-white text-slate-700 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            复用 {activeFlowCounts.reused}
          </button>
        </div>
      </div>
    ) : null;

  return (
    <div ref={toolbarRef} className="flex w-full flex-col">
      <div className="flex min-h-[44px] items-center justify-between gap-2 px-3.5 py-1.5">
        {/* Left Group: 编号 ｜ 状态 ｜ PRD ｜ 子视图 (单行模式下附带上游与步骤快跳) */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {/* 1. 编号（泳道流程页展示流程编号如 F-C-01；单屏展示页面编号） */}
        <button
          type="button"
          onClick={() => void handleCopyCode()}
          title={isFlowStoryboardActive ? '点击复制当前主流程编号' : '点击复制当前页面编号'}
          className={`inline-flex h-[28px] shrink-0 cursor-copy items-center gap-1.5 rounded-[4px] border px-2.5 font-mono text-xs font-bold transition ${
            isFlowStoryboardActive
              ? 'border-slate-800 bg-slate-900 text-white hover:bg-slate-800'
              : 'border-[#d5dde3] bg-[#f3f6f8] text-[#34444e] hover:border-[#95a8b6] hover:bg-[#eaf0f4]'
          }`}
        >
          {copied ? (
            <Check className="ui-check h-3.5 w-3.5 text-emerald-400" />
          ) : isFlowStoryboardActive ? (
            <GitBranch className="h-3 w-3 text-amber-300" />
          ) : (
            <Copy className="h-3 w-3 text-[#67757e]" />
          )}
          <span>
            {isFlowStoryboardActive && activeRequirementFlow?.flowVersionCode
              ? activeRequirementFlow.flowVersionCode
              : displayCode}
          </span>
        </button>

        {isFlowStoryboardActive && activeRequirementFlow ? (
          <div className="flex min-w-0 shrink items-center gap-1.5">
            <h2
              className="max-w-[240px] truncate text-xs font-bold text-[#1e293b]"
              title={activeRequirementFlow.description || activeRequirementFlow.title}
            >
              {activeRequirementFlow.projectFlowTitle || activeRequirementFlow.title}
            </h2>
            <span className="shrink-0 whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600">
              {activeRequirementFlow.nodes.length} 主步骤 · {activeFlowCounts.total} 屏
            </span>
          </div>
        ) : (
          <h2
            className="max-w-[220px] truncate text-xs font-bold text-[#1e293b]"
            title={page.title}
          >
            {page.title}
          </h2>
        )}

        {isMobile && mobileDisplay === 'single' && activeRequirementFlow && (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMobileDisplay('storyboard')}
              title="返回流程画板（快捷键 Esc）"
              className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[4px] border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3" />
              <span>返回流程画板 ({activeRequirementFlow.projectFlowCode || activeRequirementFlow.title})</span>
            </button>
            {flowLinearScreens.length > 1 && activeFlowScreenIdx >= 0 && (
              <div className="flex shrink-0 items-center gap-1.5">
                {prevFlowScreen && (
                  <button
                    type="button"
                    onClick={() => openSingleScreen(prevFlowScreen.pageId)}
                    title={`前一屏：${prevFlowScreen.code} ${prevFlowScreen.title}（快捷键 ←）`}
                    className="inline-flex h-[28px] max-w-[200px] items-center gap-1 rounded-[4px] border border-[#d5dde3] bg-white px-2 text-[11px] font-medium text-[#34444e] transition hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                  >
                    <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="shrink-0 text-slate-400">前一屏：</span>
                    <span className="truncate font-semibold text-slate-800">{prevFlowScreen.title}</span>
                  </button>
                )}
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-500">
                  {activeFlowScreenIdx + 1} / {flowLinearScreens.length}
                </span>
                {nextFlowScreen && (
                  <button
                    type="button"
                    onClick={() => openSingleScreen(nextFlowScreen.pageId)}
                    title={`后一屏：${nextFlowScreen.code} ${nextFlowScreen.title}（快捷键 →）`}
                    className="inline-flex h-[28px] max-w-[200px] items-center gap-1 rounded-[4px] border border-[#d5dde3] bg-white px-2 text-[11px] font-medium text-[#34444e] transition hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                  >
                    <span className="shrink-0 text-slate-400">后一屏：</span>
                    <span className="truncate font-semibold text-slate-800">{nextFlowScreen.title}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* 2. 状态（按页面视图为产品资产全景图不展示状态；流程画板绑定主流程状态；PC端绑定单页状态） */}
        {!hideStatus && !isPagesView && !(isMobile && mobileDisplay === 'single' && activeRequirementFlow) && (
          <>
            <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
            <div className="flex shrink-0 items-center gap-1.5">
              <ReviewStatusBadge
                status={
                  isFlowStoryboardActive && activeRequirementFlow
                    ? activeRequirementFlow.reviewStatus || 'ready'
                    : page.status
                }
                kind="page"
                interactive={canChangeStatus}
                onClick={openPageStatusMenu}
              />
              {page.previewSource === 'draft' && (
                <span
                  className="inline-flex h-[22px] shrink-0 items-center rounded-full border border-[#f59e0b] bg-[#fef3c7] px-2 text-[10.5px] font-bold text-[#92400e]"
                  title="此页面尚未确认定稿，当前为内部草稿，仅内部成员可见"
                >
                  草稿
                </span>
              )}
              {!isPagesView && (() => {
                const rawRole = page.changeRole;
                if (!rawRole || rawRole === 'new') return null;
                const customRole = dictionaries?.pageChangeRoles?.find(
                  r => r.enabled !== false && r.key === rawRole
                );
                const roleLabel =
                  customRole?.label || (rawRole === 'modified' ? '本次改动' : rawRole);
                return (
                  <span
                    className={`hidden shrink-0 xl:inline-flex h-[22px] items-center rounded-full border px-2 text-[10.5px] font-semibold ${
                      customRole?.isDashed ? 'border-dashed ' : ''
                    }${
                      customRole ? '' : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                    style={
                      customRole
                        ? {
                            backgroundColor: customRole.bgColor,
                            color: customRole.textColor,
                            borderColor: customRole.borderColor,
                          }
                        : undefined
                    }
                    title={page.changeNote ? `${roleLabel}：${page.changeNote}` : roleLabel}
                  >
                    {roleLabel}
                  </span>
                );
              })()}
            </div>
          </>
        )}

        {/* 3. PRD */}
        {showPrd && requirement && (
          <>
            <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
            <div className="flex shrink-0 items-center gap-1">
              {showPrdToolbarBtn && (
                <button
                  type="button"
                  onClick={() => onOpenRequirementPrd(requirement.id)}
                  title={`查看 ${requirement.code} ${requirement.title} ${isQuickSpec ? '变更说明' : 'PRD'}`}
                  className="inline-flex h-[28px] items-center gap-1 rounded-[4px] border border-[#c45f0b] bg-[#c45f0b] px-2.5 text-xs font-semibold text-white transition hover:bg-[#ad5207]"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{isQuickSpec ? '变更说明' : 'PRD'}</span>
                </button>
              )}
              {showPrdDownloadBtn && (
                <button aria-label={`下载 ${requirement.code} ${isQuickSpec ? '变更单' : 'PRD'}`}
                  type="button"
                  onClick={() => onDownloadPrd(requirement)}
                  title={`下载 ${requirement.code} ${isQuickSpec ? '变更单' : 'PRD'}`}
                  className="inline-flex h-[28px] items-center justify-center rounded-[4px] border border-[#d5dde3] bg-white px-2 text-xs font-medium text-[#34444e] transition hover:border-[#95a8b6] hover:bg-[#f8fafc]"
                >
                  <Download className="h-3.5 w-3.5 text-[#67757e]" />
                </button>
              )}
            </div>
          </>
        )}

        {/* 4. 子视图（单行空间充足时放第一行；不够位置时自动降到第二行展示） */}
        {showSubViews && !useTwoRowSubViewsBar && (
          <>
            <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
            <ScreenNavStrip m={m} />
          </>
        )}

        {/* 单行模式：空间充足时直接把上游与步骤快跳放进第一行 */}
        {isFlowStoryboardActive && activeRequirementFlow && !useTwoRowFlowBar && (
          <>
            {flowGraphLinks.upstreamLinks.length > 0 && (
              <>
                <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
                <FlowUpstreamChips
                  upstreamLinks={flowGraphLinks.upstreamLinks}
                  onJumpToFlow={handleUpstreamJump}
                />
              </>
            )}
            {flowStepNavItems.length >= 4 && (
              <>
                <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
                <FlowStepQuickJump
                  steps={flowStepNavItems}
                  showRoleColors={!isPagesView}
                  onJumpToStep={scrollToFlowStep}
                />
              </>
            )}
          </>
        )}
      </div>

      {/* Right Group: 流程筛选(单行态) ｜ 缩放 ｜ 标点 ｜ 视图切换 */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {isFlowStoryboardActive && activeRequirementFlow ? (
          <div className="hidden items-center gap-1.5 lg:flex">
            {!useTwoRowFlowBar && flowFilterControls}
            <FlowZoomToggle zoom={storyboardZoom} onZoomChange={setStoryboardZoom} />
          </div>
        ) : !isMobile ? (
          /* 目录（仅 PC 后台端展示；移动端以主流程为主视角，不在单屏重复展示目录） */
          <div
            className="hidden min-w-0 max-w-[320px] items-center gap-1 overflow-hidden text-xs text-[#98a2aa] sm:flex"
            title={
              breadcrumbSegments.length > 0
                ? `目录：${breadcrumbSegments.join(' → ')}`
                : page.title
            }
          >
            {breadcrumbSegments.length > 0 ? (
              <div className="flex min-w-0 items-center gap-1 truncate">
                <span className="shrink-0 text-[#98a2aa]">目录：</span>
                {breadcrumbSegments.map((seg, idx) => {
                  const isLast = idx === breadcrumbSegments.length - 1;
                  return (
                    <span key={`${seg}-${idx}`} className="inline-flex min-w-0 items-center gap-1">
                      {idx > 0 && <span className="shrink-0 text-[#b0bac2]">→</span>}
                      <span
                        className={
                          isLast
                            ? 'truncate font-semibold text-[#34444e]'
                            : 'max-w-[110px] truncate text-[#67757e]'
                        }
                      >
                        {seg}
                      </span>
                    </span>
                  );
                })}
              </div>
            ) : (
              <span className="truncate font-semibold text-[#34444e]">{page.title}</span>
            )}
          </div>
        ) : null}

        {/* 标点 */}
        {!readOnly && (
          <>
            <div className="hidden h-3.5 w-[1px] shrink-0 bg-[#dfe5e9] sm:block" />
            <button
              type="button"
              onClick={() => onTogglePinMode(!pinMode)}
              title={pinMode ? '取消打点' : '在页面上打点添加评论'}
              className={[
                'inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[4px] border px-2.5 text-xs font-medium transition',
                pinMode
                  ? 'border-[var(--review-brand)] bg-review-600 text-white shadow-xs'
                  : 'border-[#d5dde3] bg-white text-[#34444e] hover:border-[var(--review-brand)] hover:text-review-700',
              ].join(' ')}
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>{pinMode ? '取消打点' : '打点评论'}</span>
            </button>
          </>
        )}

        {/* 交互说明 (+ 流程泳道 / 历史版本 / 主视觉对比) */}
        <CanvasViewControls m={m} />
      </div>
      </div>

      {/* 双行自适应子栏：一行放不下时自动切换，左导航（上游 + 步骤快跳）、右筛选（全部/新增/改版/复用） */}
      {useTwoRowFlowBar && activeRequirementFlow && (
        <div className="flex min-h-[34px] items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/75 px-3.5 py-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {flowGraphLinks.upstreamLinks.length > 0 && (
              <FlowUpstreamChips
                upstreamLinks={flowGraphLinks.upstreamLinks}
                onJumpToFlow={handleUpstreamJump}
              />
            )}
            {flowGraphLinks.upstreamLinks.length > 0 && flowStepNavItems.length >= 4 && (
              <div className="h-3.5 w-[1px] shrink-0 bg-slate-200" />
            )}
            {flowStepNavItems.length >= 4 && (
              <FlowStepQuickJump
                steps={flowStepNavItems}
                showRoleColors={!isPagesView}
                onJumpToStep={scrollToFlowStep}
              />
            )}
          </div>
          {flowFilterControls && <div className="ml-auto shrink-0">{flowFilterControls}</div>}
        </div>
      )}
      {/* 管理后台 / 多子视图自适应第二行：第一行放不下时自动展开完整子视图条，避免挤压标题 */}
      {useTwoRowSubViewsBar && (
        <div className="flex min-h-[34px] items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/75 px-3.5 py-1">
          <ScreenNavStrip m={m} />
        </div>
      )}
    </div>
  );
}
