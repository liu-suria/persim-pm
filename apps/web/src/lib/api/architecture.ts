import type {
  ActorRestriction,
  AdrAffectedScope,
  AdrRejectedAlternative,
  ArchitectureComplianceResult,
  ArchitectureImpactKind,
  ArchitectureImpactResponse,
  ArchitectureSummaryResponse,
  DomainEntityField,
  DomainStateMachine,
  ProjectActorCapability,
  ProjectAdr,
  ProjectDomainEntity,
  StrategyDeliveryResponse,
} from '@persim/shared';
import { requestJson } from './client';

interface UpsertDomainEntityPayload {
  name: string;
  idPrefix: string;
  idPattern: string;
  idExample: string;
  deprecatedPrefixes?: string[];
  canonicalFields?: DomainEntityField[];
  stateMachine?: DomainStateMachine;
  endpointIds?: string[];
  expectedRevision: number;
}

interface UpsertProjectAdrPayload {
  title: string;
  context: string;
  decision: string;
  rejectedAlternatives?: AdrRejectedAlternative[];
  affectedScope?: AdrAffectedScope;
  expectedRevision: number;
}

interface AcceptProjectAdrPayload {
  expectedRevision: number;
  supersedes?: {
    id: string;
    expectedRevision: number;
  };
}

interface UpsertActorCapabilityPayload {
  actorName: string;
  allowedActions: string[];
  dataScope: 'own' | 'team' | 'project' | 'global' | string;
  restrictions?: ActorRestriction[];
  expectedRevision: number;
}

interface GetArchitectureBaseParams {
  key?: string;
  endpointId?: string;
  requirementId?: string;
  status?: string;
  cursor?: string;
  limit?: number;
}

interface ArchitectureApi {
  getArchitecture(
    projectId: string,
    params: GetArchitectureBaseParams & { section: 'entities' }
  ): Promise<{ projectId: string; section: 'entities'; items: ProjectDomainEntity[]; nextCursor: string | null }>;
  getArchitecture(
    projectId: string,
    params: GetArchitectureBaseParams & { section: 'adrs' }
  ): Promise<{ projectId: string; section: 'adrs'; items: ProjectAdr[]; nextCursor: string | null }>;
  getArchitecture(
    projectId: string,
    params: GetArchitectureBaseParams & { section: 'capabilities' }
  ): Promise<{ projectId: string; section: 'capabilities'; items: ProjectActorCapability[]; nextCursor: string | null }>;
  getArchitecture(
    projectId: string,
    params?: GetArchitectureBaseParams & { section?: 'summary' }
  ): Promise<ArchitectureSummaryResponse>;

  upsertEntity(
    projectId: string,
    entityKey: string,
    payload: UpsertDomainEntityPayload
  ): Promise<ProjectDomainEntity>;

  deleteEntity(
    projectId: string,
    entityKey: string,
    expectedRevision?: number
  ): Promise<{ deleted: boolean; entityKey: string }>;

  upsertAdr(
    projectId: string,
    adrId: string,
    payload: UpsertProjectAdrPayload
  ): Promise<ProjectAdr>;

  acceptAdr(
    projectId: string,
    adrId: string,
    payload: AcceptProjectAdrPayload
  ): Promise<{ adr: ProjectAdr; supersededAdr: ProjectAdr | null }>;

  upsertCapability(
    projectId: string,
    endpointId: string,
    actorKey: string,
    payload: UpsertActorCapabilityPayload
  ): Promise<ProjectActorCapability>;

  deleteCapability(
    projectId: string,
    endpointId: string,
    actorKey: string,
    expectedRevision?: number
  ): Promise<{ deleted: boolean; endpointId: string; actorKey: string }>;

  checkImpact(
    projectId: string,
    params: { kind: ArchitectureImpactKind | string; key: string; endpointId?: string; member?: string }
  ): Promise<ArchitectureImpactResponse>;

  getStrategyDelivery(
    projectId: string,
    params?: { kpiId?: string }
  ): Promise<StrategyDeliveryResponse>;

  checkCompliance(
    projectId: string,
    params?: { requirementId?: string; pageId?: string }
  ): Promise<ArchitectureComplianceResult>;
}

function getArchitectureImpl(
  projectId: string,
  params?: GetArchitectureBaseParams & { section?: 'summary' | 'entities' | 'adrs' | 'capabilities' }
): Promise<
  | ArchitectureSummaryResponse
  | { projectId: string; section: 'entities'; items: ProjectDomainEntity[]; nextCursor: string | null }
  | { projectId: string; section: 'adrs'; items: ProjectAdr[]; nextCursor: string | null }
  | { projectId: string; section: 'capabilities'; items: ProjectActorCapability[]; nextCursor: string | null }
> {
  const qs = new URLSearchParams();
  if (params?.section) qs.set('section', params.section);
  if (params?.key) qs.set('key', params.key);
  if (params?.endpointId) qs.set('endpointId', params.endpointId);
  if (params?.requirementId) qs.set('requirementId', params.requirementId);
  if (params?.status) qs.set('status', params.status);
  if (params?.cursor) qs.set('cursor', params.cursor);
  if (params?.limit !== undefined) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return requestJson(`/api/projects/${encodeURIComponent(projectId)}/architecture${query ? `?${query}` : ''}`);
}

export const architectureApi: ArchitectureApi = {
  getArchitecture: getArchitectureImpl as ArchitectureApi['getArchitecture'],

  upsertEntity(projectId, entityKey, payload) {
    return requestJson<ProjectDomainEntity>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/entities/${encodeURIComponent(entityKey)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteEntity(projectId, entityKey, expectedRevision) {
    const qs = expectedRevision !== undefined ? `?expectedRevision=${encodeURIComponent(String(expectedRevision))}` : '';
    return requestJson<{ deleted: boolean; entityKey: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/entities/${encodeURIComponent(entityKey)}${qs}`,
      { method: 'DELETE' }
    );
  },

  upsertAdr(projectId, adrId, payload) {
    return requestJson<ProjectAdr>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/adrs/${encodeURIComponent(adrId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  acceptAdr(projectId, adrId, payload) {
    return requestJson<{ adr: ProjectAdr; supersededAdr: ProjectAdr | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/adrs/${encodeURIComponent(adrId)}/accept`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  upsertCapability(projectId, endpointId, actorKey, payload) {
    return requestJson<ProjectActorCapability>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/capabilities/${encodeURIComponent(endpointId)}/${encodeURIComponent(actorKey)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteCapability(projectId, endpointId, actorKey, expectedRevision) {
    const qs = expectedRevision !== undefined ? `?expectedRevision=${encodeURIComponent(String(expectedRevision))}` : '';
    return requestJson<{ deleted: boolean; endpointId: string; actorKey: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/capabilities/${encodeURIComponent(endpointId)}/${encodeURIComponent(actorKey)}${qs}`,
      { method: 'DELETE' }
    );
  },

  checkImpact(projectId, params) {
    const qs = new URLSearchParams({ kind: params.kind, key: params.key });
    if (params.endpointId) qs.set('endpointId', params.endpointId);
    if (params.member) qs.set('member', params.member);
    return requestJson<ArchitectureImpactResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/impact?${qs.toString()}`
    );
  },

  getStrategyDelivery(projectId, params) {
    const qs = new URLSearchParams();
    if (params?.kpiId) qs.set('kpiId', params.kpiId);
    const query = qs.toString();
    return requestJson<StrategyDeliveryResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/delivery${query ? `?${query}` : ''}`
    );
  },

  checkCompliance(projectId, params) {
    const qs = new URLSearchParams();
    if (params?.requirementId) qs.set('requirementId', params.requirementId);
    if (params?.pageId) qs.set('pageId', params.pageId);
    const query = qs.toString();
    return requestJson<ArchitectureComplianceResult>(
      `/api/projects/${encodeURIComponent(projectId)}/architecture/compliance${query ? `?${query}` : ''}`
    );
  },
};
