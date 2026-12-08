import { Menu, X } from 'lucide-react';
import { ReviewSidebar } from '../ReviewSidebar';
import type { ReviewSiteModel } from './useReviewSiteModel';

/**
 * v2.13: `onMemberLogin` opens the same keep-the-guest-link login as the top-right button, so a
 * guest can always come back to the preview (it used to log out and drop ?guest=).
 */
export function ReviewNavPanels({
  m,
  onMemberLogin,
  immersiveHidden = false,
  immersiveDrawerOpen = false,
  onCloseImmersiveDrawer,
}: {
  m: ReviewSiteModel;
  onMemberLogin?: () => void;
  immersiveHidden?: boolean;
  immersiveDrawerOpen?: boolean;
  onCloseImmersiveDrawer?: () => void;
}) {
  const {
    project,
    reviewData,
    isGuest,
    selection,
    deepLinkNonce,
    filters,
    setFilters,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    setStatusMenu,
    versions,
    scopedRequirements,
    scopedPages,
    endpoints,
    pageDirectory,
    effectiveViewMode,
    hideStatus,
    canChangeStatus,
    handleSelectTarget,
    handleLogout,
  } = m;
  return (
    <>
      {isGuest && (
        <button
          type="button"
          onClick={() => setMobileSidebarOpen((v) => !v)}
          className="fixed bottom-4 left-4 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-[#26313b] text-white shadow-lg md:hidden"
          aria-label="打开导航目录"
        >
          {mobileSidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      )}

      {effectiveViewMode !== 'home' && (
        <>
          {/* Desktop fixed 276px light warm-editorial sidebar (auto-hidden in immersive mode) */}
          {!immersiveHidden && (
            <aside className="hidden w-[276px] shrink-0 border-r border-[#e4e2dc] bg-[#f5f4f0] md:flex md:flex-col">
              <ReviewSidebar
                projectId={project.id}
                isInternalPreview={m.isInternalPreview}
                snapshotId={m.isInternalPreview ? null : m.activeSnapshot?.id}
                pageDirectory={pageDirectory}
                viewMode={effectiveViewMode}
                endpoints={endpoints}
                versions={versions}
                requirements={scopedRequirements}
                pages={scopedPages}
                requirementPageRefs={reviewData?.requirementPageRefs ?? []}
                requirementFlows={reviewData?.requirementFlows ?? []}
                selection={selection}
                deepLinkNonce={deepLinkNonce}
                filters={filters}
                canChangeStatus={canChangeStatus}
                isGuest={isGuest}
                hideStatus={hideStatus}
                onFiltersChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
                onSelect={handleSelectTarget}
                onOpenStatusMenu={setStatusMenu}
                onSwitchToMemberLogin={onMemberLogin ?? (() => void handleLogout())}
              />
            </aside>
          )}

          {/* Immersive overlay drawer sidebar (toggled via "☰ 目录" button) */}
          {immersiveHidden && immersiveDrawerOpen && (
            <div className="ui-overlay ui-overlay-left fixed inset-0 z-40 flex">
              <div
                className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
                onClick={() => onCloseImmersiveDrawer?.()}
              />
              <aside className="relative z-10 flex h-full w-[280px] max-w-[88vw] flex-col border-r border-[#e4e2dc] bg-[#f5f4f0] shadow-2xl">
                <ReviewSidebar
                  projectId={project.id}
                  isInternalPreview={m.isInternalPreview}
                  snapshotId={m.isInternalPreview ? null : m.activeSnapshot?.id}
                  pageDirectory={pageDirectory}
                  viewMode={effectiveViewMode}
                  endpoints={endpoints}
                  versions={versions}
                  requirements={scopedRequirements}
                  pages={scopedPages}
                  requirementPageRefs={reviewData?.requirementPageRefs ?? []}
                  requirementFlows={reviewData?.requirementFlows ?? []}
                  selection={selection}
                  deepLinkNonce={deepLinkNonce}
                  filters={filters}
                  canChangeStatus={canChangeStatus}
                  isGuest={isGuest}
                  hideStatus={hideStatus}
                  onFiltersChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
                  onSelect={(target) => {
                    handleSelectTarget(target);
                    onCloseImmersiveDrawer?.();
                  }}
                  onOpenStatusMenu={setStatusMenu}
                  onCloseMobile={() => onCloseImmersiveDrawer?.()}
                  onSwitchToMemberLogin={onMemberLogin ?? (() => void handleLogout())}
                />
              </aside>
            </div>
          )}

          {/* Mobile drawer sidebar */}
          {mobileSidebarOpen && (
            <div className="ui-overlay ui-overlay-left fixed inset-0 z-40 flex md:hidden">
              <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileSidebarOpen(false)} />
              <aside className="relative z-10 flex h-full w-[284px] max-w-[88vw] flex-col border-r border-[#e4e2dc] bg-[#f5f4f0] shadow-2xl">
                <ReviewSidebar
                  projectId={project.id}
                  isInternalPreview={m.isInternalPreview}
                  snapshotId={m.isInternalPreview ? null : m.activeSnapshot?.id}
                  pageDirectory={pageDirectory}
                  viewMode={effectiveViewMode}
                  endpoints={endpoints}
                  versions={versions}
                  requirements={scopedRequirements}
                  pages={scopedPages}
                  requirementPageRefs={reviewData?.requirementPageRefs ?? []}
                  requirementFlows={reviewData?.requirementFlows ?? []}
                  selection={selection}
                  deepLinkNonce={deepLinkNonce}
                  filters={filters}
                  canChangeStatus={canChangeStatus}
                  isGuest={isGuest}
                  hideStatus={hideStatus}
                  onFiltersChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
                  onSelect={handleSelectTarget}
                  onOpenStatusMenu={setStatusMenu}
                  onCloseMobile={() => setMobileSidebarOpen(false)}
                  onSwitchToMemberLogin={onMemberLogin ?? (() => void handleLogout())}
                />
              </aside>
            </div>
          )}
        </>
      )}
    </>
  );
}
