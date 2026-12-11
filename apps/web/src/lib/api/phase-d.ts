import type {
  InsightSourceChannel,
  LaunchReadinessChecks,
  ProjectCustomerInsight,
  ProjectTrackingEvent,
  TrackingEventProperty,
  TrackingEventStatus,
  VersionLaunchReadiness,
} from '@persim/shared';
import { requestJson } from './client';

interface ListTrackingEventsParams {
  requirementId?: string;
  endpointId?: string;
  kpiId?: string;
  status?: TrackingEventStatus;
}

interface UpsertTrackingEventBody {
  requirementId?: string | null;
  endpointId?: string | null;
  kpiId?: string | null;
  eventKey?: string;
  eventName?: string;
  triggerAction?: string;
  properties?: TrackingEventProperty[];
  status?: TrackingEventStatus;
  owner?: string;
}

interface ListInsightsParams {
  sourceChannel?: InsightSourceChannel;
  linkedRequirementId?: string;
  linkedBacklogId?: string;
}

interface UpsertInsightBody {
  sourceChannel?: InsightSourceChannel;
  actorRole?: string;
  verbatimQuote?: string;
  painSummary?: string;
  linkedBacklogId?: string | null;
  linkedRequirementId?: string | null;
}

interface UpdateLaunchReadinessBody {
  rolloutStrategy?: string;
  rollbackPlan?: string;
  dataCompatNotes?: string;
  checks?: Partial<LaunchReadinessChecks>;
}

export const phaseDApi = {
  listTrackingEvents(
    projectId: string,
    params?: ListTrackingEventsParams
  ): Promise<{ events: ProjectTrackingEvent[] }> {
    const qs = new URLSearchParams();
    if (params?.requirementId) qs.set('requirementId', params.requirementId);
    if (params?.endpointId) qs.set('endpointId', params.endpointId);
    if (params?.kpiId) qs.set('kpiId', params.kpiId);
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString();
    return requestJson<{ events: ProjectTrackingEvent[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracking-events${query ? `?${query}` : ''}`
    );
  },

  createTrackingEvent(
    projectId: string,
    body: UpsertTrackingEventBody
  ): Promise<{ event: ProjectTrackingEvent }> {
    return requestJson<{ event: ProjectTrackingEvent }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracking-events`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    );
  },

  updateTrackingEvent(
    projectId: string,
    eventId: string,
    body: UpsertTrackingEventBody
  ): Promise<{ event: ProjectTrackingEvent }> {
    return requestJson<{ event: ProjectTrackingEvent }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracking-events/${encodeURIComponent(eventId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    );
  },

  deleteTrackingEvent(projectId: string, eventId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracking-events/${encodeURIComponent(eventId)}`,
      { method: 'DELETE' }
    );
  },

  listInsights(
    projectId: string,
    params?: ListInsightsParams
  ): Promise<{ insights: ProjectCustomerInsight[] }> {
    const qs = new URLSearchParams();
    if (params?.sourceChannel) qs.set('sourceChannel', params.sourceChannel);
    if (params?.linkedRequirementId) qs.set('linkedRequirementId', params.linkedRequirementId);
    if (params?.linkedBacklogId) qs.set('linkedBacklogId', params.linkedBacklogId);
    const query = qs.toString();
    return requestJson<{ insights: ProjectCustomerInsight[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/insights${query ? `?${query}` : ''}`
    );
  },

  createInsight(
    projectId: string,
    body: UpsertInsightBody
  ): Promise<{ insight: ProjectCustomerInsight }> {
    return requestJson<{ insight: ProjectCustomerInsight }>(
      `/api/projects/${encodeURIComponent(projectId)}/insights`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    );
  },

  updateInsight(
    projectId: string,
    insightId: string,
    body: UpsertInsightBody
  ): Promise<{ insight: ProjectCustomerInsight }> {
    return requestJson<{ insight: ProjectCustomerInsight }>(
      `/api/projects/${encodeURIComponent(projectId)}/insights/${encodeURIComponent(insightId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    );
  },

  deleteInsight(projectId: string, insightId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/insights/${encodeURIComponent(insightId)}`,
      { method: 'DELETE' }
    );
  },

  getLaunchReadiness(
    projectId: string,
    versionId: string
  ): Promise<{ launchReadiness: VersionLaunchReadiness }> {
    return requestJson<{ launchReadiness: VersionLaunchReadiness }>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/launch-readiness`
    );
  },

  updateLaunchReadiness(
    projectId: string,
    versionId: string,
    body: UpdateLaunchReadinessBody
  ): Promise<{ launchReadiness: VersionLaunchReadiness }> {
    return requestJson<{ launchReadiness: VersionLaunchReadiness }>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/launch-readiness`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    );
  },
};
