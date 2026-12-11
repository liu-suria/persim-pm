import { requestJson } from './client';

export interface DesignReferenceSource {
  id: string;
  name: string;
  repoOwner: string;
  repoName: string;
  branch: string;
  indexPath: string;
  skillsPath: string;
  enabled: boolean;
  itemCount: number;
  skillCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface CreateDesignReferenceSourceInput {
  name: string;
  repoOwner: string;
  repoName: string;
  branch?: string;
  indexPath?: string;
  skillsPath?: string;
}

export interface DesignReferenceCategory {
  slug: string;
  label: string;
  count: number;
}

export interface DesignReferenceItem {
  id: string;
  sourceId: string;
  externalId: string;
  title: string;
  category: string;
  categoryZh: string;
  categorySlug: string;
  creator: string;
  sourceUrl: string;
  cardUrl: string;
  posterUrl: string;
  videoUrl: string;
  filePath: string;
  tags: string[];
  tagsZh: string[];
  summary: string;
  isCustom: boolean;
  pinned?: boolean;
  updatedAt: string;
}

export interface DesignReferenceDetail extends DesignReferenceItem {
  detailMarkdown: string;
  detailFetchedAt: string | null;
}

export interface DesignReferenceListResponse {
  items: DesignReferenceItem[];
  total: number;
  categories: DesignReferenceCategory[];
}

export interface CreateDesignReferenceInput {
  title: string;
  categorySlug?: string;
  categoryZh?: string;
  creator?: string;
  sourceUrl?: string;
  summary: string;
  detailMarkdown: string;
  tagsZh?: string[];
}

export interface CuratedDesignSkill {
  id: string;
  sourceId: string;
  externalId: string;
  name: string;
  category: string;
  categoryZh: string;
  author: string;
  repo: string;
  url: string;
  summary: string;
}

export interface CuratedDesignSkillsResponse {
  items: CuratedDesignSkill[];
  total: number;
  categories: DesignReferenceCategory[];
}

export interface ScannedGithubSkillItem {
  path: string;
  slug: string;
  rawUrl: string;
  htmlUrl: string;
  alreadyInstalled: boolean;
}

export interface ScanGithubRepoResult {
  ok: boolean;
  repoFullName: string;
  branch: string;
  license: string;
  totalDiscovered: number;
  truncated: boolean;
  skills: ScannedGithubSkillItem[];
}

export interface ImportGithubSkillsBatchResult {
  ok: boolean;
  installedCount: number;
  skippedCount: number;
  failedCount: number;
  installed: Array<{ ruleId: string; slug: string; title: string }>;
  skipped: Array<{ slug: string; title: string; reason: string }>;
  failed: Array<{ slug: string; error: string }>;
}

export const designReferencesApi = {
  async listDesignReferenceSources(): Promise<DesignReferenceSource[]> {
    const data = await requestJson<{ sources: DesignReferenceSource[] }>('/api/design-references/sources');
    return data.sources;
  },

  async createDesignReferenceSource(input: CreateDesignReferenceSourceInput): Promise<DesignReferenceSource> {
    const data = await requestJson<{ source: DesignReferenceSource }>('/api/design-references/sources', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.source;
  },

  async syncDesignReferenceSource(id: string): Promise<{
    source: DesignReferenceSource;
    syncedItems: number;
    syncedSkills: number;
  }> {
    return requestJson(`/api/design-references/sources/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
      body: '{}',
    });
  },

  async deleteDesignReferenceSource(id: string): Promise<{ ok: true }> {
    return requestJson(`/api/design-references/sources/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async listDesignReferences(params?: {
    q?: string;
    category?: string;
    sourceId?: string;
    projectId?: string;
    pinnedOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<DesignReferenceListResponse> {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category) qs.set('category', params.category);
    if (params?.sourceId) qs.set('sourceId', params.sourceId);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.pinnedOnly) qs.set('pinnedOnly', '1');
    if (typeof params?.limit === 'number') qs.set('limit', String(params.limit));
    if (typeof params?.offset === 'number') qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<DesignReferenceListResponse>(`/api/design-references${suffix}`);
  },

  async getDesignReference(id: string): Promise<DesignReferenceDetail> {
    const data = await requestJson<{ item: DesignReferenceDetail }>(
      `/api/design-references/${encodeURIComponent(id)}`
    );
    return data.item;
  },

  async createDesignReference(input: CreateDesignReferenceInput): Promise<DesignReferenceItem> {
    const data = await requestJson<{ item: DesignReferenceItem }>('/api/design-references', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.item;
  },

  async deleteDesignReference(id: string): Promise<{ ok: true }> {
    return requestJson(`/api/design-references/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async listCuratedDesignSkills(params?: {
    q?: string;
    category?: string;
    sourceId?: string;
  }): Promise<CuratedDesignSkillsResponse> {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category) qs.set('category', params.category);
    if (params?.sourceId) qs.set('sourceId', params.sourceId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<CuratedDesignSkillsResponse>(`/api/design-references/curated-skills${suffix}`);
  },

  async pinProjectDesignReference(
    projectId: string,
    refId: string,
    payload: { pinned: boolean; note?: string }
  ): Promise<{ ok: true; pinned: boolean }> {
    return requestJson(
      `/api/projects/${encodeURIComponent(projectId)}/design-references/${encodeURIComponent(refId)}`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async scanGithubSkills(url: string): Promise<ScanGithubRepoResult> {
    return requestJson<ScanGithubRepoResult>('/api/skills/scan-repo', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  async importGithubSkillsBatch(payload: {
    license?: string;
    overwrite?: boolean;
    items: Array<{ rawUrl: string; slug?: string }>;
  }): Promise<ImportGithubSkillsBatchResult> {
    return requestJson<ImportGithubSkillsBatchResult>('/api/skills/import-repo-batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
