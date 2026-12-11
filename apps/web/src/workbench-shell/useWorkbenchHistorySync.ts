import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ProjectSummary, SiteMode } from '@persim/shared';
import type { SystemSettings } from '../lib/api';
import { applySiteBrowserChrome } from '../lib/favicon';
import { browserSiteSettings } from '../lib/review-links';
import {
  buildWorkbenchUrl,
  parseWorkbenchLocationFromUrl,
} from '../lib/workbench-router';
import type { AppLocation } from '../types/nav';

const DEFAULT_SYSTEM_SETTINGS: SystemSettings = browserSiteSettings();

export function editorIdentityKey(loc: AppLocation): string {
  if (loc.scope === 'central') return `central:${loc.route}`;
  return JSON.stringify([
    loc.projectId,
    loc.route,
    loc.subTab,
    loc.flowId,
    loc.requirementId,
    loc.pageId,
    loc.devIssueId,
    loc.materialId,
    loc.materialVersion,
    loc.findingId,
    loc.workOrderId,
    loc.annotationId,
  ]);
}

interface UseWorkbenchHistorySyncParams {
  location: AppLocation;
  setLocation: Dispatch<SetStateAction<AppLocation>>;
  locationRef: MutableRefObject<AppLocation>;
  navSeqRef: MutableRefObject<number>;
  projects: ProjectSummary[];
  loadingProjects: boolean;
  activeProject: ProjectSummary | null;
  siteMode: SiteMode;
  systemSettings: SystemSettings;
  confirmLeaveIfDirty: (actionLabel: string) => Promise<boolean>;
}

export function useWorkbenchHistorySync({
  location,
  setLocation,
  locationRef,
  navSeqRef,
  projects,
  loadingProjects,
  activeProject,
  siteMode,
  systemSettings,
  confirmLeaveIfDirty,
}: UseWorkbenchHistorySyncParams) {
  const skipNextHistoryPushRef = useRef(true);
  const historyIdxRef = useRef<number>(
    typeof window !== 'undefined' && typeof window.history.state?.persimIdx === 'number'
      ? window.history.state.persimIdx
      : 0
  );
  const suppressNextPopStateRef = useRef(false);

  // Resolve ?project=<slug> to project.id once projects list loads
  useEffect(() => {
    if (location.scope === 'project' && activeProject && location.projectId !== activeProject.id) {
      skipNextHistoryPushRef.current = true;
      setLocation((prev) =>
        prev.scope === 'project' ? { ...prev, projectId: activeProject.id } : prev
      );
    }
  }, [activeProject, location, setLocation]);

  // Sync location state -> browser URL (F5 refresh & shareable deep links)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (loadingProjects && location.scope === 'project' && !activeProject) return;
    const nextUrl = buildWorkbenchUrl(location, projects);
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      if (skipNextHistoryPushRef.current) {
        window.history.replaceState({ persimIdx: historyIdxRef.current }, '', nextUrl);
      } else {
        historyIdxRef.current += 1;
        window.history.pushState({ persimIdx: historyIdxRef.current }, '', nextUrl);
      }
    } else if (typeof window.history.state?.persimIdx !== 'number') {
      window.history.replaceState({ persimIdx: historyIdxRef.current }, '', nextUrl);
    }
    skipNextHistoryPushRef.current = false;
  }, [location, projects, loadingProjects, activeProject]);

  // Support browser Back / Forward buttons (preserving forward history on cancel via history.go)
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (suppressNextPopStateRef.current) {
        suppressNextPopStateRef.current = false;
        return;
      }
      const poppedIdx =
        typeof event.state?.persimIdx === 'number' ? event.state.persimIdx : historyIdxRef.current - 1;
      const next = parseWorkbenchLocationFromUrl(projects);
      const current = locationRef.current;
      if (editorIdentityKey(next) === editorIdentityKey(current)) {
        historyIdxRef.current = poppedIdx;
        skipNextHistoryPushRef.current = true;
        setLocation(next);
        return;
      }
      const seq = ++navSeqRef.current;
      void confirmLeaveIfDirty('切换页面').then((ok) => {
        if (seq !== navSeqRef.current) return;
        if (ok) {
          historyIdxRef.current = poppedIdx;
          skipNextHistoryPushRef.current = true;
          setLocation(next);
        } else {
          const delta = historyIdxRef.current - poppedIdx;
          if (delta !== 0) {
            suppressNextPopStateRef.current = true;
            window.history.go(delta);
          }
        }
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [projects, confirmLeaveIfDirty, locationRef, navSeqRef, setLocation]);

  // Sync browser tab favicon & title with tri-site mode
  useEffect(() => {
    const targetProject = activeProject ?? projects[0] ?? null;
    const baseSiteName = systemSettings.siteName || DEFAULT_SYSTEM_SETTINGS.siteName;
    applySiteBrowserChrome(siteMode, {
      brandColor: targetProject?.brandColor,
      monogram: targetProject ? [...targetProject.name][0] : '柿',
      logoUrl: targetProject?.logoUrl,
      pageTitle: activeProject ? `${activeProject.name} · 柿柿 AI` : baseSiteName,
    });
  }, [siteMode, activeProject, projects, systemSettings.siteName]);
}
