import type { ConfirmPendingReleaseResponse, ImportLegacyApiDocsResponse, RefreezeChangedSnapshotsResponse, UnconfirmedReleaseItem } from '@persim/shared';
import {
  normalizeAnnotation,
  normalizeContract,
  normalizeContractFormat,
  normalizeGuestLink
} from '../api-normalizers';
import type { AnnotationItem, ApiContractItem, ChangelogSuggestionResult, CreateAnnotationInput, CreateContractInput, CreateDevIssueInput, CreateDevTokenInput, CreateGuestLinkInput, DevIssueItem, DevTokenItem, GuestLinkItem, ReviewSnapshotDiffSummary, ReviewVerdictItem, UpdateContractPatch, WorkOrderItem } from '../api-types';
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
  ReviewVerdictsListResponse
} from '@persim/shared';
import { requestJson } from './client';

function normalizeReviewSnapshot(raw: ReviewSnapshotRecord): ReviewSnapshotRecord {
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


export const reviewCollabApi = {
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

  async createGuestLink(
    projectId: string,
    input: CreateGuestLinkInput
  ): Promise<{ link: GuestLinkItem; sharePath: string }> {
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
    // The only time the full link exists outside the recipient: show it once, keep only the hash.
    return { link: normalizeGuestLink(data.link), sharePath: data.sharePath };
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

  async listReviewSnapshots(projectId: string): Promise<ReviewSnapshotRecord[]> {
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

  async refreezeChangedSnapshots(projectId: string): Promise<RefreezeChangedSnapshotsResponse> {
    return requestJson<RefreezeChangedSnapshotsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/review-snapshots/refreeze-changed`,
      { method: 'POST' }
    );
  },

  async confirmPendingRelease(
    projectId: string,
    input: { scope: 'all' | 'requirement' | 'changed'; requirementId?: string; note?: string }
  ): Promise<ConfirmPendingReleaseResponse> {
    return requestJson<ConfirmPendingReleaseResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/review-snapshots/confirm-pending`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }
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
  ): Promise<ReviewSnapshotRecord> {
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

  async activateReviewSnapshot(projectId: string, snapId: string, options: { acknowledgeUnconfirmed?: boolean } = {}): Promise<ReviewSnapshotRecord> {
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

  async importLegacyApiDocs(projectId: string): Promise<ImportLegacyApiDocsResponse> {
    return requestJson<ImportLegacyApiDocsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/api-contracts/import-legacy-docs`,
      { method: 'POST' }
    );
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

  async convertDevIssueToWorkOrder(id: string): Promise<DevIssueToWorkOrderResponse> {
    const data = await requestJson<DevIssueToWorkOrderResponse>(
      `/api/dev-issues/${encodeURIComponent(id)}/to-work-order`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return data;
  },

  listDevTokens(projectId: string, signal?: AbortSignal): Promise<DevTokensListResponse> {
    return requestJson<DevTokensListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-tokens`, { signal }
    );
  },

  createDevToken(projectId: string, input: CreateDevTokenInput): Promise<DevTokenCreateResponse> {
    return requestJson<DevTokenCreateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-tokens`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  async revokeDevToken(projectId: string, tokenId: string): Promise<DevTokenItem> {
    const data = await requestJson<DevTokenRevokeResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/dev-tokens/${encodeURIComponent(tokenId)}/revoke`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    return data.item;
  },
};
