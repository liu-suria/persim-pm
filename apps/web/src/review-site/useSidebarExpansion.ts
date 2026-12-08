import type { RequirementFlowView } from '@persim/shared';
import { useEffect, useRef, useState } from 'react';
import { smoothScroll } from '../motion';
import type { MainSelection, ReviewPage, ReviewRequirement, ReviewRequirementPageRef, ReviewVersion, ViewMode } from './types';

interface SidebarExpansionInput {
  projectId?: string;
  snapshotId?: string | null;
  viewMode: Exclude<ViewMode, 'home'>;
  versions: ReviewVersion[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementPageRefs: ReviewRequirementPageRef[];
  requirementFlows: RequirementFlowView[];
  selection: MainSelection;
  deepLinkNonce: number;
}

/** Which folders, versions and requirements the review sidebar shows open, including deep-link expansion. */
export function useSidebarExpansion({
  projectId, snapshotId, viewMode, versions, requirements, pages,
  requirementPageRefs, requirementFlows, selection, deepLinkNonce,
}: SidebarExpansionInput) {
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  // Versions and requirements both default to collapsed; expanding a new one collapses the previous one (accordion).
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [expandedReqId, setExpandedReqId] = useState<string | null>(null);
  // Inside an opened version every requirement starts expanded; these are the ones the reader folded.
  const [foldedReqIds, setFoldedReqIds] = useState<Set<string>>(() => new Set());
  const toggleFolded = (id: string) =>
    setFoldedReqIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const lastAppliedDeepLinkRef = useRef(0);
  const autoExpandedInitialReqRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setExpandedVersionId(null);
    setExpandedReqId(null);
    setFoldedReqIds(new Set());
    // v2.13: the URL restore can switch the view mode right after a deep link was applied; let the
    // deep-link effect below re-open the selected item instead of leaving everything collapsed.
    lastAppliedDeepLinkRef.current = 0;
    autoExpandedInitialReqRef.current = false;
  }, [projectId, snapshotId, viewMode]);

  // Auto-expand the first requirement once when entering requirements mode with <= 3 items,
  // without resetting user-expanded versions/requirements when requirement data updates (e.g. lazy PRD fetch).
  useEffect(() => {
    if (viewMode !== 'requirements' || autoExpandedInitialReqRef.current || requirements.length === 0) return;
    autoExpandedInitialReqRef.current = true;
    if (requirements.length <= 3) {
      setExpandedReqId(prev => prev ?? requirements[0].id);
    }
  }, [viewMode, requirements]);

  // Explicit deep links (?ver= / ?req= / ?page=) and QuickJump (Cmd+K) auto-expand only the
  // matching version & requirement and smoothly scroll the active row into view.
  useEffect(() => {
    if (!deepLinkNonce || deepLinkNonce === lastAppliedDeepLinkRef.current) return;
    if (selection.type === 'home') return;

    if (selection.type === 'version') {
      lastAppliedDeepLinkRef.current = deepLinkNonce;
      setExpandedVersionId(selection.versionId);
      setExpandedReqId(null);
    } else {
      const targetReqId =
        selection.type === 'requirement'
          ? selection.id
          : ((selection.flowId
              ? requirementFlows.find(f => f.id === selection.flowId)?.requirementId
              : undefined) ??
            pages.find(pg => pg.id === selection.id)?.requirementId ??
            requirementPageRefs.find(ref => ref.pageId === selection.id)?.requirementId ??
            null);

      // v2.13: a deep link can arrive before the page list loads; only consume it once the
      // owning requirement is known, so the link still opens its group after data arrives.
      if (!targetReqId) return;
      lastAppliedDeepLinkRef.current = deepLinkNonce;
      {
        setExpandedReqId(targetReqId);
        const ownerVer = versions.find(v => v.requirementIds.includes(targetReqId));
        setExpandedVersionId(ownerVer ? ownerVer.id : '__unassigned__');
      }
    }

    const rafId = window.requestAnimationFrame(() => {
      const activeEl = scrollContainerRef.current?.querySelector<HTMLElement>(
        '[data-review-active="true"]'
      );
      activeEl?.scrollIntoView({ block: 'nearest', behavior: smoothScroll() });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [deepLinkNonce, pages, requirementFlows, requirementPageRefs, selection, versions, viewMode]);

  const toggleFolder = (folderKey: string) => {
    setCollapsedFolders(prev => ({ ...prev, [folderKey]: !prev[folderKey] }));
  };

  const toggleVersion = (versionId: string) => {
    setExpandedVersionId(prev => (prev === versionId ? null : versionId));
    setExpandedReqId(null);
  };
  return {
    collapsedFolders, setCollapsedFolders, toggleFolder,
    expandedVersionId, toggleVersion, expandedReqId, setExpandedReqId,
    foldedReqIds, toggleFolded, scrollContainerRef,
  };
}
