import type { EndpointDeviceFrame, EndpointItem, ProjectSummary } from '@persim/shared';
import { type TrashedProjectSummary } from '../api-types';
import type { EndpointKind } from '@persim/shared';
import { requestJson } from './client';
import type {
  EndpointCreateResponse,
  EndpointsListResponse,
  EndpointUpdateResponse,
  EndpointDeleteResponse,
  ProjectDeleteResponse,
  ProjectDetailResponse,
  ProjectResponse,
  ProjectRestoreResponse,
  ProjectsListResponse,
} from '@persim/shared';

export const projectCatalogApi = {
  // Projects
  async listProjects(): Promise<ProjectSummary[]> {
    const data = await requestJson<ProjectsListResponse>('/api/projects');
    return data.projects;
  },

  async getProject(projectId: string): Promise<ProjectDetailResponse> {
    return requestJson<ProjectDetailResponse>(`/api/projects/${encodeURIComponent(projectId)}`);
  },

  async createProject(input: {
    requestId?: string;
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

  /** `releaseDomain` restores even when another project now uses this one's review domain, unbinding it. */
  async restoreProject(id: string, opts: { releaseDomain?: boolean } = {}): Promise<ProjectSummary> {
    const data = await requestJson<ProjectRestoreResponse>(
      `/api/projects/${encodeURIComponent(id)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify(opts.releaseDomain ? { releaseDomain: true } : {}),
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
      presetMenuPaths?: string[];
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
          | 'presetMenuPaths'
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

  deleteEndpoint(projectId: string, epId: string, options?: { withUiLibrary?: boolean }): Promise<EndpointDeleteResponse> {
    return requestJson<EndpointDeleteResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(epId)}${options?.withUiLibrary ? '?withUiLibrary=archive' : ''}`,
      { method: 'DELETE' }
    );
  },

};
