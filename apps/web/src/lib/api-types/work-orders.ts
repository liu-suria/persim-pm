import type { TaskRuleScene, WorkOrderLaneKey, WorkOrderScopeRecord, WorkOrderStatusKey } from '@persim/shared';

/** Work orders: items, inputs, briefs, rescoping, batch acceptance and lessons. */
export type WorkOrderItem = import('@persim/shared').WorkOrderRecord & {
  code?: string;
  annotationCount?: number;
};

export interface CreateWorkOrderInput {
  requestId?: string;
  delegation?: import('@persim/shared').StepDelegation;
  outcomeRevision?: number;
  ruleScene?: TaskRuleScene | null;
  title: string;
  goal?: string;
  brief?: string;
  description?: string;
  workflowType?: string;
  lane?: WorkOrderLaneKey;
  requirementId?: string | null;
  requirementMode?: 'existing' | 'new' | 'revise' | 'none';
  newRequirement?: {
    title: string;
    endpointId?: string | null;
    endpointIds?: string[];
    priority?: 'p0' | 'p1' | 'p2' | (string & {});
    summary?: string;
    sourceRequirementId?: string | null;
  } | null;
  pageId?: string | null;
  pageIds?: string[];
  linkedRequirementIds?: string[];
  linkedPageIds?: string[];
  attachmentIds?: string[];
  priority?: 'p0' | 'p1' | 'p2' | (string & {});
  assignee?: string;
  /** v2.7.11 governance at creation time */
  modelPersona?: import('@persim/shared').ModelPersonaDialect;
  riskFlags?: import('@persim/shared').RiskFlagKey[];
  styleProbeMode?: boolean;
}

export interface WorkOrderAttachmentItem {
  uploadedBy?: string | null;
  id: string;
  projectId: string;
  workOrderId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  extractedText: string;
  url: string;
  createdAt: string;
}

export interface UpdateWorkOrderPatch {
  briefVersionId?: string;
      criterionEvidence?: import('@persim/shared').CriterionEvidence[];
  note?: string;
  revision?: string;
  confirmMilestones?: boolean;
  acceptWithOpenAnnotations?: boolean;
  status?: WorkOrderStatusKey;
  title?: string;
  goal?: string;
  summary?: string;
  brief?: string;
  workflowType?: string;
  priority?: 'p0' | 'p1' | 'p2' | (string & {});
  assignee?: string;
  requirementId?: string | null;
  pageId?: string | null;
  linkedRequirementIds?: string[];
  linkedPageIds?: string[];
}

export interface WorkOrderBriefResult {
  version?: import('@persim/shared').WorkOrderBriefVersion;
  versions?: import('@persim/shared').WorkOrderBriefVersion[];
  brief: string;
  relayPrompt: string;
  fullBrief: string;
  workOrderId: string;
  promptCount: number;
  annotationCount: number;
  currentPhaseLabel?: string;
  currentTaskName?: string;
  nextActionLabel?: string;
}

export interface RescopeWorkOrderInput {
  removePageIds?: string[];
  scopeRevision?: string;
  title?: string;
  goal?: string;
  keepPageIds?: string[];
  reason?: string;
  actor?: string;
  note?: string;
  scope?: Partial<WorkOrderScopeRecord>;
  resetDelivery?: boolean;
}

export interface BatchAcceptWorkOrdersInput {
  lintExceptionReasons?:Record<string,string>;
  revisions?: Record<string, string>;
  /** v2.7.14: accept even though annotations are still open (they stay open). */
  acceptWithOpenAnnotations?: boolean;
  workOrderIds: string[];
  confirmMilestones?: boolean;
  label?: string;
  note?: string;
}

export interface BatchAcceptWorkOrdersResult {
  confirmedMilestonesCount: number;
  results: import('@persim/shared').WorkOrderBatchAcceptResponse['results'];
  ok: boolean;
  acceptedCount: number;
  failedCount: number;
  acceptedIds: string[];
  failed?: Array<{ id: string; error: string }>;
}

export type WorkOrderLessonStatus = 'candidate' | 'adopted' | 'dismissed';

/** Cross-project lists may attach `projectName`. */
export type WorkOrderLessonItem = import('@persim/shared').LessonRecord & { projectName?: string };

export interface CreateWorkOrderLessonInput {
  projectId: string;
  workOrderId?: string | null;
  title: string;
  summary: string;
  category?: string;
  createdBy?: string;
}
