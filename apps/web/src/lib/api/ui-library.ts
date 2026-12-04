import type {
  UiLibraryDetailResponse,
  UiLibraryGapRecord,
  UiLibraryImportMode,
  UiLibraryImportReport,
  UiLibraryIssue,
  UiLibraryItemKind,
  UiLibraryItemRecord,
  UiLibraryListResponse,
  UiLibraryRecord,
  UiLibraryArchivesResponse
} from '@persim/shared';
import { ApiError } from '../api-types';
import { requestJson } from './client';

const base = (projectId: string, endpointId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/ui-library`;

/** Server-side issue list attached to a 400 (`issues` or `report.errors`). */
export function uiLibraryIssues(err: unknown): UiLibraryIssue[] {
  if (!(err instanceof ApiError) || !err.data) return [];
  const issues = err.data.issues ?? (err.data.report as { errors?: unknown } | undefined)?.errors;
  return Array.isArray(issues) ? (issues as UiLibraryIssue[]) : [];
}

export const uiLibraryApi = {
  listUiLibraries(projectId: string) {
    return requestJson<UiLibraryListResponse>(`/api/projects/${encodeURIComponent(projectId)}/ui-libraries`);
  },
  getUiLibrary(projectId: string, endpointId: string) {
    return requestJson<UiLibraryDetailResponse>(base(projectId, endpointId));
  },
  createUiLibrary(projectId: string, endpointId: string, body: { templateId?: string | null; name?: string }) {
    return requestJson<UiLibraryDetailResponse & { warnings?: string[] }>(base(projectId, endpointId), { method: 'POST', body: JSON.stringify(body) });
  },
  updateUiLibrary(projectId: string, endpointId: string, body: { name?: string; baseCss?: string }) {
    return requestJson<UiLibraryDetailResponse>(base(projectId, endpointId), { method: 'PATCH', body: JSON.stringify(body) });
  },
  saveUiLibraryItem(
    projectId: string,
    endpointId: string,
    body: { kind: UiLibraryItemKind; item: Record<string, unknown>; previousCode?: string; fromGapId?: string }
  ) {
    return requestJson<{ item: UiLibraryItemRecord; warnings: UiLibraryIssue[]; library: UiLibraryRecord }>(
      `${base(projectId, endpointId)}/items`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },
  deleteUiLibraryItem(projectId: string, endpointId: string, code: string) {
    return requestJson<{ ok: boolean; library: UiLibraryRecord }>(
      `${base(projectId, endpointId)}/items/${encodeURIComponent(code)}`,
      { method: 'DELETE' }
    );
  },
  publishUiLibrary(projectId: string, endpointId: string, note: string, expectedDraftToken: string) {
    return requestJson<{ version: number; resolvedGaps: number; detail: UiLibraryDetailResponse }>(
      `${base(projectId, endpointId)}/publish`,
      { method: 'POST', body: JSON.stringify({ note, expectedDraftToken }) }
    );
  },
  restoreUiLibraryVersion(projectId: string, endpointId: string, version: number) {
    return requestJson<UiLibraryDetailResponse>(`${base(projectId, endpointId)}/versions/${version}/restore`, {
      method: 'POST',
      body: JSON.stringify({})
    });
  },
  importUiLibrary(
    projectId: string,
    endpointId: string,
    body: { document: unknown; mode: UiLibraryImportMode; dryRun: boolean; applyTokens: boolean; draftToken?: string }
  ) {
    return requestJson<{ report: UiLibraryImportReport; detail: UiLibraryDetailResponse | null }>(
      `${base(projectId, endpointId)}/import`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },
  importUiLibraryPackage(
    projectId: string,
    endpointId: string,
    body: {
      manifest: unknown;
      files: Record<string, string>;
      packageEndpoint: string;
      mode: UiLibraryImportMode;
      dryRun: boolean;
      applyTokens: boolean;
      draftToken?: string;
    }
  ) {
    return requestJson<{ report: UiLibraryImportReport; detail: UiLibraryDetailResponse | null }>(
      `${base(projectId, endpointId)}/import-package`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },
  /** ADR-025: deleted endpoints' UI libraries kept 90 days (admins and PMs; others get 403). */
  listUiLibraryArchives(projectId: string) {
    return requestJson<UiLibraryArchivesResponse>(`/api/projects/${encodeURIComponent(projectId)}/ui-library-archives`);
  },
  uiLibraryArchiveUrl(projectId: string, archiveId: string) {
    return `/api/projects/${encodeURIComponent(projectId)}/ui-library-archives/${encodeURIComponent(archiveId)}`;
  },
  uiLibraryExportUrl(projectId: string, endpointId: string, version: number | 'draft' | 'latest' | 'all') {
    return `${base(projectId, endpointId)}/export?version=${version}`;
  },
  setUiLibraryGapStatus(projectId: string, endpointId: string, gapId: string, status: 'open' | 'dismissed') {
    return requestJson<{ gap: UiLibraryGapRecord }>(`${base(projectId, endpointId)}/gaps/${encodeURIComponent(gapId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
  },
  syncUiLibraryStarter(projectId: string, endpointId: string) {
    return requestJson<{
      addedComponents: string[];
      addedScenes: string[];
      totalAdded: number;
      detail: UiLibraryDetailResponse;
    }>(`${base(projectId, endpointId)}/sync-starter`, {
      method: 'POST',
      body: JSON.stringify({})
    });
  },
  getProjectAutopilotReadiness(projectId: string) {
    return requestJson<{
      projectId: string;
      score: number;
      level: 'manual' | 'assisted' | 'autopilot';
      pillars: Array<{
        key: string;
        title: string;
        score: number;
        maxScore: number;
        status: 'ready' | 'partial' | 'missing';
        detail: string;
      }>;
      matchedRulesByStage: Record<
        import('@persim/shared').TaskRuleScene,
        Array<{ id: string; title: string; scope: string; scene: import('@persim/shared').TaskRuleScene | null; overridden: boolean; summary: string }>
      >;
      nextActions: Array<{ id: string; title: string; targetTab?: string; reason: string }>;
    }>(`/api/projects/${encodeURIComponent(projectId)}/autopilot-readiness`);
  }
};
