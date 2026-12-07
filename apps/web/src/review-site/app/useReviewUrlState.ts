import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { MainSelection, RequirementTab, ReviewDataResponse, ReviewPage, ReviewRequirement, ReviewVersion, ViewMode } from '../types';

/**
 * Keeps the view mode + selection and the address bar in step: restores deep links
 * (?view= / ?ver= / ?req= / ?page= / ?tab=) on first load and on Back/Forward, picks a default
 * selection per mode, and writes the current selection back with replaceState.
 */
export function useReviewUrlState({
  authenticated,
  reviewData,
  isGuest,
  viewMode,
  setViewMode,
  selection,
  setSelection,
  versions,
  scopedRequirements,
  scopedPages,
  firstDirectoryPage,
  guestViewMode,
  effectiveViewMode,
}: {
  authenticated: boolean;
  reviewData: ReviewDataResponse | null;
  isGuest: boolean;
  viewMode: ViewMode;
  setViewMode: Dispatch<SetStateAction<ViewMode>>;
  selection: MainSelection;
  setSelection: Dispatch<SetStateAction<MainSelection>>;
  versions: ReviewVersion[];
  scopedRequirements: ReviewRequirement[];
  scopedPages: ReviewPage[];
  firstDirectoryPage: ReviewPage | undefined;
  guestViewMode: Exclude<ViewMode, 'home'>;
  effectiveViewMode: ViewMode;
}) {
  const [urlRestored, setUrlRestored] = useState(false);
  const [deepLinkNonce, setDeepLinkNonce] = useState(0);

  const resolveStateFromUrl = useCallback((): {
    mode: ViewMode;
    target: MainSelection;
    matched: boolean;
    isDeepLink: boolean;
  } => {
    const params = new URLSearchParams(window.location.search);
    const rawView = (params.get('view') ?? '').trim().toLowerCase();
    const rawVer = (params.get('ver') ?? params.get('version') ?? '').trim();
    const rawReq = (params.get('req') ?? params.get('requirement') ?? '').trim();
    const rawPage = (params.get('page') ?? '').trim();
    const rawFlow = (params.get('flow') ?? '').trim();
    const rawTab = (params.get('tab') ?? '').trim().toLowerCase();
    const validTab: RequirementTab =
      rawTab === 'prd' || rawTab === 'pages' ? (rawTab as RequirementTab) : 'overview';

    const findVer = (q: string) =>
      versions.find(
        (v) => v.id.toLowerCase() === q.toLowerCase() || v.code.toLowerCase() === q.toLowerCase()
      );
    const findReq = (q: string) =>
      scopedRequirements.find(
        (r) => r.id.toLowerCase() === q.toLowerCase() || r.code.toLowerCase() === q.toLowerCase()
      );

    // 1. Explicit page param (match by id first, or by code scoped to req/version if provided)
    if (rawPage) {
      const matchedReq = rawReq ? findReq(rawReq) : undefined;
      const matchedVer = rawVer ? findVer(rawVer) : undefined;
      const candidates = scopedPages.filter(
        (p) =>
          (!rawReq || p.requirementId === matchedReq?.id) &&
          (!rawVer || matchedVer?.requirementIds.includes(p.requirementId))
      );
      const pg =
        candidates.find((p) => p.id.toLowerCase() === rawPage.toLowerCase()) ??
        candidates.find((p) => p.code.toLowerCase() === rawPage.toLowerCase()) ??
        scopedPages.find((p) => p.id.toLowerCase() === rawPage.toLowerCase()) ??
        scopedPages.find((p) => p.code.toLowerCase() === rawPage.toLowerCase());

      if (pg) {
        const nextMode: ViewMode =
          rawView === 'version' || rawView === 'requirements' || rawView === 'pages'
            ? rawView
            : matchedVer
              ? 'version'
              : matchedReq
                ? 'requirements'
                : 'pages';
        return {
          mode: nextMode,
          target: { type: 'page', id: pg.id, ...(rawFlow ? { flowId: rawFlow } : {}) },
          matched: true,
          isDeepLink: true,
        };
      }
    }

    // 2. Explicit requirement param
    if (rawReq) {
      const req = findReq(rawReq);
      if (req) {
        const wantsVersion = rawView === 'version' || (rawView !== 'requirements' && Boolean(rawVer));
        // Without any release version the version tree is empty; show the requirement tree instead.
        const nextMode: ViewMode = wantsVersion && versions.length > 0 ? 'version' : 'requirements';
        return {
          mode: nextMode,
          target: { type: 'requirement', id: req.id, tab: validTab },
          matched: true,
          isDeepLink: true,
        };
      }
    }

    // 3. Explicit version param
    if (rawVer) {
      const ver = findVer(rawVer);
      if (ver) {
        return {
          mode: 'version',
          target: { type: 'version', versionId: ver.id },
          matched: true,
          isDeepLink: true,
        };
      }
    }

    // 4. Explicit view mode param
    if (rawView === 'home' || rawView === 'version' || rawView === 'requirements' || rawView === 'pages') {
      if (rawView === 'home') {
        return { mode: 'home', target: { type: 'home' }, matched: true, isDeepLink: false };
      }
      if (rawView === 'version' && versions[0]) {
        return {
          mode: 'version',
          target: { type: 'version', versionId: versions[0].id },
          matched: true,
          isDeepLink: false,
        };
      }
      if (rawView === 'requirements' && scopedRequirements[0]) {
        return {
          mode: 'requirements',
          target: { type: 'requirement', id: scopedRequirements[0].id, tab: validTab },
          matched: true,
          isDeepLink: false,
        };
      }
      if (rawView === 'pages' && firstDirectoryPage) {
        return {
          mode: 'pages',
          target: { type: 'page', id: firstDirectoryPage.id },
          matched: true,
          isDeepLink: false,
        };
      }
    }

    return { mode: viewMode, target: selection, matched: false, isDeepLink: false };
  }, [firstDirectoryPage, scopedPages, scopedRequirements, selection, versions, viewMode]);

  // Restore deep-link state on first reviewData load + browser popstate
  useEffect(() => {
    if (!reviewData) return;

    if (!urlRestored) {
      setUrlRestored(true);
      const restored = resolveStateFromUrl();
      if (restored.matched) {
        if (!isGuest) {
          setViewMode(restored.mode);
        }
        skipNextPushRef.current = true;
        setSelection(restored.target);
        if (restored.isDeepLink) {
          setDeepLinkNonce(n => n + 1);
        }
        return;
      }
    }

    if (isGuest) {
      if (selection.type === 'home') {
        if (guestViewMode === 'version') {
          const firstVer = versions[0];
          const firstVerPage = firstVer
            ? (scopedPages.find((pg) => firstVer.requirementIds.includes(pg.requirementId)) ?? scopedPages[0])
            : scopedPages[0];
          if (firstVerPage) {
            setSelection({ type: 'page', id: firstVerPage.id });
          } else if (firstVer) {
            setSelection({ type: 'version', versionId: firstVer.id });
          } else if (scopedRequirements[0]) {
            setSelection({ type: 'requirement', id: scopedRequirements[0].id, tab: 'overview' });
          }
        } else {
          const firstReq = scopedRequirements[0];
          const firstReqPage = firstReq
            ? (scopedPages.find((pg) => pg.requirementId === firstReq.id) ?? scopedPages[0])
            : scopedPages[0];
          if (firstReqPage) {
            setSelection({ type: 'page', id: firstReqPage.id });
          } else if (firstReq) {
            setSelection({ type: 'requirement', id: firstReq.id, tab: 'overview' });
          }
        }
      }
      return;
    }
    if (viewMode === 'home') {
      if (selection.type !== 'home') setSelection({ type: 'home' });
      return;
    }
    if (selection.type === 'home') {
      if (viewMode === 'version') {
        if (versions[0]) {
          setSelection({ type: 'version', versionId: versions[0].id });
        } else if (scopedRequirements[0]) {
          // No release versions yet: switch the sidebar to the requirement tree as well,
          // otherwise it shows "暂无匹配的上线版本" next to a requirement detail.
          setViewMode('requirements');
          setSelection({ type: 'requirement', id: scopedRequirements[0].id, tab: 'overview' });
        }
      } else if (viewMode === 'requirements') {
        if (scopedRequirements[0]) {
          setSelection({ type: 'requirement', id: scopedRequirements[0].id, tab: 'overview' });
        }
      } else if (viewMode === 'pages') {
        if (firstDirectoryPage) {
          setSelection({ type: 'page', id: firstDirectoryPage.id });
        }
      }
    }
  }, [
    urlRestored,
    firstDirectoryPage,
    guestViewMode,
    isGuest,
    resolveStateFromUrl,
    reviewData,
    scopedPages,
    scopedRequirements,
    selection.type,
    versions,
    viewMode
  ]);

  // Listen to browser Back/Forward navigation
  useEffect(() => {
    if (!reviewData) return;
    const onPopState = () => {
      const restored = resolveStateFromUrl();
      if (restored.matched) {
        if (!isGuest) setViewMode(restored.mode);
        skipNextPushRef.current = true;
        setSelection(restored.target);
        if (restored.isDeepLink) {
          setDeepLinkNonce(n => n + 1);
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isGuest, resolveStateFromUrl, reviewData]);

  // Continuously sync current viewMode & selection into the browser URL query string
  const prevSyncedPageIdRef = useRef<string | null>(null);
  // v2.14.0: moving to another view / version / requirement / page is a history step (browser Back returns
  // to it); restores from the URL and minor tweaks (sub-screen, tab) only replace the current entry.
  const skipNextPushRef = useRef(true);
  const lastTargetKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authenticated || !reviewData || !urlRestored) return;
    try {
      const url = new URL(window.location.href);
      const sp = url.searchParams;

      // Clear previous navigation params while preserving auth/site params (mode, projectId, guest, entry)
      sp.delete('view');
      sp.delete('ver');
      sp.delete('version');
      sp.delete('req');
      sp.delete('requirement');
      sp.delete('page');
      sp.delete('flow');
      sp.delete('tab');

      if (!isGuest) {
        sp.set('view', effectiveViewMode);
      }

      if (selection.type === 'version') {
        prevSyncedPageIdRef.current = null;
        const ver = versions.find(v => v.id === selection.versionId);
        sp.set('ver', ver?.code || selection.versionId);
        sp.delete('entry');
      } else if (selection.type === 'requirement') {
        prevSyncedPageIdRef.current = null;
        const req = scopedRequirements.find(r => r.id === selection.id);
        sp.set('req', req?.code || selection.id);
        if (selection.tab && selection.tab !== 'overview') {
          sp.set('tab', selection.tab);
        }
        sp.delete('entry');
      } else if (selection.type === 'page') {
        if (prevSyncedPageIdRef.current && prevSyncedPageIdRef.current !== selection.id) {
          sp.delete('entry');
        }
        prevSyncedPageIdRef.current = selection.id;
        const pg = scopedPages.find(p => p.id === selection.id);
        const activeFlow = selection.flowId
          ? (reviewData.requirementFlows ?? []).find(f => f.id === selection.flowId)
          : undefined;
        const req =
          (activeFlow ? scopedRequirements.find(r => r.id === activeFlow.requirementId) : undefined) ??
          (pg ? scopedRequirements.find(r => r.id === pg.requirementId) : undefined);
        if (req) {
          sp.set('req', req.code || req.id);
        }
        // Use pg.id when multiple requirements share the same page code, or pg.code if unique
        const sameCodeCount = pg
          ? scopedPages.filter(p => (p.code ?? '').toLowerCase() === (pg.code ?? '').toLowerCase())
              .length
          : 0;
        sp.set('page', pg ? (sameCodeCount === 1 && pg.code ? pg.code : pg.id) : selection.id);
        if (selection.flowId) {
          sp.set('flow', selection.flowId);
        }
      } else {
        prevSyncedPageIdRef.current = null;
        sp.delete('entry');
      }

      const nextRelative = `${url.pathname}${sp.toString() ? `?${sp.toString()}` : ''}${url.hash}`;
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextRelative !== currentRelative) {
        const targetKey = ['view', 'ver', 'req', 'page', 'flow'].map(k => sp.get(k) ?? '').join('|');
        const isNavigation =
          !skipNextPushRef.current && lastTargetKeyRef.current !== null && lastTargetKeyRef.current !== targetKey;
        if (isNavigation) window.history.pushState(null, '', nextRelative);
        else window.history.replaceState(null, '', nextRelative);
        lastTargetKeyRef.current = targetKey;
      } else {
        lastTargetKeyRef.current = ['view', 'ver', 'req', 'page', 'flow'].map(k => sp.get(k) ?? '').join('|');
      }
      skipNextPushRef.current = false;
    } catch {
      // ignore URL update errors
    }
  }, [
    urlRestored,
    authenticated,
    effectiveViewMode,
    isGuest,
    reviewData,
    scopedPages,
    scopedRequirements,
    selection,
    versions,
  ]);

  return { deepLinkNonce, urlRestored };
}
