export type FlowNodeRole = 'new' | 'modified' | 'reused';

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
  pageId: string;
  parentNodeId: string | null;
  nodeRole: FlowNodeRole;
  triggerLabel: string;
  targetFlowId?: string | null;
  sortOrder: number;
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
  };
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

export interface ProjectFlowView {
  id: string;
  projectId: string;
  endpointId: string | null;
  endpointName: string;
  code: string;
  title: string;
  description: string;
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
  nodes: FlowNodeView[];
}
