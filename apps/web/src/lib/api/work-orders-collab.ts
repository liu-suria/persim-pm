import { formatStepInstruction } from '@persim/shared';
import type { WorkOrderDeliveryKind, WorkOrderDeliveryReport, UnconfirmedReleaseItem } from '@persim/shared';
import {
  normalizeAnnotation,
  normalizeContract,
  normalizeContractFormat,
  normalizeGuestLink
} from '../api-normalizers';
import {
  type AnnotationItem,
  type ApiContractItem,
  type BatchAcceptWorkOrdersInput,
  type BatchAcceptWorkOrdersResult,
  type ChangelogSuggestionResult,
  type CreateAnnotationInput,
  type CreateContractInput,
  type CreateDevIssueInput,
  type CreateDevTokenInput,
  type CreateGuestLinkInput,
  type CreateWorkOrderInput,
  type DevIssueItem,
  type DevTokenItem,
  type GuestLinkItem,
  type RescopeWorkOrderInput,
  type ReviewSnapshotDiffSummary,
  type ReviewSnapshotItem,
  type ReviewVerdictItem,
  type UpdateContractPatch,
  type UpdateWorkOrderPatch,
  type WorkOrderBriefResult,
  type WorkOrderCommentItem,
  type WorkOrderItem,
  type WorkOrderScope,
  type WorkOrderTaskStatus
} from '../api-types';
import type {
  AnnotationCommentCreateResponse,
  AnnotationResponse,
  AnnotationsListResponse,
  AnnotationsToWorkOrderResponse,
  ChangelogSuggestionsResponse,
  ContractResponse,
  ContractsListResponse,
  DevIssueResponse,
  DevIssuesListResponse,
  DevIssueToWorkOrderResponse,
  DevTokenCreateResponse,
  DevTokenRevokeResponse,
  DevTokensListResponse,
  GuestLinkCreateResponse,
  GuestLinkResponse,
  GuestLinksListResponse,
  OkIdResponse,
  ReviewSnapshotRecord,
  ReviewSnapshotResponse,
  ReviewSnapshotsListResponse,
  ReviewVerdictRecord,
  ReviewVerdictsListResponse,
  WorkOrderAcceptResponse,
  WorkOrderBatchAcceptResponse,
  WorkOrderBriefResponse,
  WorkOrderCommentResponse,
  WorkOrderCommentsListResponse,
  WorkOrderReworkResponse,
  WorkOrderRescopeResponse,
  WorkOrderResponse,
  WorkOrdersListResponse
} from '@persim/shared';
import { requestJson } from './client';

function normalizeReviewSnapshot(raw: ReviewSnapshotRecord): ReviewSnapshotItem {
  return {
    id: raw.id,
    projectId: raw.projectId,
    versionLabel: raw.versionLabel,
    note: raw.note,
    status: raw.status,
    diffSummary: raw.diffSummary as ReviewSnapshotDiffSummary,
    requirementCount: raw.requirementCount,
    pageCount: raw.pageCount,
    createdBy: raw.createdBy,
    createdAt: raw.createdAt,
    activatedAt: raw.activatedAt,
  };
}

function normalizeReviewVerdict(raw: ReviewVerdictRecord): ReviewVerdictItem {
  return {
    ...raw,
    targetCode: raw.targetCode ?? undefined,
    targetTitle: raw.targetTitle ?? undefined,
    requirementId: raw.requirementId ?? undefined,
  };
}

export const workOrdersCollabApi = {
  // Work Orders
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

  async listWorkOrderComments(workOrderId: string): Promise<WorkOrderCommentItem[]> {
    const data = await requestJson<WorkOrderCommentsListResponse>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/comments`
    );
    return data.comments;
  },

  async createWorkOrderComment(
    workOrderId: string,
    payload: { content: string; authorName?: string; authorRole?: string }
  ): Promise<WorkOrderCommentItem> {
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
      scope?: WorkOrderScope;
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
      status?: WorkOrderTaskStatus;
      summary?: string;
      evidence?: string;
      briefVersionId?: string;
      criterionEvidence?: import('@persim/shared').CriterionEvidence[];
      scope?: Partial<WorkOrderScope>;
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
    const live = data.executionInstruction
      ? ['当前可执行步骤（以本次接手状态为准）', taskId && '本次接手的步骤编号 · ' + taskId,
          formatStepInstruction(data.executionInstruction, versionId)].filter(Boolean).join('\n') + '\n\n'
      : '';
    return {
      version: data.version, versions: data.versions,
      brief: live + data.relayPrompt,
      relayPrompt: live + data.relayPrompt,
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
  async listAnnotations(params: {
    projectId?: string;
    pageId?: string;
    workOrderId?: string;
    requirementId?: string;
    status?: 'open' | 'resolved';
    includeUnassigned?: boolean;
  }): Promise<AnnotationItem[]> {
    const qs = new URLSearchParams();
    if (params.projectId) qs.set('projectId', params.projectId);
    if (params.pageId) qs.set('pageId', params.pageId);
    if (params.workOrderId) qs.set('workOrderId', params.workOrderId);
    if (params.requirementId) qs.set('requirementId', params.requirementId);
    if (params.status) qs.set('status', params.status);
    if (params.includeUnassigned) qs.set('includeUnassigned', '1');
    const data = await requestJson<AnnotationsListResponse>(`/api/annotations?${qs.toString()}`);
    return data.annotations.map(normalizeAnnotation);
  },

  async createAnnotation(input: CreateAnnotationInput): Promise<AnnotationItem> {
    const content = (input.content ?? input.body ?? '').trim();
    const authorName = (input.authorName ?? input.author ?? 'pm').trim() || 'pm';
    const cssSelector = input.cssSelector ?? input.domSelector ?? '';
    const domSelector = input.domSelector ?? input.cssSelector ?? '';
    const xPct = typeof input.xPct === 'number' && Number.isFinite(input.xPct) ? input.xPct : 0;
    const yPct = typeof input.yPct === 'number' && Number.isFinite(input.yPct) ? input.yPct : 0;
    const viewport = input.viewport ?? 'desktop';
    const payload = {
      projectId: input.projectId,
      pageId: input.pageId,
      workOrderId: input.workOrderId ?? null,
      targetType: input.targetType ?? 'prototype',
      targetId: input.targetId ?? input.pageId ?? null,
      content,
      authorName,
      authorRole: input.authorRole ?? 'pm',
      category: input.category ?? 'general',
      xPct,
      yPct,
      cssSelector,
      domSelector,
      elementTag: input.elementTag ?? '',
      anchorText: input.anchorText ?? '',
      viewport,
      viewportWidth: input.viewportWidth ?? (viewport === 'mobile' ? 390 : 1280),
      ...(input.stateTag ? { stateTag: input.stateTag } : {}),
    };
    const data = await requestJson<AnnotationResponse>('/api/annotations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizeAnnotation(data.annotation);
  },

  async updateAnnotation(
    id: string,
    patch: { status?: 'open' | 'resolved'; content?: string; category?: string }
  ): Promise<AnnotationItem> {
    const data = await requestJson<AnnotationResponse>(`/api/annotations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return normalizeAnnotation(data.annotation);
  },

  async deleteAnnotation(id: string): Promise<{ deleted: boolean; id: string }> {
    return requestJson<{ deleted: boolean; id: string }>(
      `/api/annotations/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  async addAnnotationComment(
    id: string,
    input: { content: string; authorName?: string; authorRole?: string }
  ): Promise<AnnotationItem> {
    const data = await requestJson<AnnotationCommentCreateResponse>(
      `/api/annotations/${encodeURIComponent(id)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return normalizeAnnotation(data.annotation);
  },

  async convertAnnotationsToWorkOrder(input: {
    transfer?: boolean;
    projectId: string;
    pageId?: string;
    annotationIds: string[];
    title?: string;
    note?: string;
  }): Promise<WorkOrderItem> {
    const data = await requestJson<AnnotationsToWorkOrderResponse>('/api/annotations/to-work-order', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.workOrder;
  },

  // Review & Delivery + Snapshots + Verdicts
  async listGuestLinks(projectId: string): Promise<GuestLinkItem[]> {
    const data = await requestJson<GuestLinksListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/guest-links`
    );
    return data.links.map(item =>
      normalizeGuestLink(item)
    );
  },

  async createGuestLink(projectId: string, input: CreateGuestLinkInput): Promise<GuestLinkItem> {
    const watermark =
      typeof input.watermark === 'string'
        ? input.watermark
        : input.watermark
          ? input.watermarkText?.trim() || '项目内部预览 · 请勿外传'
          : '';
    const payload = {
      label: input.label,
      scopeType: input.scopeType ?? 'project',
      scopeId: input.scopeId ?? undefined,
      scopeIds: input.scopeIds ?? (input.scopeId ? [input.scopeId] : undefined),
      watermark,
      allowPrdDownload: input.allowPrdDownload,
      passcode: input.passcode,
      expiresInDays: input.expiresInDays,
    };
    const data = await requestJson<GuestLinkCreateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/guest-links`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return normalizeGuestLink(data.link, { token: data.token, sharePath: data.sharePath });
  },

  async revokeGuestLink(linkId: string): Promise<GuestLinkItem | { ok: boolean }> {
    // (The old 404/405 fallback to DELETE /api/guest-links/:id called a route that never existed.)
    const data = await requestJson<GuestLinkResponse>(
      `/api/guest-links/${encodeURIComponent(linkId)}/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return normalizeGuestLink(data.link);
  },

  specPackUrl(
    projectId: string,
    downloadOrReqId?: boolean | string,
    requirementId?: string,
    expectedSnapshot?: string
  ): string {
    const qs = new URLSearchParams();
    const download = typeof downloadOrReqId === 'boolean' ? downloadOrReqId : false;
    const reqId = typeof downloadOrReqId === 'string' ? downloadOrReqId : requirementId;
    if (expectedSnapshot) qs.set('expectedSnapshot', expectedSnapshot);
    if (download) qs.set('download', '1');
    if (reqId && reqId.trim()) qs.set('requirementId', reqId.trim());
    const query = qs.toString();
    return `/api/projects/${encodeURIComponent(projectId)}/export/spec-pack${query ? `?${query}` : ''}`;
  },

  protoSyncScriptUrl(projectId: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/proto-sync.mjs`;
  },

  async listReviewSnapshots(projectId: string): Promise<ReviewSnapshotItem[]> {
    const data = await requestJson<ReviewSnapshotsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots`
    );
    return data.snapshots.map(normalizeReviewSnapshot);
  },

  /** What would be left out of a release now: requirements / pages never confirmed or changed since. */
  async getReleasePreflight(projectId: string): Promise<{ unconfirmed: UnconfirmedReleaseItem[] }> {
    return requestJson<{ unconfirmed: UnconfirmedReleaseItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots/preflight`
    );
  },

  async createReviewSnapshot(
    projectId: string,
    input: {
      versionLabel: string;
      note?: string;
      activate?: boolean;
      /** Publish the confirmed content even though the listed items are left out. */
      acknowledgeUnconfirmed?: boolean;
      publishChangelog?: { title?: string; notes: string; notifyMembers?: boolean };
    }
  ): Promise<ReviewSnapshotItem> {
    const data = await requestJson<ReviewSnapshotResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return normalizeReviewSnapshot(data.snapshot);
  },

  async createReviewSnapshotAsync(
    projectId: string,
    input: {
      requestId?: string;
      versionLabel: string;
      note?: string;
      activate?: boolean;
      acknowledgeUnconfirmed?: boolean;
      publishChangelog?: { title?: string; notes: string; notifyMembers?: boolean };
    }
  ): Promise<{
    job: {
      id: string;
      status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
      progressPct: number;
      stageLabel: string;
      result?: { snapshot?: ReviewSnapshotResponse['snapshot'] } | null;
      errorCode?: string | null;
      errorText?: string | null;
    };
    reused?: boolean;
  }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots?async=1`,
      {
        method: 'POST',
        body: JSON.stringify({ ...input, async: true }),
      }
    );
  },

  async getProjectAsyncJob(
    projectId: string,
    jobId: string
  ): Promise<{
    id: string;
    status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
    progressPct: number;
    stageLabel: string;
    result?: { snapshot?: ReviewSnapshotResponse['snapshot'] } | null;
    errorCode?: string | null;
    errorText?: string | null;
  }> {
    const data = await requestJson<{
      job: {
        id: string;
        status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
        progressPct: number;
        stageLabel: string;
        result?: { snapshot?: ReviewSnapshotResponse['snapshot'] } | null;
        errorCode?: string | null;
        errorText?: string | null;
      };
    }>(`/api/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}`);
    return data.job;
  },

  async activateReviewSnapshot(projectId: string, snapId: string, options: { acknowledgeUnconfirmed?: boolean } = {}): Promise<ReviewSnapshotItem> {
    const data = await requestJson<ReviewSnapshotResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots/${encodeURIComponent(snapId)}/activate`,
      {
        method: 'POST',
        body: JSON.stringify(options.acknowledgeUnconfirmed ? { acknowledgeUnconfirmed: true } : {}),
      }
    );
    return normalizeReviewSnapshot(data.snapshot);
  },

  async deleteReviewSnapshot(
    projectId: string,
    snapId: string
  ): Promise<{ ok: boolean; id?: string }> {
    return requestJson<OkIdResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots/${encodeURIComponent(snapId)}`,
      { method: 'DELETE' }
    );
  },

  async getChangelogSuggestions(projectId: string): Promise<ChangelogSuggestionResult> {
    const raw = await requestJson<ChangelogSuggestionsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/snapshots/changelog-suggestions`
    );
    const { diff } = raw;
    return {
      projectId,
      diff,
      fromSnapshotId: diff.baseSnapshotId,
      fromVersionLabel: diff.baseVersionLabel,
      draftTitle: raw.suggestedTitle,
      draftMarkdown: raw.suggestedContent,
      summary: undefined,
      addedCount: diff.addedRequirements.length + diff.addedPages.length,
      changedCount: diff.changedRequirements.length + diff.changedPages.length,
      removedCount: diff.removedRequirements.length + diff.removedPages.length,
      items: [],
    };
  },

  async processReviewVerdict(projectId: string, id: string, action: 'handle' | 'to-work-order') {
    const data = await requestJson<{ verdict: ReviewVerdictRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/verdicts/${encodeURIComponent(id)}/${action}`, { method: 'POST' }
    );
    return normalizeReviewVerdict(data.verdict);
  },

  async listReviewVerdicts(projectId: string, filters: { history?: boolean; mine?: boolean; targetType?: string; targetId?: string; snapshotId?: string } = {}): Promise<ReviewVerdictItem[]> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value !== undefined) query.set(key, String(value));
    const data = await requestJson<ReviewVerdictsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/verdicts?${query}`
    );
    return data.verdicts.map(normalizeReviewVerdict);
  },

  // Dev Collab (OpenAPI Contracts + Dev Issues + Dev Tokens)
  async listContracts(projectId: string): Promise<ApiContractItem[]> {
    const data = await requestJson<ContractsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/contracts`
    );
    return data.contracts.map(normalizeContract);
  },

  async createContract(projectId: string, input: CreateContractInput): Promise<ApiContractItem> {
    const title = (input.title ?? input.name ?? '').trim();
    const specText = input.specText ?? input.specContent ?? '';
    const format = normalizeContractFormat(input.format ?? input.specFormat, specText);
    const payload = {
      title,
      version: input.version ?? '1.0.0',
      format,
      specText,
      requirementId: input.requirementId ?? null,
      status: input.status ?? 'published',
    };
    const data = await requestJson<ContractResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/contracts`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return normalizeContract(data.contract);
  },

  async updateContract(id: string, patch: UpdateContractPatch): Promise<ApiContractItem> {
    const payload: Record<string, unknown> = {};
    const title = patch.title ?? patch.name;
    if (title !== undefined) payload.title = title;
    if (patch.version !== undefined) payload.version = patch.version;
    if (patch.status !== undefined) payload.status = patch.status;
    const specText = patch.specText ?? patch.specContent;
    if (specText !== undefined) payload.specText = specText;
    const rawFormat = patch.format ?? patch.specFormat;
    if (rawFormat !== undefined) {
      payload.format = normalizeContractFormat(rawFormat, specText);
    }
    const data = await requestJson<ContractResponse>(`/api/contracts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return normalizeContract(data.contract);
  },

  async deleteContract(id: string): Promise<{ ok: boolean; id?: string }> {
    return requestJson<OkIdResponse>(`/api/contracts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async ackContract(
    contractId: string,
    body: { track?: string; actor?: string; note?: string; specHash: string; expectedVersion: string }
  ): Promise<ApiContractItem> {
    const data = await requestJson<ContractResponse>(
      `/api/contracts/${encodeURIComponent(contractId)}/ack`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }
    );
    return normalizeContract(data.contract);
  },

  async ackReviewContract(
    projectId: string,
    contractId: string,
    body: { role?: string; note?: string; specHash: string; expectedVersion: string }
  ): Promise<ApiContractItem> {
    const data = await requestJson<ContractResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/review-contracts/${encodeURIComponent(contractId)}/ack`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }
    );
    return normalizeContract(data.contract);
  },

  async listDevIssues(projectId: string): Promise<DevIssueItem[]> {
    const data = await requestJson<DevIssuesListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-issues`
    );
    return data.issues;
  },

  async createDevIssue(projectId: string, input: CreateDevIssueInput): Promise<DevIssueItem> {
    const payload = {
      ...input,
      body: input.body ?? input.description ?? '',
    };
    const data = await requestJson<DevIssueResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-issues`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.issue;
  },

  async updateDevIssue(
    id: string,
    patch: Partial<
      Pick<
        DevIssueItem,
        'status' | 'title' | 'description' | 'body' | 'category' | 'fromTrack' | 'toTrack'
      >
    > & {
      reply?: string;
    }
  ): Promise<DevIssueItem> {
    const data = await requestJson<DevIssueResponse>(`/api/dev-issues/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return data.issue;
  },

  async convertDevIssueToWorkOrder(id: string): Promise<WorkOrderItem> {
    const data = await requestJson<DevIssueToWorkOrderResponse>(
      `/api/dev-issues/${encodeURIComponent(id)}/to-work-order`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return data.workOrder;
  },

  async listDevTokens(projectId: string): Promise<DevTokenItem[]> {
    const data = await requestJson<DevTokensListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-tokens`
    );
    return data.tokens;
  },

  async createDevToken(projectId: string, input: CreateDevTokenInput): Promise<DevTokenItem> {
    const data = await requestJson<DevTokenCreateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-tokens`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return { ...data.item, rawToken: data.token };
  },

  async revokeDevToken(projectId: string, tokenId: string): Promise<{ ok: boolean }> {
    // (The old 404/405 fallback to DELETE …/dev-tokens/:tokenId called a route that never existed.)
    await requestJson<DevTokenRevokeResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-tokens/${encodeURIComponent(tokenId)}/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return { ok: true };
  },
};
