import { formatStepInstruction } from '@persim/shared';
import type { WorkOrderCommentRecord, WorkOrderDeliveryKind, WorkOrderDeliveryReport, WorkOrderScopeRecord, WorkOrderTaskStatusKey } from '@persim/shared';
import type { BatchAcceptWorkOrdersInput, BatchAcceptWorkOrdersResult, CreateWorkOrderInput, RescopeWorkOrderInput, UpdateWorkOrderPatch, WorkOrderBriefResult, WorkOrderItem } from '../api-types';
import type {
  OkIdResponse,
  WorkOrderAcceptResponse,
  WorkOrderBatchAcceptResponse,
  WorkOrderBriefResponse,
  WorkOrderCommentResponse,
  WorkOrderCommentsListResponse,
  WorkOrderRescopeResponse,
  WorkOrderResponse,
  WorkOrderReworkResponse,
  WorkOrdersListResponse
} from '@persim/shared';
import { requestJson } from './client';
import { reviewCollabApi } from './review-collab';

export const workOrdersCollabApi = {
  async listWorkOrders(projectId: string): Promise<WorkOrderItem[]> {
    const data = await requestJson<WorkOrdersListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/work-orders`
    );
    return data.workOrders;
  },

  async createWorkOrder(projectId: string, input: CreateWorkOrderInput): Promise<WorkOrderItem> {
    const payload = {
      ...input,
      description: input.description ?? input.brief ?? input.goal ?? '',
    };
    const data = await requestJson<WorkOrderResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/work-orders`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.workOrder;
  },

  async updateWorkOrder(workOrderId: string, patch: UpdateWorkOrderPatch): Promise<WorkOrderItem> {
    const data = await requestJson<WorkOrderResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.workOrder;
  },

  async deleteWorkOrder(workOrderId: string): Promise<{ ok: boolean; id?: string }> {
    return requestJson<OkIdResponse>(`/api/work-orders/${encodeURIComponent(workOrderId)}`, {
      method: 'DELETE',
    });
  },

  async uploadWorkOrderAttachment(
    projectId: string,
    payload: { fileName: string; mimeType: string; dataBase64: string; workOrderId?: string | null }
  ): Promise<import('../api-types').WorkOrderAttachmentItem> {
    const data = await requestJson<{
      ok: boolean;
      attachment: import('../api-types').WorkOrderAttachmentItem;
    }>(`/api/projects/${encodeURIComponent(projectId)}/work-orders/attachments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.attachment;
  },

  async listWorkOrderAttachments(
    projectId: string,
    workOrderId: string
  ): Promise<import('../api-types').WorkOrderAttachmentItem[]> {
    const data = await requestJson<{
      attachments: import('../api-types').WorkOrderAttachmentItem[];
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-orders/${encodeURIComponent(workOrderId)}/attachments`
    );
    return data.attachments ?? [];
  },

  async deleteWorkOrderAttachment(projectId: string, attachmentId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-orders/attachments/${encodeURIComponent(attachmentId)}`,
      { method: 'DELETE' }
    );
  },

  async polishWorkOrderPrompt(
    projectId: string,
    payload: {
      ruleScene?: import('@persim/shared').TaskRuleScene | null;
      scene: 'new' | 'refactor' | 'quick_fix' | 'project_tidy';
      goal: string;
      requirementId?: string;
      newReqTitle?: string;
      endpointIds?: string[];
      tidyScopes?: string[];
      attachmentIds?: string[];
    }
  ): Promise<{ ok: boolean; polishedGoal: string; model: string }> {
    return requestJson<{ ok: boolean; polishedGoal: string; model: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/work-orders/polish-prompt`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async humanizeRequirementPrd(
    projectId: string,
    reqId: string,
    payload: { content: string; tone?: 'concise' | 'business' }
  ): Promise<{ ok: boolean; humanizedMarkdown: string; model: string }> {
    return requestJson<{ ok: boolean; humanizedMarkdown: string; model: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(reqId)}/humanize-prd`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async polishRequirementDefinition(
    projectId: string,
    payload: {
      mode: 'fill_empty' | 'polish_all' | 'from_prd';
      requirementId?: string;
      idea?: string;
      title?: string;
      summary?: string;
      docMode?: 'prd' | 'quick_spec';
      endpointIds?: string[];
      currentDefinition?: {
        background?: string;
        goal?: string;
        targetUsers?: string[];
        metrics?: string[];
        inScope?: string;
        outOfScope?: string;
        acceptance?: string[];
      };
      includeSpecs?: boolean;
      includeRules?: boolean;
      includePages?: boolean;
    }
  ): Promise<{
    ok: boolean;
    model: string;
    mode: 'fill_empty' | 'polish_all' | 'from_prd';
    hasPrdContext: boolean;
    definition: {
      suggestedTitle: string;
      summary: string;
      background: string;
      goal: string;
      targetUsers: string[];
      metrics: string[];
      inScope: string;
      outOfScope: string;
      acceptance: string[];
    };
    missingQuestions: string[];
  }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/requirements/polish-definition`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async polishProjectSummary(
    projectId: string,
    payload: { idea?: string; currentSummary?: string } = {}
  ): Promise<{ ok: boolean; model: string; summary: string }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/polish-summary`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async polishEndpointProfile(
    projectId: string,
    payload: {
      endpointId?: string;
      mode?: 'fill_empty' | 'refresh_all';
      name?: string;
      kind?: string;
      templateId?: string | null;
      idea?: string;
      currentProfile?: {
        description?: string;
        targetUsers?: string[];
        supportedFeatures?: string;
        navigationNotes?: string;
      };
    }
  ): Promise<{
    ok: boolean;
    model: string;
    mode: 'fill_empty' | 'refresh_all';
    stats: { reqCount: number; pageCount: number };
    profile: {
      description: string;
      targetUsers: string[];
      supportedFeatures: string;
      navigationNotes: string;
    };
  }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/endpoints/polish-profile`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async polishPageSpec(
    projectId: string,
    pageId: string,
    payload: {
      idea?: string;
      currentSpecMd?: string;
      currentChangeNote?: string;
      title?: string;
      menuPath?: string;
      changeRole?: string;
    } = {}
  ): Promise<{ ok: boolean; model: string; specMd: string; changeNote: string }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/pages/${encodeURIComponent(pageId)}/polish-spec`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async polishReleaseLog(
    projectId: string,
    payload: {
      requirementIds?: string[];
      audience?: 'team' | 'business';
      currentTitle?: string;
      currentContent?: string;
      idea?: string;
    }
  ): Promise<{ ok: boolean; model: string; title: string; content: string }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/release-logs/polish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async extractProjectSpecCandidates(
    projectId: string,
    payload: { kind: 'glossary' | 'persona' | 'field_constraint' }
  ): Promise<{
    ok: boolean;
    model: string;
    kind: 'glossary' | 'persona' | 'field_constraint';
    candidates: Array<{ key: string; label: string; value: Record<string, string> }>;
  }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/specs/extract-candidates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listWorkOrderComments(workOrderId: string): Promise<WorkOrderCommentRecord[]> {
    const data = await requestJson<WorkOrderCommentsListResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/comments`
    );
    return data.comments;
  },

  async createWorkOrderComment(
    workOrderId: string,
    payload: { content: string; authorName?: string; authorRole?: string }
  ): Promise<WorkOrderCommentRecord> {
    const data = await requestJson<WorkOrderCommentResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.comment;
  },

  async getWorkOrder(workOrderId: string) {
    const data = await requestJson<{ workOrder: WorkOrderItem & { scopeRevision: string } }>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}`
    );
    return data.workOrder;
  },

  async reopenWorkOrder(workOrderId: string, reason: string): Promise<WorkOrderItem> {
    const data = await requestJson<WorkOrderResponse>(`/api/work-orders/${encodeURIComponent(workOrderId)}/reopen`, {
      method: 'POST', body: JSON.stringify({ reason })
    });
    return data.workOrder;
  },

  async reworkWorkOrderWithAnnotations(workOrderId: string, note?: string): Promise<WorkOrderItem> {
    const data = await requestJson<WorkOrderReworkResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/rework-with-annotations`,
      {
        method: 'POST',
        body: JSON.stringify({ note: note ?? '' }),
      }
    );
    return data.workOrder;
  },

  async workOrderDecisions(orderId:string) {
    return requestJson<import('@persim/shared').DecisionWorkspace>(`/api/work-orders/${encodeURIComponent(orderId)}/decisions`);
  },
  async decide(orderId:string, args:Record<string,unknown>) {
    const result=await requestJson<{id:string;needsSignature?:boolean}>(`/api/work-orders/${encodeURIComponent(orderId)}/decisions`,{method:'POST',body:JSON.stringify(args)});
    window.dispatchEvent(new Event('persim:collaboration-changed'));
    return result;
  },
  async workOrderExecutions(orderId:string) {
    return requestJson<import('@persim/shared').WorkOrderExecutionView>(`/api/work-orders/${encodeURIComponent(orderId)}/executions`);
  },
  async stepCommand(orderId:string, command:Record<string,unknown>) {
    return requestJson<import('@persim/shared').WorkOrderExecutionView>(`/api/work-orders/${encodeURIComponent(orderId)}/executions`,{method:'POST',body:JSON.stringify(command)});
  },
  async workOrderDelegation(projectId:string, workflowType:string, deliveryKind:string) {
    return requestJson<import('@persim/shared').DelegationChoices>(`/api/projects/${encodeURIComponent(projectId)}/work-order-delegation?`+new URLSearchParams({workflowType,deliveryKind}));
  },

  async workOrderAcceptanceScope(id: string, confirmMilestones=true) {
    return requestJson<{
      lintErrors: Array<import('@persim/shared').DraftLintIssue & {entityId:string}>;
      briefAlignment?: import('@persim/shared').WorkOrderBriefAlignment;
      revision: string;
      goal?: string;
      scope?: WorkOrderScopeRecord;
      deliveryKind?: WorkOrderDeliveryKind;
      deliveryReport?: WorkOrderDeliveryReport;
      targets: Array<import('@persim/shared').AcceptanceDecision & {
        id: string;
        draftRevision: string | null;
        resourceWarning?: string;
        whenUnconfirmed: import('@persim/shared').AcceptanceDecision;
        code: string;
        title: string;
        type: string;
        version: number;
        draftHash: string | null;
      }>;
    }>(`/api/work-orders/${encodeURIComponent(id)}/acceptance-scope${confirmMilestones ? '' : '?confirmMilestones=false'}`);
  },

  async acceptWorkOrder(
    workOrderId: string,
    options?: {
      confirmMilestones?: boolean;
      label?: string;
      confirmLintErrors?:boolean;
      lintExceptionReason?:string;
      note?: string;
      revision?: string;
      /** v2.7.14: accept although annotations are still open (they stay open). */
      acceptWithOpenAnnotations?: boolean;
    }
  ): Promise<
    WorkOrderItem & {
      confirmedMilestonesCount: number;
      confirmedMilestones?: Array<{
        entityType: string;
        entityId: string;
        version: number;
        label: string;
      }>;
    }
  > {
    const data = await requestJson<WorkOrderAcceptResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/accept`,
      {
        method: 'POST',
        body: JSON.stringify(options ?? {}),
      }
    );
    return { ...data.workOrder, confirmedMilestonesCount: data.confirmedMilestonesCount, confirmedMilestones: data.confirmedMilestones };
  },

  async runWorkOrderStageAction(
    workOrderId: string,
    payload: {
      action:
        | 'confirm_scope'
        | 'authorize_delivery'
        | 'toggle_task'
        | 'start_task'
        | 'complete_task'
        | 'submit_review'
        | 'rework'
        | 'accept';
      taskId?: string;
      status?: WorkOrderTaskStatusKey;
      summary?: string;
      evidence?: string;
      briefVersionId?: string;
      criterionEvidence?: import('@persim/shared').CriterionEvidence[];
      scope?: Partial<WorkOrderScopeRecord>;
      deliveryReport?: WorkOrderDeliveryReport;
      note?: string;
      actor?: string;
    }
  ): Promise<WorkOrderItem> {
    const data = await requestJson<WorkOrderResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/stage-action`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.workOrder;
  },

  async getWorkOrderBrief(workOrderId: string, versionId?: string, taskId?: string): Promise<WorkOrderBriefResult> {
    const query = new URLSearchParams();
    if (versionId) query.set('briefVersionId',versionId);
    if (taskId) query.set('taskId',taskId);
    const data = await requestJson<WorkOrderBriefResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/brief${query.size ? '?' + query : ''}`
    );
    const taskNote = taskId ? `- taskId: ${taskId}\n` : '';
    const live = data.executionInstruction
      ? ['当前可执行步骤（以本次接手状态为准）', taskId && '本次接手的步骤编号 · ' + taskId,
          formatStepInstruction(data.executionInstruction, versionId)].filter(Boolean).join('\n') + '\n\n'
      : '';
    const cleanRelay = taskNote ? taskNote + data.relayPrompt : data.relayPrompt;
    return {
      version: data.version, versions: data.versions,
      brief: cleanRelay,
      relayPrompt: cleanRelay,
      fullBrief: live + data.fullBrief,
      workOrderId: data.workOrderId,
      promptCount: data.metadata.matchedPromptSlugs.length,
      annotationCount: data.metadata.openAnnotationCount,
      currentPhaseLabel: data.metadata.currentPhaseLabel,
      currentTaskName: data.metadata.currentTaskName,
      nextActionLabel: data.metadata.nextActionLabel,
    };
  },

  async rescopeWorkOrder(workOrderId: string, input: RescopeWorkOrderInput): Promise<WorkOrderItem> {
    const data = await requestJson<WorkOrderRescopeResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/rescope`,
      {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      }
    );
    return data.workOrder;
  },

  async batchAcceptWorkOrders(
    projectId: string,
    input: BatchAcceptWorkOrdersInput
  ): Promise<BatchAcceptWorkOrdersResult> {
    const data = await requestJson<WorkOrderBatchAcceptResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/work-orders/batch-accept`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    // Batch accept is all-or-nothing (one transaction, 409 on a stale revision), so every
    // returned result is an accepted order.
    return {
      ok: data.ok,
      acceptedCount: data.acceptedCount,
      failedCount: 0,
      confirmedMilestonesCount: data.results.reduce((total, r) => total + r.confirmedMilestonesCount, 0),
      results: data.results,
      acceptedIds: data.results.map(r => r.workOrderId),
      failed: undefined,
    };
  },

  // 4D Annotations
  ...reviewCollabApi
};
