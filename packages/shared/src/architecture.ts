export interface DomainEntityField {
  key: string;
  label?: string;
  type: string;
  required: boolean;
  enumValues?: string[];
  note?: string;
}

export interface DomainStateTransition {
  from: string;
  to: string;
  label?: string;
}

export interface DomainStateMachine {
  states: string[];
  transitions: DomainStateTransition[];
}

export interface ProjectDomainEntity {
  projectId: string;
  entityKey: string;
  name: string;
  idPrefix: string;
  idPattern: string;
  idExample: string;
  deprecatedPrefixes: string[];
  canonicalFields: DomainEntityField[];
  stateMachine: DomainStateMachine;
  endpointIds: string[];
  revision: number;
  updatedAt: string;
}

export type AdrStatus = 'proposed' | 'accepted' | 'superseded';

export interface AdrRejectedAlternative {
  option: string;
  reason: string;
}

export interface AdrScopeConstraint {
  entityKey?: string;
  field: string;
  op: 'eq' | 'neq' | 'in' | 'not_in';
  value: string | string[];
}

export interface AdrAffectedScope {
  entityKeys?: string[];
  endpointIds?: string[];
  requirementIds?: string[];
  constraints?: AdrScopeConstraint[];
}

export interface ProjectAdr {
  projectId: string;
  id: string;
  title: string;
  status: AdrStatus;
  context: string;
  decision: string;
  rejectedAlternatives: AdrRejectedAlternative[];
  affectedScope: AdrAffectedScope;
  supersededBy: string | null;
  revision: number;
  updatedAt: string;
}

export type ActorRestriction =
  | string
  | {
      kind: 'forbid_action' | 'max_scope' | 'note';
      value: string;
      note?: string;
    };

export interface ProjectActorCapability {
  projectId: string;
  endpointId: string;
  actorKey: string;
  actorName: string;
  allowedActions: string[];
  dataScope: 'own' | 'team' | 'project' | 'global' | string;
  restrictions: ActorRestriction[];
  revision: number;
  updatedAt: string;
}

export type ArchitectureSection = 'summary' | 'entities' | 'adrs' | 'capabilities';

export type ArchitectureImpactKind =
  | 'entity'
  | 'adr'
  | 'capability'
  | 'endpoint'
  | 'kpi'
  | 'requirement'
  | 'page'
  | 'contract'
  | 'rule'
  | 'workOrder';

export interface ArchitectureImpactHit {
  kind: string;
  id: string;
  code?: string;
  title?: string;
  field: string;
  locator: string;
  matchReason: string;
}

export type ArchitectureFindingCode =
  | 'deprecated_id_prefix'
  | 'undocumented_state'
  | 'illegal_state_transition'
  | 'adr_contradiction'
  | 'superseded_adr_adopted'
  | 'actor_forbidden_action'
  | 'actor_scope_exceeded'
  | 'strategy_gap';

export interface ArchitectureFinding {
  code: ArchitectureFindingCode;
  severity: 'error' | 'warning';
  sourceKind: string;
  sourceId: string;
  sourceTitle?: string;
  expected: string;
  observed: string;
  remediation: string;
}

export interface ArchitectureComplianceResult {
  findings: ArchitectureFinding[];
  errorCount: number;
  warningCount: number;
  policyDigest: string;
}

export interface ArchitectureSummaryResponse {
  projectId: string;
  section: 'summary';
  entities: Array<{
    entityKey: string;
    name: string;
    idPrefix: string;
    idExample: string;
    deprecatedPrefixes: string[];
    stateCount: number;
    endpointIds: string[];
    revision: number;
    updatedAt: string;
  }>;
  adrs: Array<{
    id: string;
    title: string;
    status: AdrStatus;
    supersededBy: string | null;
    revision: number;
    updatedAt: string;
  }>;
  capabilities: Array<{
    endpointId: string;
    actorKey: string;
    actorName: string;
    dataScope: string;
    allowedActionCount: number;
    restrictionCount: number;
    revision: number;
    updatedAt: string;
  }>;
  deliveryGapCount: number;
}

export interface ArchitectureImpactGroup {
  kind: string;
  count: number;
  hits: ArchitectureImpactHit[];
}

export interface ArchitectureImpactResponse {
  projectId: string;
  subject: {
    kind: ArchitectureImpactKind;
    key: string;
    endpointId?: string;
    member?: string;
    title?: string;
  };
  groups: ArchitectureImpactGroup[];
  findings: ArchitectureFinding[];
  nextCursor: string | null;
}

export type StrategyDeliveryRetroStatus =
  | 'no_version'
  | 'no_retrospective'
  | 'kpi_unreported'
  | 'kpi_met'
  | 'kpi_missed';

export interface StrategyDeliveryVersionInfo {
  versionId: string;
  versionCode: string;
  versionTitle: string;
  versionStatus: string;
  retroStatus: StrategyDeliveryRetroStatus;
  retroUpdatedAt: string | null;
  kpiReportedValue?: string;
  promotedFollowUps: Array<{
    key: string;
    title: string;
    promotedRequirementId?: string;
    promotedRuleId?: string;
  }>;
}

export interface StrategyDeliveryRequirementItem {
  requirementId: string;
  code: string;
  title: string;
  status: string;
  priority: string;
  appetiteDays: number | null;
  ownedPages: Array<{ id: string; code: string; title: string; endpointId: string | null }>;
  referencedPages: Array<{ id: string; code: string; title: string; role: string }>;
  contracts: Array<{ id: string; title: string; version: string; status: string }>;
  versions: StrategyDeliveryVersionInfo[];
}

export interface StrategyDeliveryKpiGroup {
  kpiId: string | null;
  kpiName: string;
  metricUnit: string;
  baselineValue: string;
  targetValue: string;
  currentValue: string;
  status: string;
  requirementCount: number;
  totalAppetiteDays: number;
  missingAppetiteCount: number;
  requirements: StrategyDeliveryRequirementItem[];
}

export interface StrategyDeliveryResponse {
  projectId: string;
  totals: {
    kpiCount: number;
    requirementCount: number;
    unassignedRequirementCount: number;
    totalAppetiteDays: number;
    missingAppetiteCount: number;
  };
  groups: StrategyDeliveryKpiGroup[];
  unallocatedContracts: Array<{ id: string; title: string; version: string; status: string }>;
  nextCursor: string | null;
}
