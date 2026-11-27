import { requestJson } from './client';

export type ShellVariant = 'sidebar_top' | 'tabbar_top' | 'minimal_top' | 'none';

export interface ShellContract {
  variant: ShellVariant;
  fixedRegions: string[];
  contentSlot: string;
  version: number;
  notes: string;
}

export interface GoldenPageSummary {
  id: string;
  pageId: string;
  code: string;
  title: string;
  requirementId: string;
  confirmedVersion: number;
  note: string;
  pinnedBy: string;
  createdAt: string;
}

export interface EndpointConsistencyResponse {
  endpoint: { id: string; code: string; name: string; kind: string };
  shellContract: ShellContract;
  goldenPages: GoldenPageSummary[];
}

export interface EndpointConsistencyLintResult {
  contractVersion: number;
  variant: ShellVariant;
  totalPages: number;
  passedCount: number;
  failedCount: number;
  results: Array<{
    pageId: string;
    code: string;
    title: string;
    requirementId: string;
    passed: boolean;
    missingRegions: string[];
    missingContentSlot: boolean;
  }>;
}

export interface SkillCatalogItem {
  slug: string;
  name: string;
  title: string;
  stage: string;
  summary: string;
  license: string;
  sourceRepo: string;
  sourceUrl: string;
  tags: string[];
  bundledBody: boolean;
  canRemoteInstall?: boolean;
  installed: boolean;
  enabled: boolean;
  ruleId: string | null;
}

export interface SkillCatalogResponse {
  bundledCount: number;
  remoteInstallableCount?: number;
  catalogCount: number;
  items: SkillCatalogItem[];
}

export interface BatchInstallSkillsResponse {
  ok: boolean;
  installedCount: number;
  skippedCount: number;
  failedCount: number;
  installed: Array<{ ruleId: string; slug: string; title: string }>;
  skipped: Array<{ slug: string; title: string; reason: string }>;
  failed: Array<{ slug?: string; title?: string; path?: string; error: string }>;
}

export interface ScanGithubRepoResponse {
  ok: boolean;
  repoFullName: string;
  branch: string;
  license: string;
  totalDiscovered?: number;
  truncated?: boolean;
  skills: Array<{
    path: string;
    slug: string;
    rawUrl: string;
    htmlUrl: string;
    alreadyInstalled: boolean;
  }>;
}

export type ManualAudience = 'end_user' | 'ops' | 'internal';
export type ManualVisibilityScope = 'project_all' | 'version_scoped' | 'internal_only';
export type ManualStatus = 'draft' | 'published';

export interface ManualAnnotationBox {
  step: number;
  label: string;
  selector?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface ManualChunkItem {
  id: string;
  sortOrder: number;
  requirementId: string | null;
  pageId: string | null;
  heading: string;
  bodyMd: string;
  annotations: ManualAnnotationBox[];
  screenshotDataUrl: string | null;
  updatedAt: string;
}

export interface VersionManualItem {
  id: string;
  projectId: string;
  versionId: string;
  snapshotId: string | null;
  title: string;
  audience: ManualAudience;
  visibilityScope: ManualVisibilityScope;
  showOnReviewSite: boolean;
  markdownBody: string;
  highlights: string[];
  status: ManualStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  chunks?: ManualChunkItem[];
}

export const v1FeaturesApi = {
  getEndpointConsistency(projectId: string, endpointId: string) {
    return requestJson<EndpointConsistencyResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/consistency`
    );
  },

  updateShellContract(
    projectId: string,
    endpointId: string,
    input: Partial<Pick<ShellContract, 'variant' | 'fixedRegions' | 'contentSlot' | 'notes'>>
  ) {
    return requestJson<{ shellContract: ShellContract }>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/shell-contract`,
      { method: 'PUT', body: JSON.stringify(input) }
    );
  },

  pinGoldenPage(projectId: string, endpointId: string, input: { pageId: string; note?: string }) {
    return requestJson<EndpointConsistencyResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/golden-pages`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  unpinGoldenPage(projectId: string, endpointId: string, pageId: string) {
    return requestJson<EndpointConsistencyResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/golden-pages/${encodeURIComponent(pageId)}`,
      { method: 'DELETE' }
    );
  },

  lintEndpointConsistency(projectId: string, endpointId: string) {
    return requestJson<EndpointConsistencyLintResult>(
      `/api/projects/${encodeURIComponent(projectId)}/endpoints/${encodeURIComponent(endpointId)}/consistency/lint`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  listSkillCatalog(params?: { q?: string; stage?: string }) {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.stage) qs.set('stage', params.stage);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<SkillCatalogResponse>(`/api/skills/catalog${suffix}`);
  },

  installBuiltinSkill(slug: string) {
    return requestJson<{ ok: boolean; ruleId: string; slug: string; title: string }>(
      `/api/skills/${encodeURIComponent(slug)}/install-builtin`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  installAllBuiltinSkills() {
    return requestJson<{ ok: boolean; count: number }>('/api/skills/install-all-builtin', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  installRemoteSkill(slug: string) {
    return requestJson<{ ok: boolean; ruleId: string; slug: string; title: string; fetchedUrl: string }>(
      `/api/skills/${encodeURIComponent(slug)}/install-remote`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  batchInstallRemoteSkills(input: { slugs?: string[]; installAllRemote?: boolean; preserveExisting?: boolean }) {
    return requestJson<BatchInstallSkillsResponse>('/api/skills/batch-install-remote', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  scanGithubRepoSkills(url: string) {
    return requestJson<ScanGithubRepoResponse>('/api/skills/scan-repo', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  importGithubRepoBatch(input: {
    repoFullName: string;
    license: string;
    overwrite?: boolean;
    items: Array<{ rawUrl: string; slug?: string }>;
  }) {
    return requestJson<BatchInstallSkillsResponse>('/api/skills/import-repo-batch', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  importSkillsZip(input: { filename: string; zipBase64: string; overwrite?: boolean }) {
    return requestJson<BatchInstallSkillsResponse & { totalFound: number }>('/api/skills/import-zip', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  importSkillFromUrl(input: { url: string; slug?: string }) {
    return requestJson<{ ok: boolean; ruleId: string; slug: string; title: string; fetchedUrl: string }>(
      '/api/skills/import-url',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  importSkillMarkdown(input: { markdown: string; slug?: string; sourceUrl?: string }) {
    return requestJson<{ ok: boolean; ruleId: string; slug: string; title: string }>(
      '/api/skills/import-markdown',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  listVersionManuals(projectId: string, versionId?: string) {
    const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : '';
    return requestJson<{ manuals: VersionManualItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/manuals${qs}`
    );
  },

  getVersionManual(projectId: string, manualId: string) {
    return requestJson<VersionManualItem>(
      `/api/projects/${encodeURIComponent(projectId)}/manuals/${encodeURIComponent(manualId)}`
    );
  },

  generateVersionManual(
    projectId: string,
    versionId: string,
    input: { audience?: ManualAudience; title?: string; visibilityScope?: ManualVisibilityScope }
  ) {
    return requestJson<VersionManualItem>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/manuals/generate`,
      { method: 'POST', body: JSON.stringify(input) }
    );
  },

  updateVersionManual(
    projectId: string,
    manualId: string,
    patch: Partial<{
      title: string;
      audience: ManualAudience;
      visibilityScope: ManualVisibilityScope;
      showOnReviewSite: boolean;
      status: ManualStatus;
      markdownBody: string;
      chunks: Array<Partial<ManualChunkItem>>;
      expectedUpdatedAt: string;
    }>
  ) {
    return requestJson<VersionManualItem>(
      `/api/projects/${encodeURIComponent(projectId)}/manuals/${encodeURIComponent(manualId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
  },

  deleteVersionManual(projectId: string, manualId: string) {
    return requestJson<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/manuals/${encodeURIComponent(manualId)}`,
      { method: 'DELETE' }
    );
  },
};
