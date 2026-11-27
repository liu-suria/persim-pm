import { Check, Copy, Crosshair, Download, FileText } from 'lucide-react';
import { ReviewStatusBadge } from '../badges';
import { CanvasViewControls } from './CanvasViewControls';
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
  } = m;

  const isPagesView = viewMode === 'pages';
  const showPrd = !isPagesView && !readOnly && Boolean(requirement) && (showPrdToolbarBtn || showPrdDownloadBtn);
  const showSubViews = navItems.length > 1;

  return (
    <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 px-3.5 py-1.5">
      {/* Left Group: 编号 ｜ 状态 ｜ PRD ｜ 子视图 */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {/* 1. 编号 */}
        <button
          type="button"
          onClick={() => void handleCopyCode()}
          title="点击复制当前页面编号"
          className="inline-flex h-[28px] shrink-0 cursor-copy items-center gap-1.5 rounded-[4px] border border-[#d5dde3] bg-[#f3f6f8] px-2.5 font-mono text-xs font-bold text-[#34444e] transition hover:border-[#95a8b6] hover:bg-[#eaf0f4]"
        >
          {copied ? (
            <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
          ) : (
            <Copy className="h-3 w-3 text-[#67757e]" />
          )}
          <span>{displayCode}</span>
        </button>

        {/* 2. 状态 */}
        {!hideStatus && (
          <>
            <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
            <div className="flex shrink-0 items-center gap-1.5">
              <ReviewStatusBadge
                status={page.status}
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

        {/* 4. 子视图 */}
        {showSubViews && (
          <>
            <div className="h-3.5 w-[1px] shrink-0 bg-[#dfe5e9]" />
            <ScreenNavStrip m={m} />
          </>
        )}
      </div>

      {/* Right Group: 目录 ｜ 标点 ｜ 交互说明 */}
      <div className="ml-auto flex min-w-0 items-center gap-2">
        {/* 目录 */}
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
  );
}
