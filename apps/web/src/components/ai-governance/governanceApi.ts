import { requestJson } from '../../lib/api/client';
import type {
  AskFirstPolicyConfig,
  AskFirstPolicyResponse,
  CustomLintGuardItem,
  DialectRulebooksResponse,
  LintGuardDryRunResponse,
  LintGuardResponse,
  LintGuardsResponse,
  ModelPersonaDialect,
  ModelPersonaRecommendation,
  PageCopyBundleResponse,
  RiskFlagKey,
  RoutingPreviewResponse,
  WorkOrderGovernanceStateResponse,
} from '@persim/shared';

export type {
  DialectRulebookItem,
  RiskFlagVocabItem,
} from '@persim/shared';
export type WorkOrderGovernanceState = WorkOrderGovernanceStateResponse;
export type PageCopyBundle = PageCopyBundleResponse;

// v2.7.12: use the shared client (structured ApiError, consistent headers) instead of a copy.
function govFetch<T>(url: string, init?: RequestInit): Promise<T> {
  return requestJson<T>(url, init);
}

export const governanceApi = {
  getWorkOrderState(workOrderId: string) {
    return govFetch<WorkOrderGovernanceStateResponse>(
      `/api/ai-governance/work-orders/${encodeURIComponent(workOrderId)}/state`
    );
  },

  patchWorkOrderState(
    workOrderId: string,
    patch: {
      modelPersona?: ModelPersonaDialect;
      riskFlags?: RiskFlagKey[];
      styleProbeMode?: boolean;
      selectedStyleEntry?: string;
      circuitBreakerAction?: 'force_pass_with_todo' | 'final_locked_rework' | 'switch_persona';
      circuitBreakerNote?: string;
      siblingUpdates?: Array<{
        id: string;
        status: 'pending' | 'checked' | 'not_applicable';
        note?: string;
      }>;
    }
  ) {
    return govFetch<{ ok: boolean }>(
      `/api/ai-governance/work-orders/${encodeURIComponent(workOrderId)}/state`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  getWorkOrderBriefByDialect(workOrderId: string, dialect: ModelPersonaDialect) {
    return govFetch<{
      workOrderId: string;
      projectId: string;
      relayPrompt: string;
      fullBrief: string;
      brief: string;
      metadata: {
        matchedPromptSlugs: string[];
        openAnnotationCount: number;
        dialect?: ModelPersonaDialect;
        recommendation?: ModelPersonaRecommendation;
        guardSlimmedRuleCount?: number;
      };
    }>(
      `/api/work-orders/${encodeURIComponent(workOrderId)}/brief?dialect=${encodeURIComponent(dialect)}`
    );
  },

  getProjectPolicy(projectId: string) {
    return govFetch<AskFirstPolicyResponse>(
      `/api/ai-governance/projects/${encodeURIComponent(projectId)}/policy`
    );
  },

  saveProjectPolicy(projectId: string, policy: Partial<AskFirstPolicyConfig>) {
    return govFetch<AskFirstPolicyResponse>(
      `/api/ai-governance/projects/${encodeURIComponent(projectId)}/policy`,
      {
        method: 'PUT',
        body: JSON.stringify(policy),
      }
    );
  },

  getDialectRulebooks(projectId: string) {
    return govFetch<DialectRulebooksResponse>(
      `/api/ai-governance/projects/${encodeURIComponent(projectId)}/dialect-rulebooks`
    );
  },

  listLintGuards(projectId?: string) {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return govFetch<LintGuardsResponse>(`/api/ai-governance/lint-guards${qs}`);
  },

  createLintGuard(input: {
    projectId?: string | null;
    scope?: 'global' | 'project';
    code?: string;
    title: string;
    targetType?: 'page_html' | 'requirement_prd';
    endpointKind?: string;
    matchMode?: 'forbidden_regex' | 'required_regex';
    pattern: string;
    severity?: 'error' | 'warning';
    fixHint: string;
    linkedRuleId?: string | null;
    lessonId?: string | null;
    scanBaselineNow?: boolean;
  }) {
    return govFetch<LintGuardResponse>('/api/ai-governance/lint-guards', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  patchLintGuard(
    id: string,
    patch: {
      title?: string;
      pattern?: string;
      fixHint?: string;
      severity?: 'error' | 'warning';
      endpointKind?: string;
      matchMode?: 'forbidden_regex' | 'required_regex';
      linkedRuleId?: string | null;
      lessonId?: string | null;
      enabled?: boolean;
    }
  ) {
    return govFetch<LintGuardResponse>(
      `/api/ai-governance/lint-guards/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  scanGuardBaseline(id: string, projectId?: string) {
    return govFetch<{ guard: CustomLintGuardItem; scannedCount: number; exemptCount: number }>(`/api/ai-governance/lint-guards/${encodeURIComponent(id)}/scan-baseline`, {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    });
  },

  deleteLintGuard(id: string) {
    return govFetch<{ ok: boolean }>(`/api/ai-governance/lint-guards/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getPageCopyBundle(pageId: string) {
    return govFetch<PageCopyBundleResponse>(
      `/api/ai-governance/pages/${encodeURIComponent(pageId)}/copy-bundle`
    );
  },

  humanizePageCopy(pageId: string, payload: { tone?: 'concise' | 'friendly' } = {}) {
    return govFetch<{
      ok: boolean;
      model: string;
      replacements: Array<{ from: string; to: string }>;
      specMd: string;
      specMdSkipped?: boolean;
    }>(`/api/ai-governance/pages/${encodeURIComponent(pageId)}/humanize-copy`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  applyPageCopy(
    pageId: string,
    payload: { specMd?: string; replacements?: Array<{ from: string; to: string }> }
  ) {
    return govFetch<{ ok: boolean; replacedCount: number }>(
      `/api/ai-governance/pages/${encodeURIComponent(pageId)}/apply-copy`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  /** v2.7.11: recommend a model tier while a work order / requirement is still a draft. */
  routingPreview(
    projectId: string,
    input: { title?: string; goal?: string; workflowType?: string; riskFlags?: RiskFlagKey[]; styleProbeMode?: boolean }
  ) {
    return govFetch<RoutingPreviewResponse>(
      `/api/ai-governance/projects/${encodeURIComponent(projectId)}/routing-preview`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  /** v2.7.11: test-run an unsaved rule against the project's current drafts. */
  dryRunLintGuard(input: {
    projectId: string;
    pattern: string;
    matchMode: 'forbidden_regex' | 'required_regex';
    targetType: 'page_html' | 'requirement_prd';
    endpointKind?: string;
  }) {
    return govFetch<LintGuardDryRunResponse>('/api/ai-governance/lint-guards/dry-run', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};
