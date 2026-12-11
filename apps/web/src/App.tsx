import { browserSiteSettings } from './lib/review-links';
import { ReviewViewerBoundary } from './review-site/app/ReviewViewerBoundary';
import { PrototypePrincipal } from './components/prototype-principal';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { PageErrorBoundary, ReadError } from './components/ui/ReadError';
import { api, type SiteContext, type SystemSettings } from './lib/api';
import { isInternalPreviewPath, parseSiteContextParams } from './lib/router';
import { discardPrefetchedReviewData, prefetchReviewData } from './review-site/app/reviewDataPrefetch';
import { UnsavedChangesProvider } from './components/UnsavedChangesProvider';
import { errorText } from '@persim/shared';

const AuthGate = lazy(() =>
  import('./components/AuthGate').then((m) => ({ default: m.AuthGate }))
);
const WorkbenchApp = lazy(() =>
  import('./WorkbenchApp').then((m) => ({ default: m.WorkbenchApp }))
);
const ReviewSiteApp = lazy(() =>
  import('./review-site/ReviewSiteApp').then((m) => ({ default: m.ReviewSiteApp }))
);

function InternalPreviewAuthBridge({ onAuthenticated }: { onAuthenticated: () => Promise<void> }) {
  useEffect(() => {
    void onAuthenticated();
  }, [onAuthenticated]);
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center">
      <div className="text-xs text-stone-500">正在进入工作台实时预览...</div>
    </div>
  );
}

const DEFAULT_SYSTEM_SETTINGS: SystemSettings = browserSiteSettings();

export function App() {
  const [siteContext, setSiteContext] = useState<SiteContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [systemSettings, setSystemSettings] = useState<SystemSettings>(DEFAULT_SYSTEM_SETTINGS);

  const [contextError, setContextError] = useState('');
  const [needsWorkbenchLogin, setNeedsWorkbenchLogin] = useState(false);
  const contextGeneration = useRef(0);
  /** Re-reads the context; resolves to the review viewer it names (ADR-024), if any. */
  const refreshSiteContext = useCallback(async (): Promise<string | undefined> => {
    const request = ++contextGeneration.current;
    // A sign-in or sign-out refreshes the context; review data prefetched under the previous
    // identity must never reach the next one.
    discardPrefetchedReviewData();
    try {
      const { mode, projectId, guest } = parseSiteContextParams(window.location);
      const isInternalPreview = isInternalPreviewPath();
      if (mode === 'formal-review' || isInternalPreview) {
        // Warm ReviewSiteApp + review-data in parallel with site-context.
        // On deep links (?page=/flow=/guest), warm PrototypeStage right away; on Home landing,
        // warm ProjectHomeView first and defer PrototypeStage to idle time so Home paints sooner.
        void import('./review-site/ReviewSiteApp');
        const sp = new URLSearchParams(window.location.search);
        const wantsStageNow = Boolean(guest || sp.get('page') || sp.get('flow') || sp.get('view') === 'pages');
        if (wantsStageNow) {
          void import('./review-site/PrototypeStage');
        } else {
          void import('./review-site/ProjectHomeView');
          const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
          if (typeof ric === 'function') {
            ric(() => { void import('./review-site/PrototypeStage'); }, { timeout: 1500 });
          } else {
            window.setTimeout(() => { void import('./review-site/PrototypeStage'); }, 1200);
          }
        }
        if (projectId) prefetchReviewData(projectId, isInternalPreview);
      } else {
        void import('./components/AuthGate');
        void import('./WorkbenchApp');
      }
      const ctx = await api.getSiteContext({ mode, projectId, guest });
      if (request !== contextGeneration.current) return;
      if (ctx.mode !== 'workbench' && ctx.mode !== 'formal-review') throw new Error('无法确认站点类型');
      setContextError('');
      setNeedsWorkbenchLogin(false);
      setSiteContext(ctx);
      if (ctx.mode === 'formal-review') return ctx.viewer;
      if (ctx.mode === 'workbench') {
        setSystemSettings({
          workbenchUrl: ctx.workbenchUrl || DEFAULT_SYSTEM_SETTINGS.workbenchUrl,
          previewUrlTemplate: ctx.previewUrlTemplate || DEFAULT_SYSTEM_SETTINGS.previewUrlTemplate,
          siteName: ctx.siteName || DEFAULT_SYSTEM_SETTINGS.siteName,
        });
      }
    } catch (err) {
      if (request !== contextGeneration.current) return;
      const errStatus = err && typeof err === 'object' && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
      // The workbench host is for workbench accounts: when it asks for a sign-in, that is the workbench
      // login. A project's review host shows its own member sign-in, and a 401 from anywhere else (a
      // proxy, an expired guest link) is shown as an error.
      const errCode = err && typeof err === 'object' && 'data' in err ? (err as { data?: { code?: unknown } }).data?.code : undefined;
      if (errStatus === 401 && errCode === 'WORKBENCH_LOGIN_REQUIRED') {
        setNeedsWorkbenchLogin(true);
        setContextError('');
        setSiteContext(null);
        return;
      }
      setNeedsWorkbenchLogin(false);
      setContextError(errorText(err, '无法读取站点信息'));
      setSiteContext(null);
    } finally {
      if (request === contextGeneration.current) setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    void refreshSiteContext();
  }, [refreshSiteContext]);

  if (loadingContext) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-brand-ink text-white flex items-center justify-center font-bold text-base shadow-sm animate-pulse">
            柿
          </div>
          <div className="text-xs text-stone-500">正在加载站点上下文...</div>
        </div>
      </div>
    );
  }

  if (needsWorkbenchLogin) {
    return (
      <PageErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen bg-canvas flex items-center justify-center">
              <div className="text-xs text-stone-500">正在跳转登录...</div>
            </div>
          }
        >
          <AuthGate>
            {() => <InternalPreviewAuthBridge onAuthenticated={async () => { await refreshSiteContext(); }} />}
          </AuthGate>
        </Suspense>
      </PageErrorBoundary>
    );
  }

  if (!siteContext) return <ReadError message={contextError} retry={refreshSiteContext} />;

  // Host-pinned or ?mode=formal-review Formal Review Site:
  // On workbench internal preview (/preview/:slug), require workbench AuthGate when unauthenticated
  // (never show project-member login on pm.example.com/preview/:slug).
  if (siteContext?.mode === 'formal-review') {
    const renderReviewSite = (ctx: Extract<SiteContext, { mode: 'formal-review' }>) => (
      <PageErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen bg-canvas flex items-center justify-center">
              <div className="text-xs text-stone-500">正在加载评审站...</div>
            </div>
          }
        >
          <ReviewViewerBoundary context={ctx}>
            <ReviewSiteApp initialContext={ctx} onRefreshContext={refreshSiteContext} />
          </ReviewViewerBoundary>
        </Suspense>
      </PageErrorBoundary>
    );

    if (isInternalPreviewPath() && !siteContext.authenticated && !siteContext.hostPinned) {
      return (
        <PageErrorBoundary>
          <Suspense
            fallback={
              <div className="min-h-screen bg-canvas flex items-center justify-center">
                <div className="text-xs text-stone-500">正在加载评审站...</div>
              </div>
            }
          >
            <AuthGate>
              {({ user }) =>
                user ? (
                  <InternalPreviewAuthBridge onAuthenticated={async () => { await refreshSiteContext(); }} />
                ) : (
                  renderReviewSite({
                    ...siteContext,
                    authenticated: true,
                    authType: 'workbench',
                    member: {
                      id: 'local',
                      username: 'local',
                      displayName: '本地工作台',
                      role: 'admin',
                      canViewPrd: true,
                      canDownloadPrd: true,
                      canViewStatus: true,
                      canViewStatusLogs: true,
                      canChangeStatus: true,
                      canUseDevPrompt: true,
                      canViewContracts: true,
                      canViewDevIssues: true,
                      scopeType: 'project',
                      scopeIds: [],
                    },
                  })
                )
              }
            </AuthGate>
          </Suspense>
        </PageErrorBoundary>
      );
    }
    return renderReviewSite(siteContext);
  }

  return (
    <PageErrorBoundary>
      <Suspense
        fallback={
          <div className="min-h-screen bg-canvas flex items-center justify-center">
            <div className="text-xs text-stone-500">正在加载工作台...</div>
          </div>
        }
      >
        <AuthGate>
          {({ user, onLogout }) => (
            <PrototypePrincipal.Provider value={'workbench:' + (user?.id ?? 'local')}>
              <UnsavedChangesProvider>
                <WorkbenchApp
                  user={user}
                  onLogout={onLogout}
                  systemSettings={systemSettings}
                  onSystemSettingsUpdated={setSystemSettings}
                />
              </UnsavedChangesProvider>
            </PrototypePrincipal.Provider>
          )}
        </AuthGate>
      </Suspense>
    </PageErrorBoundary>
  );
}
