export interface TrackingEventProperty {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'object';
  required: boolean;
  description?: string;
}

export type TrackingEventStatus = 'planned' | 'implemented' | 'verified';

export interface ProjectTrackingEvent {
  id: string;
  projectId: string;
  requirementId: string | null;
  endpointId: string | null;
  kpiId: string | null;
  eventKey: string;
  eventName: string;
  triggerAction: string;
  properties: TrackingEventProperty[];
  status: TrackingEventStatus;
  owner: string;
  updatedAt: string;
}

export type InsightSourceChannel = 'support' | 'interview' | 'store' | 'analytics' | 'competitor';

export interface ProjectCustomerInsight {
  id: string;
  projectId: string;
  sourceChannel: InsightSourceChannel;
  actorRole: string;
  verbatimQuote: string;
  painSummary: string;
  linkedBacklogId: string | null;
  linkedRequirementId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface LaunchReadinessChecks {
  rolloutReady: boolean;
  rollbackReady: boolean;
  dataCompatReady: boolean;
  trackingVerified: boolean;
  gtmSynced: boolean;
}

export interface VersionLaunchReadiness {
  versionId: string;
  projectId: string;
  rolloutStrategy: string;
  rollbackPlan: string;
  dataCompatNotes: string;
  checks: LaunchReadinessChecks;
  updatedBy: string;
  updatedAt: string | null;
}
