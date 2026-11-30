import type { PageLinkKind, PageLinkSource } from './envelopes/project-core.js';

export interface PageGraphNode {
  id: string;
  projectId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  endpointId: string | null;
  endpointCode: string;
  endpointName: string;
  endpointKind: string;
  code: string;
  title: string;
  entryFile: string;
  menuPath: string;
  canonicalKey: string;
  sourcePageId: string | null;
  confirmedVersion: number;
  reviewStatus: string;
  updatedAt: string;
  inDegree: number;
  outDegree: number;
  /** 'menu'：桌面后台按菜单归档巡检；'links'：移动/小程序/H5 按跳转关系巡检（v2.7.14） */
  healthMode?: 'menu' | 'links';
  isOrphan: boolean;
  isDeadEnd: boolean;
  /** 桌面端页面未填写 menuPath（v2.7.14） */
  isUnfiled?: boolean;
}

export interface PageGraphEdge {
  id: string;
  sourcePageId: string;
  targetPageId: string | null;
  targetCanonicalKey: string;
  targetCode: string;
  triggerLabel: string;
  linkType: PageLinkKind;
  origin: PageLinkSource;
  paramsNote: string;
  broken: boolean;
  externalTarget?: boolean;
}

export interface PageGraphBrokenLink {
  edgeId: string;
  sourcePageId: string;
  sourceCode: string;
  targetCode: string;
  triggerLabel: string;
}

export interface PageGraphHealth {
  totalNodes: number;
  totalEdges: number;
  orphanCount: number;
  deadEndCount: number;
  brokenCount: number;
  orphanPageIds: string[];
  deadEndPageIds: string[];
  /** v2.7.14：桌面端未归档（无 menuPath）页 */
  unfiledCount?: number;
  unfiledPageIds?: string[];
  brokenLinks: PageGraphBrokenLink[];
}

export interface MenuTreePageSummary {
  id: string;
  code: string;
  title: string;
  entryFile: string;
  menuPath: string;
  canonicalKey: string;
  requirementId: string;
  requirementCode: string;
  versionCount?: number;
}

export interface MenuTreeNode {
  name: string;
  fullPath: string;
  children: MenuTreeNode[];
  pages: MenuTreePageSummary[];
}

export interface EndpointMenuTree {
  endpointId: string | null;
  endpointCode: string;
  endpointName: string;
  endpointKind: string;
  tree: MenuTreeNode[];
  unassignedPages: MenuTreePageSummary[];
}

export interface PageGraphResponse {
  nodes: PageGraphNode[];
  edges: PageGraphEdge[];
  health: PageGraphHealth;
  menuTree: EndpointMenuTree[];
  menuPathsByEndpoint: Record<string, string[]>;
  /** v2.15: `live` = working drafts, `published` = the active review snapshot. */
  view?: 'live' | 'published';
  /** Label of the active published snapshot, if any (shown as the switch to the published view). */
  publishedVersionId?: string | null;
  publishedVersionLabel?: string | null;
  /** v2.17: endpoints of the version being shown (filters and column names follow it). */
  versionEndpoints?: Array<{ id: string; code: string; name: string; kind: string; brandColor: string }>;
  /** v2.17: requirements of the version being shown, within the viewer's scope. */
  versionRequirements?: Array<{ id: string; code: string; title: string }>;
}
