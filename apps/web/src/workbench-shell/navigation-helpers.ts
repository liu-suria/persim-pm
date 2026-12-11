import type { NotificationRecord, ProjectSummary, SearchMilestoneRow } from '@persim/shared';
import type { TodoInboxItem } from '../lib/api';
import { normalizeProjectRoute } from '../lib/workbench-router';
import type { AppLocation, ProjectRoute } from '../types/nav';

export function resolveNotificationLocation(
  item: NotificationRecord,
  projects: ProjectSummary[]
): { kind: 'navigate'; location: AppLocation } | { kind: 'unavailable' } | { kind: 'none' } {
  if (!item.projectId) return { kind: 'none' };
  const normalized = normalizeProjectRoute(item.targetTab);
  const route =
    item.type === 'release_published' && (!normalized.route || normalized.route === 'versions')
      ? 'delivery'
      : (normalized.route ?? 'overview');
  const subTab =
    item.type === 'release_published' && route === 'delivery'
      ? 'release-logs'
      : normalized.subTab;
  if (!projects.some(p => p.id === item.projectId || p.slug === item.projectId)) {
    return { kind: 'unavailable' };
  }
  return {
    kind: 'navigate',
    location: {
      scope: 'project',
      projectId: item.projectId,
      route,
      subTab,
      requirementId: route === 'requirements' ? (item.targetId ?? undefined) : undefined,
      workOrderId: route === 'work-orders' ? (item.targetId ?? undefined) : undefined,
      devIssueId: route === 'engineering' ? (item.targetId ?? undefined) : undefined,
    },
  };
}

export function resolveTodoNavigation(
  item: TodoInboxItem,
  projects: ProjectSummary[]
):
  | { kind: 'preview'; url: string }
  | { kind: 'navigate'; location: AppLocation }
  | { kind: 'unavailable' }
  | { kind: 'none' } {
  if (!item.projectId) return { kind: 'none' };
  const normalized = normalizeProjectRoute(item.targetTab);
  let route: ProjectRoute = normalized.route ?? 'overview';
  let subTab = normalized.subTab;
  const isAnnotation = item.kind === 'annotation' || item.type === 'open_annotation';
  if (isAnnotation) {
    // v2.14.1: a review comment is handled where it can be answered — its work order if it has one,
    // otherwise the live preview on that page with the comments drawer open.
    if (item.workOrderId) {
      route = 'work-orders';
      subTab = undefined;
    } else {
      const slug = projects.find((p) => p.id === item.projectId)?.slug;
      if (slug) {
        const params = new URLSearchParams();
        if (item.pageId) params.set('page', item.pageId);
        else if (item.requirementId) params.set('req', item.requirementId);
        params.set('comments', '1');
        params.set('annotation', item.targetId || item.id);
        return { kind: 'preview', url: `/preview/${encodeURIComponent(slug)}?${params.toString()}` };
      }
      return { kind: 'unavailable' };
    }
  }
  return {
    kind: 'navigate',
    location: {
      scope: 'project',
      projectId: item.projectId,
      route,
      subTab,
      requirementId:
        route === 'requirements'
          ? (item.requirementId ?? item.targetId ?? undefined)
          : (item.requirementId ?? undefined),
      annotationId: isAnnotation ? item.targetId || item.id : undefined,
      pageId: item.pageId ?? undefined,
      workOrderId:
        route === 'work-orders'
          ? (item.workOrderId ?? item.targetId ?? undefined)
          : (item.workOrderId ?? undefined),
      devIssueId:
        route === 'engineering'
          ? (item.targetId ?? item.id ?? undefined)
          : undefined,
    },
  };
}

export function resolveMilestoneRoute(
  milestone: SearchMilestoneRow
): { route: ProjectRoute; requirementId?: string; pageId?: string; subTab?: string } {
  if (milestone.entityType === 'requirement_prd') {
    return { route: 'requirements', requirementId: milestone.entityId };
  }
  if (milestone.entityType === 'page_html' && milestone.requirementId) {
    // v2.14.1: a page milestone opens that page, not the release list.
    return { route: 'requirements', requirementId: milestone.requirementId, pageId: milestone.entityId };
  }
  return { route: 'delivery', subTab: 'snapshots' };
}
