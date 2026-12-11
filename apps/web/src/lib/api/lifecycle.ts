import { requestJson } from './client';

export interface ProjectCharter {
  projectId: string;
  vision: string;
  problemStatement: string;
  targetUsers: string;
  nonGoals: string;
  successSummary: string;
  businessObjectives?: string;
  businessValue?: string;
  marketOpportunity?: string;
  valueProposition?: string;
  risksAssumptions?: string;
  updatedBy: string;
  updatedAt: string | null;
}

export interface ProjectKpiItem {
  id: string;
  name: string;
  metricUnit: string;
  baselineValue: string;
  targetValue: string;
  currentValue: string;
  status: 'on_track' | 'at_risk' | 'achieved' | 'paused';
  owner: string;
  updatedAt: string;
}

export interface ProjectCompetitorItem {
  id: string;
  name: string;
  url: string;
  strengths: string;
  weaknesses: string;
  differentiation: string;
  updatedAt: string;
}

interface ProjectCharterResponse {
  charter: ProjectCharter;
  kpis: ProjectKpiItem[];
  competitors: ProjectCompetitorItem[];
}

interface AcceptanceItem {
  id: string;
  title: string;
  givenText: string;
  whenText: string;
  thenText: string;
  status: 'pending' | 'passed' | 'failed' | 'waived';
  verifiedBy: string;
  sortOrder: number;
  updatedAt: string;
}

export interface VersionRetrospective {
  id: string | null;
  versionId: string;
  summary: string;
  whatWentWell: string;
  whatToImprove: string;
  kpiResults: Array<{ kpiId: string; name: string; actualValue: string; met: boolean }>;
  followUpItems: Array<{
    key: string;
    title: string;
    promotedRequirementId?: string;
    promotedRuleId?: string;
  }>;
  updatedBy: string;
  updatedAt: string | null;
}

export const lifecycleApi = {
  getCharter(projectId: string) {
    return requestJson<ProjectCharterResponse>(`/api/projects/${encodeURIComponent(projectId)}/charter`);
  },
  updateCharter(
    projectId: string,
    patch: Partial<
      Pick<
        ProjectCharter,
        | 'vision'
        | 'problemStatement'
        | 'targetUsers'
        | 'nonGoals'
        | 'successSummary'
        | 'businessObjectives'
        | 'businessValue'
        | 'marketOpportunity'
        | 'valueProposition'
        | 'risksAssumptions'
      >
    >
  ) {
    return requestJson<{ ok: boolean; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/charter`,
      { method: 'PUT', body: JSON.stringify(patch) }
    );
  },
  createKpi(projectId: string, input: Partial<Omit<ProjectKpiItem, 'id' | 'updatedAt'>> & { name: string }) {
    return requestJson<{ id: string; name: string; status: string; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/kpis`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  updateKpi(projectId: string, kpiId: string, patch: Partial<Omit<ProjectKpiItem, 'id' | 'updatedAt'>>) {
    return requestJson<{ ok: boolean; id: string; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/kpis/${encodeURIComponent(kpiId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  },
  deleteKpi(projectId: string, kpiId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/kpis/${encodeURIComponent(kpiId)}`,
      { method: 'DELETE' }
    );
  },
  promoteToBacklog(
    projectId: string,
    input: {
      title: string;
      summary?: string;
      sourceType?: 'manual' | 'retrospective' | 'annotation' | 'dev_issue';
      sourceRefId?: string;
      riceReach?: number;
      riceImpact?: number;
      riceConfidence?: number;
      riceEffort?: number;
    }
  ) {
    return requestJson<{
      deduplicated: boolean;
      requirement: { id: string; code: string; title: string; status: string; rice_score: number };
    }>(`/api/projects/${encodeURIComponent(projectId)}/backlog/promote`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  listAcceptanceItems(projectId: string, reqId: string) {
    return requestJson<{ items: AcceptanceItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/requirements/${encodeURIComponent(reqId)}/acceptance-items`
    );
  },
  getRetrospective(projectId: string, versionId: string) {
    return requestJson<{ retrospective: VersionRetrospective }>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/retrospective`
    );
  },
  saveRetrospective(
    projectId: string,
    versionId: string,
    patch: Partial<VersionRetrospective> & { expectedUpdatedAt?: string }
  ) {
    return requestJson<{ ok: boolean; updatedAt: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/retrospective`,
      { method: 'PUT', body: JSON.stringify(patch) }
    );
  },
  promoteRetroFollowUp(
    projectId: string,
    versionId: string,
    input: { key: string; title: string; target?: 'backlog' | 'project_rule'; expectedUpdatedAt?: string }
  ) {
    return requestJson<{
      deduplicated: boolean;
      updatedAt?: string;
      requirement?: { id: string; code: string; title: string; status: string; rice_score: number };
      ruleId?: string;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/retrospective/promote-followup`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
};
