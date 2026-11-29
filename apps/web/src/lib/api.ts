import type {
  DraftEntityType,
  DraftPair,
  EndpointDeviceFrame,
  EndpointItem,
  MilestoneItem,
  PageFlowRule,
  ProjectDictionaries,
  ProjectStatusConfigs,
  ProjectSummary,
  RequirementItem,
  RequirementStatus,
  StatusItemConfig,
  ProjectTrashResponse,
  TrashDeleteImpact,
  TrashDeleteImpactResponse,
  TrashRestoreResponse,
} from '@persim/shared';
import { normalizeSpecItem } from './api-normalizers';
import {
  safeParseJsonObject,
  type ClonePageInput,
  type ConfirmAllMilestonesResult,
  type CreatePageInput,
  type CreatePageLinkInput,
  type CreateProjectMemberInput,
  type CreateProjectSpecInput,
  type DraftLintIssue,
  type DraftLintResult,
  type DraftPairWithLint,
  type EndpointDesignTokens,
  type EndpointKind,
  type EndpointStyleKitItem,
  type GlobalSearchResult,
  type MenuPathsResponse,
  type PageGraphResponse,
  type PageItemWithMeta,
  type PageLineageResponse,
  type PageLinkItem,
  type ProjectMemberItem,
  type ProjectMemberRole,
  type ProjectSpecItem,
  type ProjectStyleKitResponse,
  type RequirementConsistencyIssue,
  type RequirementConsistencyPageLint,
  type RequirementConsistencyResult,
  type SearchContractHit,
  type SearchDevIssueHit,
  type SearchFieldHit,
  type SearchMilestoneHit,
  type SearchPageHit,
  type SearchPromptHit,
  type SearchWorkOrderHit,
  type TodoInboxItem,
  type TodoInboxKind,
  type TodosResponse,
  type TodosSummary,
  type TrashedProjectSummary,
  type UpdatePageInput,
  type UpdateProjectMemberPatch,
  type UpdateProjectSpecPatch,
} from './api-types';
import { ApiError } from './api-types';
import { requestJson } from './api/client';
import { knowledgePromptsApi } from './api/knowledge-prompts';
import { uiLibraryApi } from './api/ui-library';
import {
  systemOpsApi,
  type DbBackupEntry,
  type DbHealthInfo,
  type DbMaintenanceResult,
} from './api/system-ops';
import { workOrdersCollabApi } from './api/work-orders-collab';

export { ApiError } from './api-types';
export type { DbBackupEntry, DbHealthInfo, DbMaintenanceResult, ProjectStatusConfigs, StatusItemConfig };
export type {
  SearchPageHit,
  SearchMilestoneHit,
  SearchWorkOrderHit,
  SearchDevIssueHit,
  SearchPromptHit,
  SearchFieldHit,
  SearchContractHit,
  GlobalSearchResult,
  SearchResults,
  TrashedProjectSummary,
  TodoInboxKind,
  TodoInboxItem,
  TodosSummary,
  TodosResponse,
  SystemSettings,
  SiteContextWorkbench,
  SiteContext,
  NotificationItem,
  NotificationsResponse,
  ProvisionStep,
  ProvisionJob,
  IntegrationTestResult,
  SystemDiagnosticsCounts,
  SystemDiagnosticsDomain,
  SystemDiagnosticsDuplicateCode,
  SystemDiagnosticsDoctor,
  SystemDiagnostics,
  DraftLintIssue,
  DraftLintResult,
  DraftPairWithLint,
  EndpointKind,
  PageItemWithMeta,
  CreatePageInput,
  UpdatePageInput,
  ClonePageInput,
  ConfirmAllMilestonesResult,
  WorkOrderStatus,
  WorkOrderLane,
  WorkOrderPhase,
  WorkOrderTaskStatus,
  WorkOrderBaselineTask,
  WorkOrderScope,
  WorkOrderOutputItem,
  WorkOrderPipeline,
  WorkOrderProgress,
  WorkOrderItem,
  CreateWorkOrderInput,
  UpdateWorkOrderPatch,
  WorkOrderAttachmentItem,
  WorkOrderCommentItem,
  AnnotationCategory,
  AnnotationCommentItem,
  AnnotationItem,
  CreateAnnotationInput,
  GuestLinkItem,
  CreateGuestLinkInput,
  ContractPathSummary,
  ContractAlignmentResult,
  ContractDiffResult,
  ContractAckItem,
  ApiContractItem,
  PublishContractInput,
  CreateContractInput,
  UpdateContractPatch,
  DevIssueTrack,
  DevIssueCategory,
  DevIssueStatus,
  DevIssueItem,
  CreateDevIssueInput,
  AuthUser,
  AuthMeResponse,
  ProjectMemberRole,
  MemberScopeType,
  ProjectMemberItem,
  CreateProjectMemberInput,
  UpdateProjectMemberPatch,
  PrototypeTemplateItem,
  EndpointDesignTokens,
  EndpointStyleKitItem,
  ProjectStyleKitResponse,
  ProjectSpecItem,
  CreateProjectSpecInput,
  UpdateProjectSpecPatch,
  DevTokenTrack,
  DevTokenItem,
  CreateDevTokenInput,
  KnowledgeRuleItem,
  CreateKnowledgeRuleInput,
  UpdateKnowledgeRulePatch,
  IntegrationItem,
  SaveIntegrationInput,
  AuditLogItem,
  PromptTemplateItem,
  CreatePromptTemplateInput,
  UpdatePromptTemplatePatch,
  WorkOrderBriefResult,
  ReviewSnapshotStatus,
  ReviewSnapshotDiffSummary,
  ReviewSnapshotItem,
  ReviewVerdictValue,
  ReviewVerdictItem,
  ChangelogSuggestionItem,
  ChangelogSuggestionResult,
  RequirementConsistencyIssue,
  RequirementConsistencyPageLint,
  RequirementConsistencyResult,
  RescopeWorkOrderInput,
  BatchAcceptWorkOrdersInput,
  BatchAcceptWorkOrdersResult,
  RuleVersionItem,
  WorkOrderLessonStatus,
  WorkOrderLessonItem,
  CreateWorkOrderLessonInput,
  PageLinkType,
  PageLinkOrigin,
  PageGraphNode,
  PageGraphEdge,
  PageGraphBrokenLink,
  PageGraphHealth,
  MenuTreePageSummary,
  MenuTreeNode,
  EndpointMenuTree,
  PageGraphResponse,
  CreatePageLinkInput,
  PageLinkItem,
  PageLineageVersion,
  PageLineageUpstreamLink,
  PageLineageDownstreamLink,
  PageLineageResponse,
  MenuPathsResponse,
} from './api-types';

export interface ProjectVersionItem {
  id: string;
  projectId: string;
  code: string;
  title: string;
  status: string;
  notes: string;
  plannedDate?: string | null;
  launchedDate?: string | null;
  sortOrder?: number;
  requirementIds: string[];
  createdAt?: string;
  updatedAt?: string;
}

import type {
  ConfirmAllResponse,
  RequirementConsistencyResponse,
  SearchResponse,
  TodoItemKind,
  TodosApiResponse,
  DraftResponse,
  DraftRestoreResponse,
  DraftSaveResponse,
  EndpointCreateResponse,
  EndpointsListResponse,
  EndpointUpdateResponse,
  MenuPathsListResponse,
  MilestoneResponse,
  MilestonesListResponse,
  OkIdResponse,
  OkResponse,
  PageCloneResponse,
  PageLinkCreateResponse,
  PageResponse,
  PagesListResponse,
  ProjectPagesResponse,
  ProjectDeleteResponse,
  ProjectMemberResponse,
  ProjectMembersListResponse,
  ProjectResponse,
  ProjectRestoreResponse,
  ProjectSpecResponse,
  ProjectSpecsListResponse,
  ProjectsListResponse,
  ProjectVersionDeleteResponse,
  ProjectVersionResponse,
  ProjectVersionsListResponse,
  RequirementPageRefCreateResponse,
  RequirementPageRefItem,
  RequirementPageRefsResponse,
  RequirementResponse,
  RequirementsListResponse,
  MetricsResponse,
  StatusMigrateResponse,
  StatusRenameResponse,
  StatusUsageResponse,
  TwoFactorSetupResponse,
  TwoFactorStatusResponse,
  WorkbenchUser,
  WorkbenchUserResponse,
  WorkbenchUserRole,
  WorkbenchUsersResponse,
} from '@persim/shared';
export type { WorkbenchUser, WorkbenchUserRole } from '@persim/shared';

export const api = {
  ...systemOpsApi,
  ...knowledgePromptsApi,
  ...uiLibraryApi,
  ...workOrdersCollabApi,

  // Projects
  async listProjects(): Promise<ProjectSummary[]> {
    const data = await requestJson<ProjectsListResponse>('/api/projects');
    return data.projects;
  },

  async createProject(input: {
    name: string;
    company?: string;
    summary?: string;
    brandColor?: string;
    publicDomain?: string | null;
    timeZone?: string;
  }): Promise<ProjectSummary> {
    return requestJson<ProjectResponse>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async updateProject(
    projectId: string,
    patch: Partial<
      Pick<
        ProjectSummary,
        'name' | 'company' | 'summary' | 'brandColor' | 'logoUrl' | 'publicDomain' | 'requirementCodePrefix' | 'timeZone' | 'status'
      >
    >
  ): Promise<ProjectSummary> {
    return requestJson<ProjectResponse>(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async deleteProject(id: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<ProjectDeleteResponse>(
      `/api/projects/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    return { ok: true, id: data.id };
  },

  async listTrashedProjects(): Promise<TrashedProjectSummary[]> {
    const data = await requestJson<ProjectsListResponse>('/api/projects/trash');
    return data.projects;
  },

  async restoreProject(id: string): Promise<ProjectSummary> {
    const data = await requestJson<ProjectRestoreResponse>(
      `/api/projects/${encodeURIComponent(id)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return data.project;
  },

  async purgeProject(id: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<ProjectDeleteResponse>(
      `/api/projects/${encodeURIComponent(id)}/purge`,
      { method: 'DELETE' }
    );
    return { ok: true, id: data.id };
  },

  // Endpoints
  async listEndpoints(projectId: string): Promise<EndpointItem[]> {
    const data = await requestJson<EndpointsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints`
    );
    return data.endpoints;
  },

  async createEndpoint(
    projectId: string,
    input: {
      code?: string;
      name: string;
      kind: EndpointKind;
      codePrefix?: string;
      viewportWidth?: number;
      viewportHeight?: number;
      deviceFrame?: EndpointDeviceFrame;
      logoUrl?: string | null;
      brandColor?: string;
      techStack?: string;
      templateId?: string | null;
      description?: string;
      targetUsers?: string[];
      supportedFeatures?: string;
      navigationNotes?: string;
    }
  ): Promise<EndpointItem> {
    return requestJson<EndpointCreateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },

  async updateEndpoint(
    projectId: string,
    epId: string,
    patch: Partial<
      Omit<
        Pick<
          EndpointItem,
          | 'code'
          | 'name'
          | 'kind'
          | 'codePrefix'
          | 'viewportWidth'
          | 'viewportHeight'
          | 'deviceFrame'
          | 'logoUrl'
          | 'brandColor'
          | 'techStack'
          | 'templateId'
          | 'description'
          | 'targetUsers'
          | 'supportedFeatures'
          | 'navigationNotes'
          | 'status'
        >,
        'kind'
      > & {
        kind?: EndpointKind;
      }
    >
  ): Promise<EndpointItem> {
    const data = await requestJson<EndpointUpdateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(epId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.endpoint;
  },

  async deleteEndpoint(projectId: string, epId: string, options?: { withUiLibrary?: boolean }): Promise<{ ok: boolean }> {
    await requestJson<OkResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(epId)}${options?.withUiLibrary ? '?withUiLibrary=1' : ''}`,
      { method: 'DELETE' }
    );
    return { ok: true };
  },

  // Requirements
  async listRequirements(projectId: string): Promise<RequirementItem[]> {
    const data = await requestJson<RequirementsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/requirements`
    );
    return data.requirements;
  },

  async createRequirement(
    projectId: string,
    input: {
      title: string;
      summary?: string;
      endpointId?: string | null;
      endpointIds?: string[];
      priority?: 'p0' | 'p1' | 'p2' | string;
      docMode?: 'prd' | 'quick_spec';
      status?: RequirementStatus;
      reviewStatus?: string;
      jtbdJson?: string | null;
      pinned?: boolean;
      initialPrdMarkdown?: string;
    }
  ): Promise<RequirementItem> {
    return requestJson<RequirementResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/requirements`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },

  async updateRequirement(
    requirementId: string,
    patch: Partial<
      Pick<
        RequirementItem,
        'title' | 'summary' | 'jtbdJson' | 'status' | 'reviewStatus' | 'priority' | 'docMode' | 'endpointId' | 'endpointIds' | 'pinned'
      >
    > & { expectedUpdatedAt?: string }
  ): Promise<RequirementItem> {
    return requestJson<RequirementResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  async deleteRequirement(requirementId: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<OkIdResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}`,
      { method: 'DELETE' }
    );
    return { ok: data.ok, id: data.id };
  },

  // v2.7.14: requirement / page trash
  async getRequirementDeleteImpact(requirementId: string): Promise<TrashDeleteImpact> {
    const data = await requestJson<TrashDeleteImpactResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/delete-impact`
    );
    return data.impact;
  },

  async getPageDeleteImpact(pageId: string): Promise<TrashDeleteImpact> {
    const data = await requestJson<TrashDeleteImpactResponse>(
      `/api/pages/${encodeURIComponent(pageId)}/delete-impact`
    );
    return data.impact;
  },

  async listProjectTrash(projectId: string): Promise<ProjectTrashResponse> {
    return requestJson<ProjectTrashResponse>(`/api/projects/${encodeURIComponent(projectId)}/trash`);
  },

  async restoreTrashItem(kind: 'requirement' | 'page', id: string): Promise<TrashRestoreResponse> {
    const base = kind === 'requirement' ? '/api/requirements/' : '/api/pages/';
    return requestJson<TrashRestoreResponse>(`${base}${encodeURIComponent(id)}/restore`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async purgeTrashItem(kind: 'requirement' | 'page', id: string): Promise<{ ok: boolean; id?: string }> {
    const base = kind === 'requirement' ? '/api/requirements/' : '/api/pages/';
    const data = await requestJson<OkIdResponse>(`${base}${encodeURIComponent(id)}/purge`, { method: 'DELETE' });
    return { ok: data.ok, id: data.id };
  },

  // Pages (Prototypes)
  async listProjectPages(projectId: string): Promise<ProjectPagesResponse['pages']> {
    const { pages } = await requestJson<ProjectPagesResponse>(`/api/projects/${encodeURIComponent(projectId)}/pages`);
    return pages;
  },

  async listPages(requirementId: string): Promise<PageItemWithMeta[]> {
    const data = await requestJson<PagesListResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/pages`
    );
    return data.pages;
  },

  async createPage(requirementId: string, input: CreatePageInput): Promise<PageItemWithMeta> {
    return requestJson<PageResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/pages`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },

  async updatePage(pageId: string, patch: UpdatePageInput): Promise<PageItemWithMeta> {
    return requestJson<PageResponse>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async clonePage(reqId: string, input: ClonePageInput): Promise<PageItemWithMeta> {
    const data = await requestJson<PageCloneResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/pages/clone`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.page;
  },

  async deletePage(pageId: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<OkIdResponse>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: 'DELETE',
    });
    return { ok: data.ok, id: data.id };
  },

  async listRequirementPageRefs(reqId: string): Promise<RequirementPageRefItem[]> {
    const data = await requestJson<RequirementPageRefsResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/page-refs`
    );
    return data.refs;
  },

  async addRequirementPageRef(
    reqId: string,
    input: { pageId: string; role?: 'context' | 'reference'; note?: string; sortOrder?: number }
  ): Promise<{ id: string }> {
    const data = await requestJson<RequirementPageRefCreateResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/page-refs`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return { id: data.ref.id };
  },

  async deleteRequirementPageRef(reqId: string, refId: string): Promise<{ ok: boolean }> {
    await requestJson<OkIdResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/page-refs/${encodeURIComponent(refId)}`,
      { method: 'DELETE' }
    );
    return { ok: true };
  },

  // Page Graph, Page Links, Lineage & Menu Blueprint
  async getPageGraph(
    projectId: string,
    opts?: { endpointId?: string; requirementId?: string; published?: boolean }
  ): Promise<PageGraphResponse> {
    // v2.15: `published` reads the active review snapshot; default is the working drafts.
    const qs = new URLSearchParams({ source: opts?.published ? 'published' : 'live' });
    if (opts?.endpointId) qs.set('endpointId', opts.endpointId);
    if (opts?.requirementId) qs.set('requirementId', opts.requirementId);
    return requestJson<PageGraphResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-graph?${qs}`
    );
  },

  async deletePageFlowRule(projectId: string, ruleId: string, displayed: ReadonlyArray<Pick<PageFlowRule, 'id' | 'parentRuleId' | 'updatedAt'>>) {
    const children = new Map<string, string[]>();
    for (const rule of displayed) {
      if (!rule.parentRuleId) continue;
      const siblings = children.get(rule.parentRuleId);
      if (siblings) siblings.push(rule.id);
      else children.set(rule.parentRuleId, [rule.id]);
    }
    const visited = new Set([ruleId]);
    for (const id of visited) {
      for (const child of children.get(id) ?? []) visited.add(child);
    }
    // Versions of every rule the reader saw (root + branches); the server refuses if any changed.
    const expectedVersions = Object.fromEntries(
      [...visited].map(id => [id, displayed.find(r => r.id === id)?.updatedAt ?? ''])
    );
    visited.delete(ruleId);
    return requestJson<{ affectedRuleIds: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/flow-rules/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE', body: JSON.stringify({ expectedDescendantIds: [...visited], expectedVersions }) }
    );
  },

  async createPageLink(projectId: string, input: CreatePageLinkInput): Promise<PageLinkItem> {
    const data = await requestJson<PageLinkCreateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-links`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.link;
  },

  async deletePageLink(linkId: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<OkIdResponse>(`/api/page-links/${encodeURIComponent(linkId)}`, {
      method: 'DELETE',
    });
    return { ok: data.ok, id: data.id };
  },

  async getPageLineage(pageId: string): Promise<PageLineageResponse> {
    return requestJson<PageLineageResponse>(`/api/pages/${encodeURIComponent(pageId)}/lineage?source=live`);
  },

  async getMenuPaths(projectId: string): Promise<MenuPathsResponse> {
    return requestJson<MenuPathsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/menu-paths`
    );
  },

  menuBlueprintUrl(projectId: string, format: 'json' | 'markdown' = 'markdown', publishedVersionId: string | null = null): string {
    // v2.15: the export follows the version on screen — drafts, or the displayed snapshot ID.
    const qs = new URLSearchParams({ format, source: publishedVersionId ? 'published' : 'live' });
    if (publishedVersionId) qs.set('versionId', publishedVersionId);
    return `/api/projects/${encodeURIComponent(projectId)}/menu-blueprint?${qs}`;
  },

  /** v2.17: reads the export first; a refused export (e.g. 409 when the published version changed) throws ApiError. */
  async fetchMenuBlueprint(projectId: string, format: 'json' | 'markdown', publishedVersionId: string | null): Promise<string> {
    const res = await fetch(this.menuBlueprintUrl(projectId, format, publishedVersionId), { credentials: 'include' });
    const text = await res.text();
    if (!res.ok) {
      let message = `导出失败 (${res.status})`;
      try {
        const data = JSON.parse(text) as { error?: unknown };
        if (data && typeof data.error === 'string' && data.error) message = data.error;
      } catch {
        // not JSON: keep the generic message
      }
      throw new ApiError(message, res.status);
    }
    return text;
  },

  // Two-Slot Drafts
  async getDraft(entityType: DraftEntityType, entityId: string): Promise<DraftPair> {
    return requestJson<DraftResponse>(`/api/drafts/${entityType}/${encodeURIComponent(entityId)}`);
  },

  async saveDraft(
    entityType: DraftEntityType,
    entityId: string,
    input: {
      content: string;
      note?: string;
      updatedBy?: string;
      expectedRevision: string | null;
    }
  ): Promise<DraftPairWithLint> {
    const { grade: _grade, lint, ...draft } = await requestJson<DraftSaveResponse>(
      `/api/drafts/${entityType}/${encodeURIComponent(entityId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      }
    );
    return { ...draft, lint };
  },

  async restorePreviousDraft(
    entityType: DraftEntityType,
    entityId: string,
    expectedRevision: string | null
  ): Promise<DraftPair> {
    return requestJson<DraftRestoreResponse>(
      `/api/drafts/${entityType}/${encodeURIComponent(entityId)}/restore-previous`,
      { method: 'POST', body: JSON.stringify({ expectedRevision }) }
    );
  },

  // Confirmed Immutable Milestones
  async listMilestones(
    entityType: 'requirement_prd' | 'page_html' | 'review_snapshot',
    entityId: string
  ): Promise<MilestoneItem[]> {
    const params = new URLSearchParams({ entityType, entityId });
    const data = await requestJson<MilestonesListResponse>(`/api/milestones?${params.toString()}`);
    return data.milestones;
  },

  async confirmMilestone(input: {
    projectId: string;
    entityType: 'requirement_prd' | 'page_html' | 'review_snapshot';
    entityId: string;
    label?: string;
    note?: string;
    confirmedBy?: string;
    expectedRevision?: string | null;
  }): Promise<MilestoneItem> {
    return requestJson<MilestoneResponse>('/api/milestones', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  previewRequirementMilestones(requirementId: string) {
    return requestJson<{ checklist: import('@persim/shared').FinalizationItem[] }>(
      `/api/requirements/${encodeURIComponent(requirementId)}/confirm-all/preview`
    );
  },

  async confirmAllRequirementMilestones(
    requirementId: string,
    summaryNote?: string,
    checklist?: import('@persim/shared').FinalizationItem[] | {
      requirement?: string | null;
      pages?: Record<string, string | null>;
    }
  ): Promise<ConfirmAllMilestonesResult> {
    const data = await requestJson<ConfirmAllResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/confirm-all`,
      {
        method: 'POST',
        body: JSON.stringify({ summaryNote, checklist }),
      }
    );
    return {
      ok: data.ok,
      confirmedCount: data.confirmedCount,
      skippedCount: data.skippedCount,
      publicDomain: data.publicDomain?.trim() || null,
    };
  },

  // Global Search
  async search(
    query: string,
    options?: string | { kind?: string; projectId?: string }
  ): Promise<GlobalSearchResult> {
    const opts = typeof options === 'string' ? { projectId: options } : (options ?? {});
    const qs = new URLSearchParams({ q: query });
    if (opts.kind && opts.kind !== 'all') qs.set('kind', opts.kind);
    if (opts.projectId) qs.set('projectId', opts.projectId);
    const data = await requestJson<SearchResponse>(`/api/search?${qs.toString()}`);
    return {
      query: data.query,
      // Search hits carry a subset of the project / requirement fields (no counts, drafts…);
      // the palette only reads the fields the server sends and guards the optional counts.
      projects: data.projects as unknown as ProjectSummary[],
      requirements: data.requirements as unknown as (RequirementItem & { projectName?: string })[],
      pages: data.pages,
      milestones: data.milestones,
      workOrders: data.workOrders,
      devIssues: data.devIssues,
      prompts: data.prompts,
      knowledge: data.knowledge ?? [],
      fields: data.fields,
      contracts: data.contracts,
    };
  },

  // Decision Inbox / Todos
  async getTodos(projectId?: string, page?: { limit: number; cursor?: string; kind?: TodoItemKind }): Promise<TodosResponse> {
    const qs = new URLSearchParams();
    if (projectId) qs.set('projectId', projectId);
    if (page) {
      qs.set('limit', String(page.limit));
      if (page.cursor) qs.set('cursor', page.cursor);
      if (page.kind) qs.set('kind', page.kind);
    }
    const url = qs.toString() ? `/api/todos?${qs.toString()}` : '/api/todos';
    const raw = await requestJson<TodosApiResponse>(url);
    const kindOf = (kind: TodoItemKind): TodoInboxKind =>
      kind === 'open_annotation' ? 'annotation' : kind === 'open_dev_issue' ? 'dev_issue' : kind;
    const items: TodoInboxItem[] = raw.items.map(row => {
      const kind = kindOf(row.kind);
      return {
        id: row.id,
        kind,
        type: kind,
        projectId: row.projectId,
        projectName: row.projectName,
        title: row.title,
        subtitle: row.subtitle,
        priority: row.priority,
        targetTab: row.targetTab,
        targetId: row.targetId,
        requirementId: row.requirementId ?? null,
        workOrderId: row.workOrderId ?? null,
        pageId: row.pageId ?? null,
        createdAt: row.createdAt,
      };
    });
    const summary: TodosSummary = {
      total: raw.summary.total,
      workOrderReview: raw.summary.workOrderReview,
      workOrderScope: raw.summary.workOrderScope,
      annotations: raw.summary.openAnnotations,
      devIssues: raw.summary.openDevIssues,
      ownerDecisions:raw.summary.ownerDecisions,
      outcomeReviews: raw.summary.outcomeReviews,
      openVerdicts: raw.summary.openVerdicts,
    };
    return { items, total: summary.total, summary, nextCursor: raw.nextCursor };
  },

  // Project Members, Notifications Rules, Style Kit & Specs
  async listProjectMembers(projectId: string): Promise<ProjectMemberItem[]> {
    const data = await requestJson<ProjectMembersListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/members`
    );
    return data.members;
  },

  async sendReleaseNotify(
    projectId: string,
    input: {
      title: string;
      body?: string;
      type?: string;
      entityType?: string;
      entityId?: string | null;
      memberIds?: string[];
      /** The saved release log: the server reads its text and every linked target from it. */
      releaseLogId?: string;
    }
  ): Promise<{ ok: boolean; notifiedCount: number }> {
    return requestJson<{ ok: boolean; notifiedCount: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/release-notify`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },

  async getProjectNotificationRules(projectId: string): Promise<{
    rules: {
      options: {
        excludeActor: boolean;
        enableStatusNotify: boolean;
        enableDocUpdateNotify: boolean;
        enableAnnotationNotify: boolean;
      };
      statusRules: Record<string, ProjectMemberRole[]>;
      eventRules: Record<string, ProjectMemberRole[]>;
    };
  }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/notification-rules`);
  },

  async saveProjectNotificationRules(
    projectId: string,
    payload: { rules?: unknown; reset?: boolean }
  ): Promise<{
    ok: boolean;
    rules: {
      options: {
        excludeActor: boolean;
        enableStatusNotify: boolean;
        enableDocUpdateNotify: boolean;
        enableAnnotationNotify: boolean;
      };
      statusRules: Record<string, ProjectMemberRole[]>;
      eventRules: Record<string, ProjectMemberRole[]>;
    };
  }> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/notification-rules`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async getProjectStyleKit(projectId: string): Promise<ProjectStyleKitResponse> {
    return requestJson<ProjectStyleKitResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/style-kit`
    );
  },

  async saveEndpointStyleKit(
    projectId: string,
    endpointId: string,
    payload: {
      presetKey?: string;
      tokens: Record<string, unknown>;
      manualKeys?: string[];
      customCss?: string;
      componentNotes?: string;
    }
  ): Promise<{
    ok: boolean;
    styleKit: EndpointStyleKitItem['styleKit'];
    compiledCss: string;
    mcpGuide: string;
  }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/style-kit`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  async createProjectMember(
    projectId: string,
    input: CreateProjectMemberInput
  ): Promise<ProjectMemberItem> {
    const data = await requestJson<ProjectMemberResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/members`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.member;
  },

  async updateProjectMember(
    projectId: string,
    memberId: string,
    patch: UpdateProjectMemberPatch
  ): Promise<ProjectMemberItem> {
    const data = await requestJson<ProjectMemberResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.member;
  },

  async deleteProjectMember(projectId: string, memberId: string): Promise<{ ok: boolean }> {
    await requestJson<OkResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(memberId)}`,
      { method: 'DELETE' }
    );
    return { ok: true };
  },

  async listProjectSpecs(projectId: string, kind?: string): Promise<ProjectSpecItem[]> {
    const qs = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const data = await requestJson<ProjectSpecsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/specs${qs}`
    );
    return data.specs.map(normalizeSpecItem);
  },

  async createProjectSpec(
    projectId: string,
    input: CreateProjectSpecInput
  ): Promise<ProjectSpecItem> {
    const payload = {
      kind: input.kind,
      key: input.key,
      label: input.label,
      value: input.value ?? safeParseJsonObject(input.valueJson),
      valueJson: input.valueJson ?? JSON.stringify(input.value ?? {}),
    };
    const data = await requestJson<ProjectSpecResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/specs`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return normalizeSpecItem(data.spec);
  },

  async updateProjectSpec(
    projectId: string,
    specId: string,
    patch: UpdateProjectSpecPatch
  ): Promise<ProjectSpecItem> {
    const payload: Record<string, unknown> = { ...patch };
    if (patch.value && !patch.valueJson) {
      payload.valueJson = JSON.stringify(patch.value);
    }
    const data = await requestJson<ProjectSpecResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/specs/${encodeURIComponent(specId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
    return normalizeSpecItem(data.spec);
  },

  async deleteProjectSpec(projectId: string, specId: string): Promise<{ ok: boolean }> {
    await requestJson<OkResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/specs/${encodeURIComponent(specId)}`,
      { method: 'DELETE' }
    );
    return { ok: true };
  },

  // Project Status & Visual Style Configs
  async getProjectStatusConfigs(projectId: string): Promise<{
    statusConfigs: ProjectStatusConfigs;
    defaults: ProjectStatusConfigs;
  }> {
    return requestJson<{
      statusConfigs: ProjectStatusConfigs;
      defaults: ProjectStatusConfigs;
    }>(`/api/projects/${encodeURIComponent(projectId)}/status-configs`);
  },

  async saveProjectStatusConfigs(
    projectId: string,
    partialConfigs: {
      version?: StatusItemConfig[] | null;
      requirement?: StatusItemConfig[] | null;
      page?: StatusItemConfig[] | null;
    }
  ): Promise<{ statusConfigs: ProjectStatusConfigs }> {
    return requestJson<{ statusConfigs: ProjectStatusConfigs }>(
      `/api/projects/${encodeURIComponent(projectId)}/status-configs`,
      {
        method: 'PUT',
        body: JSON.stringify(partialConfigs),
      }
    );
  },

  async renameProjectStatus(
    projectId: string,
    input: { kind: 'version' | 'requirement' | 'page'; from: string; to: string; label?: string }
  ): Promise<StatusRenameResponse> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/status-configs/rename`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  // Workbench accounts (v2.7.6, admin only)
  async listWorkbenchUsers(): Promise<WorkbenchUsersResponse> {
    return requestJson('/api/workbench-users');
  },

  async createWorkbenchUser(input: {
    username: string;
    displayName?: string;
    role: WorkbenchUserRole;
    password: string;
    projectScopeMode?: WorkbenchUser['projectScopeMode'];
    projectIds?: string[];
  }): Promise<WorkbenchUserResponse> {
    return requestJson('/api/workbench-users', { method: 'POST', body: JSON.stringify(input) });
  },

  async updateWorkbenchUser(
    id: string,
    patch: {
      displayName?: string;
      role?: WorkbenchUserRole;
      disabled?: boolean;
      password?: string;
      projectScopeMode?: WorkbenchUser['projectScopeMode'];
      projectIds?: string[];
      resetTwoFactor?: boolean;
    }
  ): Promise<WorkbenchUserResponse> {
    return requestJson(`/api/workbench-users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  // Two-step verification for the signed-in workbench user (v2.7.10)
  async getTwoFactorStatus(): Promise<TwoFactorStatusResponse> {
    return requestJson('/api/auth/2fa');
  },

  async setupTwoFactor(): Promise<TwoFactorSetupResponse> {
    return requestJson('/api/auth/2fa/setup', { method: 'POST', body: '{}' });
  },

  async enableTwoFactor(code: string): Promise<{ ok: boolean; enabled: boolean }> {
    return requestJson('/api/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ code }) });
  },

  async disableTwoFactor(input: { code: string; password: string }): Promise<{ ok: boolean; enabled: boolean }> {
    return requestJson('/api/auth/2fa/disable', { method: 'POST', body: JSON.stringify(input) });
  },

  async getMetrics(): Promise<MetricsResponse> {
    return requestJson('/api/metrics');
  },

  async deleteWorkbenchUser(id: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/workbench-users/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async getProjectStatusUsage(projectId: string): Promise<StatusUsageResponse> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/status-configs/usage`);
  },

  async migrateProjectStatus(
    projectId: string,
    input: { kind: 'version' | 'requirement' | 'page'; from: string; to: string }
  ): Promise<StatusMigrateResponse> {
    return requestJson(`/api/projects/${encodeURIComponent(projectId)}/status-configs/migrate`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async getProjectDictionaries(projectId: string): Promise<{
    dictionaries: ProjectDictionaries;
    defaults: ProjectDictionaries;
  }> {
    return requestJson<{
      dictionaries: ProjectDictionaries;
      defaults: ProjectDictionaries;
    }>(`/api/projects/${encodeURIComponent(projectId)}/dictionaries`);
  },

  async saveProjectDictionaries(
    projectId: string,
    partial: Partial<ProjectDictionaries>
  ): Promise<{ dictionaries: ProjectDictionaries }> {
    return requestJson<{ dictionaries: ProjectDictionaries }>(
      `/api/projects/${encodeURIComponent(projectId)}/dictionaries`,
      {
        method: 'PUT',
        body: JSON.stringify(partial),
      }
    );
  },

  // Project Launch Versions
  async listProjectVersions(projectId: string): Promise<ProjectVersionItem[]> {
    const data = await requestJson<ProjectVersionsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/versions`
    );
    return data.versions;
  },

  async createProjectVersion(
    projectId: string,
    input: {
      code: string;
      title: string;
      status?: string;
      notes?: string;
      plannedDate?: string | null;
      launchedDate?: string | null;
      requirementIds?: string[];
    }
  ): Promise<ProjectVersionItem> {
    const data = await requestJson<ProjectVersionResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/versions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.version;
  },

  async updateProjectVersion(
    projectId: string,
    versionId: string,
    patch: {
      code?: string;
      title?: string;
      status?: string;
      notes?: string;
      plannedDate?: string | null;
      launchedDate?: string | null;
      requirementIds?: string[];
    }
  ): Promise<ProjectVersionItem> {
    const data = await requestJson<ProjectVersionResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.version;
  },

  async deleteProjectVersion(
    projectId: string,
    versionId: string
  ): Promise<{ deleted: boolean }> {
    return requestJson<ProjectVersionDeleteResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`,
      { method: 'DELETE' }
    );
  },

  // Requirement Consistency Check
  async checkRequirementConsistency(requirementId: string): Promise<RequirementConsistencyResult> {
    const raw = await requestJson<RequirementConsistencyResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/consistency-check`
    );
    const { matchedTerms, missingInPrd, prdLint, pageLints } = raw;
    const issues: RequirementConsistencyIssue[] = [];
    for (const it of prdLint.issues) {
      issues.push({
        severity: it.severity,
        code: it.code,
        category: 'prd_lint',
        message: it.message,
        suggestion: it.suggestion,
      });
    }
    for (const pl of pageLints) {
      for (const it of pl.lint.issues) {
        issues.push({
          severity: it.severity,
          code: it.code,
          category: 'page_lint',
          message: it.message,
          pageId: pl.pageId,
          pageTitle: pl.title,
          suggestion: it.suggestion,
        });
      }
    }
    for (const term of missingInPrd) {
      issues.push({
        severity: 'warning',
        code: 'term_missing_in_prd',
        category: 'consistency',
        message: `原型页面出现字段/术语「${term}」，但在 PRD 正文中未提及`,
        suggestion: '建议在 PRD 的字段口径或核心流程中补充该术语定义，避免研产口径不一致。',
      });
    }
    const hasError = issues.some(i => i.severity === 'error');
    const ok = !hasError && missingInPrd.length === 0 && prdLint.passed;
    return {
      requirementId: raw.requirementId,
      requirementCode: raw.requirementCode,
      requirementTitle: raw.requirementTitle,
      pageCount: raw.pageCount,
      matchedTerms,
      missingInPrd,
      prdLint,
      pageLints,
      ok,
      score: undefined,
      status: ok ? 'consistent' : hasError ? 'mismatch' : 'warning',
      checkedPages: raw.pageCount,
      issues,
      summary: undefined,
      checkedAt: new Date().toISOString(),
    };
  },
};
