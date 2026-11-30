import type {
  PageFlowRule,
  RequirementItem,
  RequirementStatus,
  ProjectTrashResponse,
  TrashDeleteImpact,
  TrashDeleteImpactResponse,
  TrashRestoreResponse,
} from '@persim/shared';
import {
  type ClonePageInput,
  type CreatePageInput,
  type CreatePageLinkInput,
  type MenuPathsResponse,
  type PageGraphResponse,
  type PageItemWithMeta,
  type PageLineageResponse,
  type PageLinkItem,
  type UpdatePageInput,
} from '../api-types';
import { ApiError } from '../api-types';
import { requestJson } from './client';
import type {
  MenuPathsListResponse,
  OkIdResponse,
  PageCloneResponse,
  PageLinkCreateResponse,
  PageResponse,
  PagesListResponse,
  ProjectPagesResponse,
  RequirementPageRefCreateResponse,
  RequirementPageRefItem,
  RequirementPageRefsResponse,
  RequirementResponse,
  RequirementsListResponse,
} from '@persim/shared';

export const requirementsPagesApi = {
  // Requirements
  async listRequirements(projectId: string): Promise<RequirementItem[]> {
    const data = await requestJson<RequirementsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/requirements`
    );
    return data.requirements;
  },

  async createRequirement(
    projectId: string,
    input: {
      title: string;
      summary?: string;
      endpointId?: string | null;
      endpointIds?: string[];
      priority?: 'p0' | 'p1' | 'p2' | string;
      docMode?: 'prd' | 'quick_spec';
      status?: RequirementStatus;
      reviewStatus?: string;
      jtbdJson?: string | null;
      pinned?: boolean;
      initialPrdMarkdown?: string;
    }
  ): Promise<RequirementItem> {
    return requestJson<RequirementResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/requirements`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },

  async updateRequirement(
    requirementId: string,
    patch: Partial<
      Pick<
        RequirementItem,
        'title' | 'summary' | 'jtbdJson' | 'status' | 'reviewStatus' | 'priority' | 'docMode' | 'endpointId' | 'endpointIds' | 'pinned'
      >
    > & { expectedUpdatedAt?: string }
  ): Promise<RequirementItem> {
    return requestJson<RequirementResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  async deleteRequirement(requirementId: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<OkIdResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}`,
      { method: 'DELETE' }
    );
    return { ok: data.ok, id: data.id };
  },

  // v2.7.14: requirement / page trash
  async getRequirementDeleteImpact(requirementId: string): Promise<TrashDeleteImpact> {
    const data = await requestJson<TrashDeleteImpactResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/delete-impact`
    );
    return data.impact;
  },

  async getPageDeleteImpact(pageId: string): Promise<TrashDeleteImpact> {
    const data = await requestJson<TrashDeleteImpactResponse>(
      `/api/pages/${encodeURIComponent(pageId)}/delete-impact`
    );
    return data.impact;
  },

  async listProjectTrash(projectId: string): Promise<ProjectTrashResponse> {
    return requestJson<ProjectTrashResponse>(`/api/projects/${encodeURIComponent(projectId)}/trash`);
  },

  async restoreTrashItem(kind: 'requirement' | 'page', id: string): Promise<TrashRestoreResponse> {
    const base = kind === 'requirement' ? '/api/requirements/' : '/api/pages/';
    return requestJson<TrashRestoreResponse>(`${base}${encodeURIComponent(id)}/restore`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async purgeTrashItem(kind: 'requirement' | 'page', id: string): Promise<{ ok: boolean; id?: string }> {
    const base = kind === 'requirement' ? '/api/requirements/' : '/api/pages/';
    const data = await requestJson<OkIdResponse>(`${base}${encodeURIComponent(id)}/purge`, { method: 'DELETE' });
    return { ok: data.ok, id: data.id };
  },

  // Pages (Prototypes)
  async listProjectPages(projectId: string): Promise<ProjectPagesResponse['pages']> {
    const { pages } = await requestJson<ProjectPagesResponse>(`/api/projects/${encodeURIComponent(projectId)}/pages`);
    return pages;
  },

  async listPages(requirementId: string): Promise<PageItemWithMeta[]> {
    const data = await requestJson<PagesListResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/pages`
    );
    return data.pages;
  },

  async createPage(requirementId: string, input: CreatePageInput): Promise<PageItemWithMeta> {
    return requestJson<PageResponse>(
      `/api/requirements/${encodeURIComponent(requirementId)}/pages`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  },

  async updatePage(pageId: string, patch: UpdatePageInput): Promise<PageItemWithMeta> {
    return requestJson<PageResponse>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async clonePage(reqId: string, input: ClonePageInput): Promise<PageItemWithMeta> {
    const data = await requestJson<PageCloneResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/pages/clone`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.page;
  },

  async deletePage(pageId: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<OkIdResponse>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: 'DELETE',
    });
    return { ok: data.ok, id: data.id };
  },

  async listRequirementPageRefs(reqId: string): Promise<RequirementPageRefItem[]> {
    const data = await requestJson<RequirementPageRefsResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/page-refs`
    );
    return data.refs;
  },

  async addRequirementPageRef(
    reqId: string,
    input: { pageId: string; role?: 'context' | 'reference'; note?: string; sortOrder?: number }
  ): Promise<{ id: string }> {
    const data = await requestJson<RequirementPageRefCreateResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/page-refs`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return { id: data.ref.id };
  },

  async deleteRequirementPageRef(reqId: string, refId: string): Promise<{ ok: boolean }> {
    await requestJson<OkIdResponse>(
      `/api/requirements/${encodeURIComponent(reqId)}/page-refs/${encodeURIComponent(refId)}`,
      { method: 'DELETE' }
    );
    return { ok: true };
  },

  // Page Graph, Page Links, Lineage & Menu Blueprint
  async getPageGraph(
    projectId: string,
    opts?: { endpointId?: string; requirementId?: string; published?: boolean }
  ): Promise<PageGraphResponse> {
    // v2.15: `published` reads the active review snapshot; default is the working drafts.
    const qs = new URLSearchParams({ source: opts?.published ? 'published' : 'live' });
    if (opts?.endpointId) qs.set('endpointId', opts.endpointId);
    if (opts?.requirementId) qs.set('requirementId', opts.requirementId);
    return requestJson<PageGraphResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-graph?${qs}`
    );
  },

  async deletePageFlowRule(projectId: string, ruleId: string, displayed: ReadonlyArray<Pick<PageFlowRule, 'id' | 'parentRuleId' | 'updatedAt'>>) {
    const children = new Map<string, string[]>();
    for (const rule of displayed) {
      if (!rule.parentRuleId) continue;
      const siblings = children.get(rule.parentRuleId);
      if (siblings) siblings.push(rule.id);
      else children.set(rule.parentRuleId, [rule.id]);
    }
    const visited = new Set([ruleId]);
    for (const id of visited) {
      for (const child of children.get(id) ?? []) visited.add(child);
    }
    // Versions of every rule the reader saw (root + branches); the server refuses if any changed.
    const expectedVersions = Object.fromEntries(
      [...visited].map(id => [id, displayed.find(r => r.id === id)?.updatedAt ?? ''])
    );
    visited.delete(ruleId);
    return requestJson<{ affectedRuleIds: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/flow-rules/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE', body: JSON.stringify({ expectedDescendantIds: [...visited], expectedVersions }) }
    );
  },

  async createPageLink(projectId: string, input: CreatePageLinkInput): Promise<PageLinkItem> {
    const data = await requestJson<PageLinkCreateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/page-links`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data.link;
  },

  async deletePageLink(linkId: string): Promise<{ ok: boolean; id?: string }> {
    const data = await requestJson<OkIdResponse>(`/api/page-links/${encodeURIComponent(linkId)}`, {
      method: 'DELETE',
    });
    return { ok: data.ok, id: data.id };
  },

  async getPageLineage(pageId: string): Promise<PageLineageResponse> {
    return requestJson<PageLineageResponse>(`/api/pages/${encodeURIComponent(pageId)}/lineage?source=live`);
  },

  async getMenuPaths(projectId: string): Promise<MenuPathsResponse> {
    return requestJson<MenuPathsListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/menu-paths`
    );
  },

  menuBlueprintUrl(projectId: string, format: 'json' | 'markdown' = 'markdown', publishedVersionId: string | null = null): string {
    // v2.15: the export follows the version on screen — drafts, or the displayed snapshot ID.
    const qs = new URLSearchParams({ format, source: publishedVersionId ? 'published' : 'live' });
    if (publishedVersionId) qs.set('versionId', publishedVersionId);
    return `/api/projects/${encodeURIComponent(projectId)}/menu-blueprint?${qs}`;
  },

  /** v2.17: reads the export first; a refused export (e.g. 409 when the published version changed) throws ApiError. */
  async fetchMenuBlueprint(projectId: string, format: 'json' | 'markdown', publishedVersionId: string | null): Promise<string> {
    const res = await fetch(this.menuBlueprintUrl(projectId, format, publishedVersionId), { credentials: 'include' });
    const text = await res.text();
    if (!res.ok) {
      let message = `导出失败 (${res.status})`;
      try {
        const data = JSON.parse(text) as { error?: unknown };
        if (data && typeof data.error === 'string' && data.error) message = data.error;
      } catch {
        // not JSON: keep the generic message
      }
      throw new ApiError(message, res.status);
    }
    return text;
  },

};
