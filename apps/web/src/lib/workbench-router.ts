import type { ProjectSummary } from '@persim/shared';
import type { AppLocation, CentralRoute, ProjectRoute } from '../types/nav';

export const VALID_CENTRAL_ROUTES: CentralRoute[] = ['home', 'projects', 'standards', 'skills', 'system'];

export const VALID_PROJECT_ROUTES: ProjectRoute[] = [
  'overview',
  'materials',
  'versions',
  'endpoints',
  'requirements',
  'flows',
  'page-graph',
  'work-orders',
  'engineering',
  'delivery',
  'settings',
];

const ENDPOINT_SECTIONS = new Set(['endpoints', 'ui-library', 'style-kit']);

/**
 * Single source of truth for mapping legacy or notification tab names to v1.0.1 canonical ProjectRoute + subTab.
 */
export function normalizeProjectRoute(
  rawTab?: string | null,
  rawSection?: string | null
): { route: ProjectRoute | null; subTab?: string } {
  const tab = (rawTab ?? '').trim().toLowerCase();
  const section = (rawSection ?? '').trim().toLowerCase();

  // Legacy settings?section=endpoints|ui-library|style-kit -> endpoints hub
  if (tab === 'settings' && ENDPOINT_SECTIONS.has(section)) {
    return { route: 'endpoints', subTab: section };
  }

  switch (tab) {
    case 'materials': return {route:'materials'};
    case 'overview':
      return { route: 'overview' };
    case 'versions':
    case 'versions-logs':
    case 'review-delivery':
    case 'review':
      return { route: 'versions' };
    case 'endpoints':
      return { route: 'endpoints', subTab: ENDPOINT_SECTIONS.has(section) ? section : undefined };
    case 'requirements':
      return { route: 'requirements' };
    case 'flows':
      return { route: 'flows' };
    case 'page-graph':
      return { route: 'page-graph' };
    case 'work-orders':
      return { route: 'work-orders' };
    case 'engineering':
    case 'dev-collab':
      return { route: 'engineering' };
    case 'delivery':
      return { route: 'delivery' };
    case 'snapshots-share':
      return { route: 'delivery', subTab: 'snapshots' };
    case 'delivery-audit':
      return { route: 'delivery', subTab: 'spec-pack' };
    case 'release-logs':
      return { route: 'delivery', subTab: 'release-logs' };
    case 'settings':
      return { route: 'settings' };
    default:
      return { route: null };
  }
}

export function mapNotificationTabToRoute(tab?: string | null): ProjectRoute {
  return normalizeProjectRoute(tab).route ?? 'overview';
}

export function parseWorkbenchLocationFromUrl(projects: ProjectSummary[]): AppLocation {
  if (typeof window === 'undefined') {
    return { scope: 'central', route: 'home' };
  }
  const params = new URLSearchParams(window.location.search);
  const kind = params.get('kind');
  const id = params.get('target');
  const target =
    id && (kind === 'field' || kind === 'contract' || kind === 'prompt' || kind === 'rule') ? ({ kind, id } as const) : undefined;
  const projectParam = (params.get('project') ?? '').trim();
  const tabParam = (params.get('tab') ?? '').trim();
  const sectionParam = (params.get('section') ?? '').trim();
  const subTabParam = (params.get('sub') ?? '').trim() || undefined;
  const endpointParam = (params.get('ep') ?? '').trim() || undefined;
  const reqParam = (params.get('req') ?? '').trim() || undefined;
  const pageParam = (params.get('page') ?? '').trim() || undefined;
  const woParam = (params.get('wo') ?? '').trim() || undefined;
  const issueParam = (params.get('issue') ?? '').trim() || undefined;

  if (projectParam) {
    const matched = projects.find(
      (p) => p.id === projectParam || p.slug.toLowerCase() === projectParam.toLowerCase()
    );
    const resolvedProjectId = matched?.id ?? projectParam;
    const normalized = normalizeProjectRoute(tabParam, sectionParam);
    const route: ProjectRoute =
      normalized.route ??
      (reqParam || pageParam
        ? 'requirements'
        : woParam
          ? 'work-orders'
          : issueParam
            ? 'engineering'
            : 'overview');

    return {
      scope: 'project',
      projectId: resolvedProjectId,
      route,
      ...(route==='materials'?{materialId:params.get('material') || undefined,materialVersion:params.get('mv') || undefined,findingId:params.get('finding') || undefined}:{}),
      subTab: subTabParam ?? normalized.subTab,
      endpointId: endpointParam,
      flowId: route==='requirements' ? params.get('flow') || undefined : undefined,
      requirementId: reqParam,
      pageId: pageParam,
      annotationId: route === 'work-orders' ? params.get('annotation') || undefined : undefined,
      workOrderId: woParam,
      devIssueId: issueParam,
      target,
    };
  }

  const centralRoute: CentralRoute = VALID_CENTRAL_ROUTES.includes(tabParam as CentralRoute)
    ? (tabParam as CentralRoute)
    : 'home';
  return { scope: 'central', route: centralRoute, target };
}

export function buildWorkbenchUrl(loc: AppLocation, projects: ProjectSummary[]): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('material');
  url.searchParams.delete('mv');
  url.searchParams.delete('finding');
  url.searchParams.delete('annotation');
  url.searchParams.delete('project');
  url.searchParams.delete('tab');
  url.searchParams.delete('sub');
  url.searchParams.delete('ep');
  url.searchParams.delete('req');
  url.searchParams.delete('page');
  url.searchParams.delete('wo');
  url.searchParams.delete('flow');
  url.searchParams.delete('issue');
  url.searchParams.delete('kind');
  url.searchParams.delete('target');

  if (loc.target) {
    url.searchParams.set('kind', loc.target.kind);
    url.searchParams.set('target', loc.target.id);
  }
  if (!(loc.scope === 'project' && loc.route === 'settings')) {
    url.searchParams.delete('section');
  }

  if (loc.scope === 'central') {
    if (loc.route !== 'home') {
      url.searchParams.set('tab', loc.route);
    }
  } else {
    const proj = projects.find((p) => p.id === loc.projectId);
    url.searchParams.set('project', proj?.slug || loc.projectId);
    url.searchParams.set('tab', loc.route);
    if (loc.materialId) url.searchParams.set('material',loc.materialId);
    if (loc.materialVersion) url.searchParams.set('mv',loc.materialVersion);
    if (loc.findingId) url.searchParams.set('finding', loc.findingId);
    if (loc.annotationId) url.searchParams.set('annotation', loc.annotationId);
    if (loc.route==='requirements' && loc.flowId) url.searchParams.set('flow',loc.flowId);
    if (loc.subTab) url.searchParams.set('sub', loc.subTab);
    if (loc.endpointId) url.searchParams.set('ep', loc.endpointId);
    if (loc.requirementId) url.searchParams.set('req', loc.requirementId);
    if (loc.pageId) url.searchParams.set('page', loc.pageId);
    if (loc.workOrderId) url.searchParams.set('wo', loc.workOrderId);
    if (loc.devIssueId) url.searchParams.set('issue', loc.devIssueId);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
