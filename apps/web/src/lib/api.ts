import type {
  ProjectDictionaries,
  ProjectStatusConfigs,
  ProjectSummary,
  RequirementItem,
  StatusItemConfig,
} from '@persim/shared';
import { normalizeSpecItem } from './api-normalizers';
import {
  safeParseJsonObject,
  type CreateProjectMemberInput,
  type CreateProjectSpecInput,
  type EndpointStyleKitItem,
  type GlobalSearchResult,
  type ProjectMemberItem,
  type ProjectMemberRole,
  type ProjectSpecItem,
  type ProjectStyleKitResponse,
  type RequirementConsistencyIssue,
  type RequirementConsistencyResult,
  type TodoInboxItem,
  type TodoInboxKind,
  type TodosResponse,
  type TodosSummary,
  type UpdateProjectMemberPatch,
  type UpdateProjectSpecPatch,
} from './api-types';
import { requestJson } from './api/client';
import { knowledgePromptsApi } from './api/knowledge-prompts';
import { uiLibraryApi } from './api/ui-library';
import { systemOpsApi, type DbBackupEntry, type DbHealthInfo, type DbMaintenanceResult } from './api/system-ops';
import { workOrdersCollabApi } from './api/work-orders-collab';
import type {
  RequirementConsistencyResponse,
  SearchResponse,
  TodoItemKind,
  TodosApiResponse,
  OkResponse,
  ProjectMemberResponse,
  ProjectMembersListResponse,
  ProjectSpecResponse,
  ProjectSpecsListResponse,
  ProjectVersionDeleteResponse,
  ProjectVersionResponse,
  ProjectVersionsListResponse,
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
import { projectCatalogApi } from './api/project-catalog';
import { requirementsPagesApi } from './api/requirements-pages';
import { draftsMilestonesApi } from './api/drafts-milestones';

function accountWriteReceipt(result: WorkbenchUserResponse, expectedId?: string): WorkbenchUserResponse {
  const user = result?.user;
  if (!user?.id || !Array.isArray(user.projectIds) || (expectedId && user.id !== expectedId)) {
    throw new Error('服务端未返回本次操作的账号信息。');
  }
  return result;
}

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

export type { WorkbenchUser, WorkbenchUserRole } from '@persim/shared';


export const api = {
  ...projectCatalogApi,
  ...requirementsPagesApi,
  ...draftsMilestonesApi,
  ...systemOpsApi,
  ...knowledgePromptsApi,
  ...uiLibraryApi,
  ...workOrdersCollabApi,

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
      rules: data.rules ?? [],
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
      useSavedAudience?: boolean;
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
      noticeMemberIds: input.noticeMemberIds,
      publicationRequestId: input.publicationRequestId,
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
    return accountWriteReceipt(await requestJson('/api/workbench-users', { method: 'POST', body: JSON.stringify(input) }));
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
    return accountWriteReceipt(await requestJson(`/api/workbench-users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }), id);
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
    const result = await requestJson<{ ok: boolean }>(`/api/workbench-users/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (result?.ok !== true) throw new Error('服务端未返回账号删除回执。');
    return result;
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
      syncDraftRequirements?: boolean;
    }
  ): Promise<ProjectVersionItem & { draftRequirementCodes?: string[] }> {
    const data = await requestJson<ProjectVersionResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return {
      ...data.version,
      ...(data.draftRequirementCodes ? { draftRequirementCodes: data.draftRequirementCodes } : {}),
    };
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
