export type CentralRoute = 'home' | 'projects' | 'standards' | 'skills' | 'system';

export type ProjectRoute =
  | 'materials'
  | 'overview'
  | 'versions'
  | 'endpoints'
  | 'requirements'
  | 'flows'
  | 'page-graph'
  | 'work-orders'
  | 'engineering'
  | 'delivery'
  | 'settings';

export interface SearchTarget { id: string; kind: 'field' | 'contract' | 'prompt' | 'rule' }

export type AppLocation =
  | { scope: 'central'; route: CentralRoute; target?: SearchTarget }
  | {
      scope: 'project';
      projectId: string;
      route: ProjectRoute;
      subTab?: string;
      materialId?: string; materialVersion?: string; findingId?: string; annotationId?: string;
      endpointId?: string;
      target?: SearchTarget;
      flowId?: string;
      requirementId?: string;
      pageId?: string;
      workOrderId?: string;
      devIssueId?: string;
      openCreateWorkOrder?: boolean;
      createWorkOrderReqId?: string;
      createWorkOrderPageId?: string;
    };

export const CENTRAL_ROUTE_LABELS: Record<CentralRoute, string> = {
  home: '工作台',
  projects: '全部项目',
  standards: '通用规范中心',
  skills: '产品方法库',
  system: '系统与站点设置',
};

export const PROJECT_ROUTE_LABELS: Record<ProjectRoute, string> = {
  overview: '项目概览',
  materials:'项目资料',
  versions: '版本与规划',
  endpoints: '产品端与视觉',
  requirements: '需求与原型',
  flows: '主流程库',
  'page-graph': '页面关系网',
  'work-orders': '协作工单',
  engineering: '研发协同',
  delivery: '发布与交付',
  settings: '项目设置',
};

/**
 * Key for the page-change fade. Routes rendered by the same page component share one key so
 * switching between them never re-mounts the page (that would drop unsaved edits).
 */
export function pageMotionKey(location: AppLocation): string {
  if (location.scope === 'central') return `central:${location.route}`;
  const group = location.route === 'delivery' ? 'versions' : location.route;
  return `project:${location.projectId}:${group}`;
}
