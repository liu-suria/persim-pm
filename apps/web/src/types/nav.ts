export type CentralRoute = 'home' | 'projects' | 'standards' | 'skills' | 'system';

export type ProjectRoute =
  | 'overview'
  | 'requirements'
  | 'page-graph'
  | 'work-orders'
  | 'versions-logs'
  | 'snapshots-share'
  | 'delivery-audit'
  | 'engineering'
  | 'settings';

export interface SearchTarget { id: string; kind: 'field' | 'contract' | 'prompt' }

export type AppLocation =
  | { scope: 'central'; route: CentralRoute; target?: SearchTarget }
  | {
      scope: 'project';
      projectId: string;
      route: ProjectRoute;
      target?: SearchTarget;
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
  overview: '概览',
  requirements: '需求与原型',
  'page-graph': '页面关系网',
  'work-orders': '协作工单',
  'versions-logs': '版本与日志',
  'snapshots-share': '发布、分享与交付',
  'delivery-audit': '发布、分享与交付',
  engineering: '研发协同',
  settings: '项目配置',
};

/**
 * v2.13: key for the page-change fade. Routes rendered by the same page component share one key so
 * switching between them never re-mounts the page (that would drop unsaved edits).
 */
export function pageMotionKey(location: AppLocation): string {
  if (location.scope === 'central') return `central:${location.route}`;
  const group = location.route === 'snapshots-share' || location.route === 'delivery-audit' ? 'versions-logs' : location.route;
  return `project:${location.projectId}:${group}`;
}
