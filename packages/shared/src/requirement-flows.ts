export type FlowNodeRole = 'new' | 'modified' | 'reused';
export type FlowNodeKind = 'page' | 'entry' | 'decision';
export type FlowEdgeType = 'main' | 'branch' | 'merge' | 'loop_back';
export type FlowLayoutDirection = 'horizontal' | 'vertical';

export interface RequirementFlowEdge {
  id: string;
  flowId: string;
  sourceNodeId: string;
  targetNodeId: string;
  edgeType: FlowEdgeType;
  conditionLabel: string;
  triggerLabel: string;
  sortOrder: number;
}

export interface FlowVersionRef {
  pageId: string;
  code: string;
  versionNum: number;
  title: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  updatedAt: string;
}

export interface FlowNodeView {
  id: string;
  flowId: string;
  pageId: string | null;
  parentNodeId: string | null;
  nodeKind?: FlowNodeKind;
  nodeLabel?: string;
  /** The v2 view this step opens; null opens the page's default view. */
  viewKey?: string | null;
  nodeRole: FlowNodeRole;
  triggerLabel: string;
  targetFlowId?: string | null;
  sortOrder: number;
  laneId?: string | null;
  laneLabel?: string | null;
  posX?: number | null;
  posY?: number | null;
  isTerminal?: boolean;
  page: {
    id: string;
    code: string;
    baseCode: string;
    versionNum: number;
    title: string;
    requirementId: string;
    requirementCode: string;
    requirementTitle: string;
    endpointId: string | null;
    canonicalKey: string;
    entryFile: string;
    changeNote?: string;
    specBullets?: string[];
  } | null;
  versionChain: FlowVersionRef[];
  latestVersion: FlowVersionRef | null;
  previousVersion: FlowVersionRef | null;
  branches: FlowNodeView[];
}


export interface ProjectFlowBindingSummary {
  requirementFlowId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  nodeCount: number;
  updatedAt: string;
}

export type ProjectFlowStatus = 'active' | 'archived';

export interface ProjectFlowView {
  id: string;
  projectId: string;
  endpointId: string | null;
  endpointName: string;
  code: string;
  title: string;
  description: string;
  status?: ProjectFlowStatus;
  reviewStatus?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  bindings: ProjectFlowBindingSummary[];
}

export interface RequirementFlowView {
  id: string;
  projectId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  projectFlowId: string | null;
  projectFlowCode: string;
  projectFlowTitle?: string;
  projectFlowStatus?: ProjectFlowStatus;
  flowVersionNum?: number;
  flowVersionCode?: string;
  flowVersionCount?: number;
  endpointId: string | null;
  endpointName: string;
  title: string;
  description: string;
  reviewStatus?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  layoutDirection?: FlowLayoutDirection;
  edges?: RequirementFlowEdge[];
  nodes: FlowNodeView[];
}

