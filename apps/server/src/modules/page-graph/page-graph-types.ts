/** Page graph types: DB rows and the graph / menu-tree shapes returned to clients. */


export type PageLinkType = 'same_end' | 'cross_end' | 'modal_sub';
export type PageLinkOrigin = 'auto_scan' | 'manual' | 'ai_declared' | 'flow_rule';

export interface PageDbRow {
  id: string;
  project_id: string;
  requirement_id: string;
  endpoint_id: string | null;
  code: string;
  title: string;
  entry_file: string;
  sort_order: number;
  menu_path: string;
  canonical_key: string;
  source_page_id: string | null;
  confirmed_version: number;
  review_status: string;
  created_at: string;
  updated_at: string;
}

export interface EndpointDbRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  brand_color: string;
}

export interface RequirementDbRow {
  id: string;
  code: string;
  title: string;
  status: string;
  updated_at: string;
}

export interface PageLinkDbRow {
  rule_id?: string | null;
  id: string;
  project_id: string;
  source_page_id: string;
  target_page_id: string | null;
  target_canonical_key: string;
  target_code: string;
  trigger_label: string;
  link_type: PageLinkType;
  origin: PageLinkOrigin;
  params_note: string;
  requirement_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtractedLink {
  targetCode: string;
  triggerLabel: string;
  linkTypeHint?: PageLinkType;
  paramsNote: string;
}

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
  linkType: PageLinkType;
  origin: PageLinkOrigin;
  paramsNote: string;
  broken: boolean;
  externalTarget?: boolean;
}

export interface MenuTreeNode {
  name: string;
  fullPath: string;
  children: MenuTreeNode[];
  pages: Array<{
    id: string;
    code: string;
    title: string;
    entryFile: string;
    menuPath: string;
    canonicalKey: string;
    requirementId: string;
    requirementCode: string;
    versionCount?: number;
  }>;
}

export interface EndpointMenuTree {
  endpointId: string | null;
  endpointCode: string;
  endpointName: string;
  endpointKind: string;
  tree: MenuTreeNode[];
  unassignedPages: MenuTreeNode['pages'];
}
