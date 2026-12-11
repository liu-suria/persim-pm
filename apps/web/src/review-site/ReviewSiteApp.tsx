import { PROJECT_ROUTE_LABELS } from '../types/nav';
import { copyText } from '../lib/clipboard';
import { reviewLoginPalette } from '../lib/brand';
import { PageErrorBoundary, ReadError } from '../components/ui/ReadError';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { reviewScrollbarCss } from '@persim/shared';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Lock, LogIn, MessageSquareText, RefreshCw } from 'lucide-react';
import { QuickJumpActionsProvider, type QuickJumpAction } from './QuickJumpActionsContext';
import type { ViewMode } from './types';
import { WatermarkOverlay } from './WatermarkOverlay';
import { ReviewStatusConfigProvider } from './statusConfig';
import { ReviewMemberOverlays } from './app/ReviewMemberOverlays';
import { ReviewNavPanels } from './app/ReviewNavPanels';
import { ReviewStageContent } from './app/ReviewStageContent';
import { ReviewTopbar } from './app/ReviewTopbar';
import { useReviewSiteModel, type ReviewSiteAppProps } from './app/useReviewSiteModel';

// The standalone PRD reader tab (?prd=<id>) and login screen load in their own chunks.
const PrdReader = lazy(() => import('./PrdReader').then(m => ({ default: m.PrdReader })));
const ReviewLoginView = lazy(() => import('./ReviewLoginView').then(m => ({ default: m.ReviewLoginView })));


// v2.7.13: state, data loading, URL sync, permissions and status changes live in
// useReviewSiteModel and its hooks; this file only lays out the topbar, navigation, stage
// and member overlays.
export function ReviewSiteApp(props: ReviewSiteAppProps) {
  const m = useReviewSiteModel(props);
  const { onRefreshContext } = props;
  const {
    project,
    authenticated,
    brandColor,
    reviewData,
    error,
    isGuest,
    isInternalPreview,
    activeSnapshot,
    reloadReviewData,
    handleLogout,
    scopedRequirements,
    canViewPrd,
    canDownloadPrd,
    watermarkText,
    authorName,
    authorRole,
    handleDownloadPrd,
  } = m;

  const solid = reviewLoginPalette(brandColor).ink;
  const [guestMemberLoginOpen, setGuestMemberLoginOpen] = useState(false);
  const [immersiveActive, setImmersiveActive] = useState(false);
  const [immersiveDrawerOpen, setImmersiveDrawerOpen] = useState(false);
  const [escConfirmVisible, setEscConfirmVisible] = useState(false);
  const escTimerRef = useRef<number | null>(null);

  const clearEscConfirm = useCallback(() => {
    setEscConfirmVisible(false);
    if (escTimerRef.current) {
      window.clearTimeout(escTimerRef.current);
      escTimerRef.current = null;
    }
  }, []);

  // Listen for board-level immersion events (交互演示 / 产品全景) to auto-collapse topbar & sidebar
  useEffect(() => {
    const onImmersion = (ev: Event) => {
      const detail = (ev as CustomEvent<{ active?: boolean; toggleDrawer?: boolean }>).detail;
      if (!detail) return;
      if (typeof detail.active === 'boolean') {
        setImmersiveActive(detail.active);
        if (!detail.active) {
          setImmersiveDrawerOpen(false);
          clearEscConfirm();
        }
      }
      if (detail.toggleDrawer) {
        setImmersiveDrawerOpen((prev) => !prev);
      }
    };
    window.addEventListener('persim:review-immersion', onImmersion);
    return () => window.removeEventListener('persim:review-immersion', onImmersion);
  }, [clearEscConfirm]);

  useEffect(() => {
    if (m.effectiveViewMode === 'home') {
      setImmersiveActive(false);
      setImmersiveDrawerOpen(false);
      clearEscConfirm();
    }
  }, [m.effectiveViewMode, clearEscConfirm]);

  useEffect(() => {
    return () => {
      if (escTimerRef.current) window.clearTimeout(escTimerRef.current);
    };
  }, []);

  // Immersive review: Esc first closes the drawer, then asks once, then exits. Typing keeps Esc.
  useEscapeKey(() => {
    const target = document.activeElement as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
      return false;
    }
    if (immersiveDrawerOpen) {
      setImmersiveDrawerOpen(false);
      return;
    }
    if (!escConfirmVisible) {
      setEscConfirmVisible(true);
      if (escTimerRef.current) window.clearTimeout(escTimerRef.current);
      escTimerRef.current = window.setTimeout(() => {
        setEscConfirmVisible(false);
        escTimerRef.current = null;
      }, 2800);
      return;
    }
    clearEscConfirm();
    window.dispatchEvent(new CustomEvent('persim:review-exit-immersion'));
  }, immersiveActive);

  // A legacy ?guest=1 address opened with a workbench or member session is the normal preview: drop the
  // parameter so reloads and shared copies of this URL never carry a second identity rule.
  useEffect(() => {
    if (!authenticated || isGuest || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('guest')) return;
    url.searchParams.delete('guest');
    const nextSearch = url.searchParams.toString();
    window.history.replaceState(window.history.state, '', `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`);
  }, [authenticated, isGuest]);

  const handleMemberLoginFromGuest = useCallback(async () => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('guest')) {
        url.searchParams.delete('guest');
        const nextSearch = url.searchParams.toString();
        window.history.replaceState(null, '', `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`);
      }
    }
    setGuestMemberLoginOpen(false);
    await onRefreshContext();
  }, [onRefreshContext]);

  const quickJumpActions = useMemo<QuickJumpAction[]>(() => {
    const viewTabs: Array<{ mode: ViewMode; label: string; hint: string; keywords: string }> = [
      { mode: 'home', label: '切换到「首页」', hint: '项目总览与核心主流程', keywords: 'home overview 首页 总览' },
      { mode: 'version', label: '切换到「按版本」', hint: '按上线版本查看关联需求与页面', keywords: 'version release 版本 上线' },
      { mode: 'requirements', label: '切换到「按需求」', hint: '按需求模块浏览 PRD 与原型', keywords: 'requirements prd 需求 文档' },
      { mode: 'pages', label: '切换到「按页面」', hint: '按端与目录树浏览全部页面', keywords: 'pages screens prototype 页面 原型' },
    ];

    const actions: QuickJumpAction[] = [
      {
        id: 'copy-share-link',
        label: '复制当前页分享链接',
        hint: '复制当前地址到剪贴板',
        keywords: 'copy link share url 分享 链接 复制',
        onRun: () => {
          const href = window.location.href;
          void copyText(href).then((ok) => {
            m.showToast(ok ? '已复制当前页分享链接' : '复制失败，请手动复制地址栏链接');
          });
        },
      },
      ...viewTabs
        .filter((tab) => tab.mode !== m.effectiveViewMode)
        .map((tab) => ({
          id: `switch-view-${tab.mode}`,
          label: tab.label,
          hint: tab.hint,
          keywords: tab.keywords,
          onRun: () => m.handleSwitchMode(tab.mode),
        })),
      {
        id: 'toggle-comments-drawer',
        label: m.annotationsOpen ? '关闭右侧评论抽屉' : '打开右侧评论抽屉',
        hint: m.annotationCount > 0 ? `当前有 ${m.annotationCount} 条未解决评论` : '查看或发起页面与需求评论',
        keywords: 'comments annotations drawer 评论 批注 抽屉',
        onRun: () => m.setAnnotationsOpen(!m.annotationsOpen),
      },
    ];

    return actions;
  }, [m.annotationsOpen, m.annotationCount, m.effectiveViewMode, m.handleSwitchMode, m.setAnnotationsOpen, m.showToast]);

  // Unauthenticated -> Member Login View; or Guest explicitly clicked "成员登录"
  if (!authenticated || (isGuest && guestMemberLoginOpen)) {
    return (
      <PageErrorBoundary>
        <Suspense fallback={<div className="min-h-screen bg-canvas flex items-center justify-center text-xs text-stone-500">正在加载登录页...</div>}>
          <ReviewLoginView
            project={project}
            onRefreshContext={isGuest ? handleMemberLoginFromGuest : onRefreshContext}
            onContinuePreview={isGuest ? () => setGuestMemberLoginOpen(false) : undefined}
          />
        </Suspense>
      </PageErrorBoundary>
    );
  }

  if (error && !reviewData) return <ReadError message={error} retry={reloadReviewData} />;

  const readerId = new URLSearchParams(window.location.search).get('prd');
  if (readerId) {
    if (!reviewData) return <main role="status" className="p-8">正在打开需求文档…</main>;
    const requirement = scopedRequirements.find((r) => r.id === readerId);
    if (!canViewPrd || !requirement) {
      const home = new URL(window.location.href);
      for (const key of ['prd', 'req', 'requirement', 'page', 'version', 'ver', 'tab', 'entry']) home.searchParams.delete(key);
      home.searchParams.set('view', 'home');
      return (
        <main className="min-h-dvh grid place-items-center bg-canvas p-5">
          <section className="max-w-md space-y-4 rounded-xl border border-line bg-white p-6 text-center">
            <h1 className="font-semibold">无法打开需求文档</h1>
            <p className="text-sm text-stone-600">此需求不存在，或当前账号没有查看权限。</p>
            <div className="flex justify-center gap-4 text-sm">
              <a className="font-semibold text-brand-ink" href={home.href}>返回评审站首页</a>
              {!isInternalPreview && <button onClick={() => isGuest ? setGuestMemberLoginOpen(true) : void handleLogout()}>切换账号</button>}
            </div>
          </section>
        </main>
      );
    }
    return (
      <ReviewStatusConfigProvider
        value={reviewData?.statusConfigs}
        dictionaries={reviewData?.dictionaries}
      >
        <PageErrorBoundary key={requirement.id}>
          <Suspense fallback={<main role="status" className="p-8">正在打开需求文档…</main>}>
            <div style={{ '--review-solid': solid, '--review-brand': brandColor } as CSSProperties}>
              <PrdReader
                key={requirement.id}
                annotations={m.annotations}
                setAnnotations={m.setAnnotations}
                annotationsLoading={m.annotationsLoading}
                annotationsError={m.annotationsError}
                fetchAnnotations={m.fetchAnnotations}
                linkedAnnotationId={m.linkedAnnotation}
                projectId={project.id}
                projectName={project.name}
                requirement={requirement}
                brandColor={brandColor}
                canDownloadPrd={canDownloadPrd}
                hideStatus={m.hideStatus}
                onDownloadPrd={handleDownloadPrd}
                readOnly={isGuest}
                defaultAuthorName={authorName}
                authorRole={authorRole}
                reviewSource={m.isInternalPreview ? 'live' : 'snapshot'}
                snapshotId={m.isInternalPreview ? null : (activeSnapshot?.id ?? null)}
                watermarkText={watermarkText}
              />
            </div>
          </Suspense>
        </PageErrorBoundary>
      </ReviewStatusConfigProvider>
    );
  }

  // Formal Review Site (custom domain or guest share link) strictly serves only published frozen snapshots.
  if (!isInternalPreview && reviewData && !activeSnapshot) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#f3f5f7] px-6 text-center text-[#202d3d]">
        <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 shadow-sm space-y-4">
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-xs"
            style={{ backgroundColor: solid }}
          >
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-800">尚未发布正式版本</h1>
            <p className="text-xs leading-relaxed text-slate-500">
              「{project.name}」尚未冻结并激活正式发布版本。请联系项目负责人前往工作台「{PROJECT_ROUTE_LABELS['delivery']} → 正式发布记录」发布首个正式版本后再访问。
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => void reloadReviewData()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#202d3d] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>刷新检查</span>
            </button>
            {!isGuest && (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
              >
                <span>切换账号</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <ReviewStatusConfigProvider
      value={reviewData?.statusConfigs}
      dictionaries={reviewData?.dictionaries}
    >
    <div
      data-review-scrollbars="light"
      className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#f3f5f7] text-[#202d3d]"
      style={
        {
          '--review-brand': brandColor,
          '--review-solid': solid,
          '--review-brand-soft': `${brandColor}18`
        } as CSSProperties
      }
    >
      <style>{reviewScrollbarCss}</style>
      {/* Watermark overlay for guests */}
      {watermarkText && <WatermarkOverlay text={watermarkText} />}

      {/* Crisp 56px Minimalist White Topbar (omitted in Guest Mode and Immersive Board Mode) */}
      {!immersiveActive && <ReviewTopbar m={m} />}

      {/* Guest-link floating Comments + Member Login bar at top-right */}
      {isGuest && (
        <div className="self-end shrink-0 mr-3.5 my-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => m.setAnnotationsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-[0_4px_14px_rgba(28,25,23,0.08)] backdrop-blur-sm transition hover:border-[var(--review-brand)] hover:text-review-700"
          >
            <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
            <span>评论</span>
            {m.annotationCount > 0 && (
              <span
                className="inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                style={{ backgroundColor: solid }}
              >
                {m.annotationCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setGuestMemberLoginOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-[0_4px_14px_rgba(28,25,23,0.08)] backdrop-blur-sm transition hover:border-[var(--review-brand)] hover:text-review-700"
          >
            <LogIn className="h-3.5 w-3.5 shrink-0" />
            <span>成员登录</span>
          </button>
        </div>
      )}

      {/* Main Body: 250px Dark Sidebar (except Home / Immersive) + Flexible Stage */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        <ReviewNavPanels
          m={m}
          onMemberLogin={() => setGuestMemberLoginOpen(true)}
          immersiveHidden={immersiveActive}
          immersiveDrawerOpen={immersiveDrawerOpen}
          onCloseImmersiveDrawer={() => setImmersiveDrawerOpen(false)}
        />

        {/* Right Stage */}
        <ReviewStageContent m={m} />
      </main>

      {/* Esc 2-step exit confirmation pill in immersive mode */}
      {immersiveActive && escConfirmVisible && (
        <div
          role="status"
          className="fixed left-1/2 top-14 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-slate-700/80 bg-slate-900/95 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur-sm"
        >
          <span>再按一次 <kbd className="mx-0.5 rounded bg-slate-700 px-1.5 py-0.5 font-mono text-[11px] font-bold">Esc</kbd> 退出沉浸模式</span>
          <button
            type="button"
            onClick={() => {
              clearEscConfirm();
              window.dispatchEvent(new CustomEvent('persim:review-exit-immersion'));
            }}
            className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-white/25"
          >
            立即退出
          </button>
        </div>
      )}

      {/* Right-click Floating Status Context Menu & Overlays (Member-only) */}
      <QuickJumpActionsProvider actions={quickJumpActions}>
        <ReviewMemberOverlays m={m} />
      </QuickJumpActionsProvider>

    </div>
    </ReviewStatusConfigProvider>
  );
}
