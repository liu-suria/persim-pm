import {
  type RuleCaseSelection, type RuleCaseEvidence, type RuleReviewDraft, type TaskRuleScene, type ProjectRuleOverride, type TaskRulePreview,
  type KnowledgeRuleOkResponse,
  type KnowledgeRuleResponse,
  type KnowledgeRulesListResponse,
  type LessonAdoptResponse,
  type LessonDismissResponse,
  type LessonResponse,
  type LessonsListResponse,
  type OkIdResponse,
  type OkResponse,
  type PromptTemplateResponse,
  type PromptTemplatesListResponse,
  type PrototypeTemplateResponse,
  type PrototypeTemplatesListResponse,
  type PurgeDisabledResponse,
  type RuleVersionsListResponse
} from '@persim/shared';
import { normalizePromptRole, normalizePromptTemplate, normalizeRuleItem } from '../api-normalizers';
import {
  ApiError,
  type CreateKnowledgeRuleInput,
  type CreatePromptTemplateInput,
  type CreateWorkOrderLessonInput,
  type KnowledgeRuleItem,
  type PromptTemplateItem,
  type PrototypeTemplateItem,
  type RuleVersionItem,
  type UpdateKnowledgeRulePatch,
  type UpdatePromptTemplatePatch,
  type WorkOrderLessonItem
} from '../api-types';
import { requestJson } from './client';

function ruleReviewPath(ruleId: string, overrideProject?: string) {
  return overrideProject
    ? `/api/projects/${encodeURIComponent(overrideProject)}/rule-overrides/${encodeURIComponent(ruleId)}`
    : `/api/knowledge/rules/${encodeURIComponent(ruleId)}`;
}

export const knowledgePromptsApi = {
  // Industry Prototype SOP Templates
  async listPrototypeTemplates(filters?: {
    industry?: string;
    endpointKind?: string;
  }): Promise<PrototypeTemplateItem[]> {
    const qs = new URLSearchParams();
    if (filters?.industry) qs.set('industry', filters.industry);
    if (filters?.endpointKind) qs.set('endpointKind', filters.endpointKind);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const data = await requestJson<PrototypeTemplatesListResponse>(`/api/prototype-templates${suffix}`);
    return data.templates;
  },

  async createPrototypeTemplate(input: {
    name: string;
    slug?: string;
    industry?: string;
    endpointKind?: PrototypeTemplateItem['endpointKind'];
    description?: string;
    designTokens?: Record<string, string>;
    sopRules?: string;
    skeletonHtml?: string;
  }): Promise<PrototypeTemplateItem> {
    const data = await requestJson<PrototypeTemplateResponse>('/api/prototype-templates', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.template;
  },

  async updatePrototypeTemplate(
    id: string,
    patch: Partial<{
      name: string;
      industry: string;
      endpointKind: PrototypeTemplateItem['endpointKind'];
      description: string;
      designTokens: Record<string, string>;
      sopRules: string;
      skeletonHtml: string;
    }>
  ): Promise<PrototypeTemplateItem> {
    const data = await requestJson<PrototypeTemplateResponse>(
      `/api/prototype-templates/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return data.template;
  },

  async deletePrototypeTemplate(id: string): Promise<{ ok: boolean }> {
    await requestJson<OkIdResponse>(`/api/prototype-templates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return { ok: true };
  },

  previewTaskRules(projectId: string, scene: TaskRuleScene | null) {
    return requestJson<TaskRulePreview>(`/api/projects/${encodeURIComponent(projectId)}/task-rules${scene ? '?scene=' + scene : ''}`);
  },
  projectRuleOverrides(projectId: string) {
    return requestJson<{ overrides: ProjectRuleOverride[]; reviews: RuleReviewDraft[] }>(`/api/projects/${encodeURIComponent(projectId)}/rule-overrides`);
  },
  saveProjectRuleOverride(projectId: string, override: ProjectRuleOverride) {
    return requestJson<OkResponse & { review?: RuleReviewDraft }>(`/api/projects/${encodeURIComponent(projectId)}/rule-overrides/${encodeURIComponent(override.ruleId)}`, {
      method: 'PUT', body: JSON.stringify({ enabled: override.enabled, content: override.content }),
    });
  },
  analyzeRule(ruleId: string, draftId: string, overrideProject?: string, example?: RuleCaseSelection) {
    return requestJson<{ review: RuleReviewDraft; evidence: RuleCaseEvidence | null }>(ruleReviewPath(ruleId, overrideProject) + '/analyze', { method: 'POST', body: JSON.stringify({draftId,example}) });
  },
  ruleCaseEvidence(projectId: string, analysisId: string) {
    return requestJson<{ evidence: RuleCaseEvidence | null; stale?: boolean; state?: 'current' | 'confirmed' | 'stale' }>(`/api/projects/${encodeURIComponent(projectId)}/rule-case-evidence/${encodeURIComponent(analysisId)}`);
  },
  async confirmRule(ruleId: string, analysisId: string, overrideProject?: string) {
    const result = await requestJson<OkResponse & {rule?: Record<string,unknown>; effective?: boolean}>(ruleReviewPath(ruleId, overrideProject) + '/confirm', {
      method: 'POST', body: JSON.stringify({ analysisId }),
    });
    return { ...result, rule: result.rule ? normalizeRuleItem(result.rule) : undefined };
  },
  // Knowledge Rules
  async listKnowledgeRules(params?: {
    methodsOnly?: boolean;
    scope?: 'global' | 'project';
    category?: string;
    projectId?: string;
    q?: string;
    enabled?: boolean;
  }): Promise<KnowledgeRuleItem[]> {
    const qs = new URLSearchParams();
    if (params?.methodsOnly) qs.set('methodsOnly', '1');
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.category) qs.set('category', params.category);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.q) qs.set('q', params.q);
    if (typeof params?.enabled === 'boolean') qs.set('enabled', params.enabled ? '1' : '0');
    const query = qs.toString();
    const data = await requestJson<KnowledgeRulesListResponse>(
      `/api/knowledge/rules${query ? `?${query}` : ''}`
    );
    return data.rules.map(normalizeRuleItem);
  },

  async createKnowledgeRule(input: CreateKnowledgeRuleInput): Promise<KnowledgeRuleItem> {
    const data = await requestJson<KnowledgeRuleResponse>('/api/knowledge/rules', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return normalizeRuleItem({ ...data.rule, review: data.review ?? data.rule.review });
  },

  async updateKnowledgeRule(
    id: string,
    patch: UpdateKnowledgeRulePatch
  ): Promise<KnowledgeRuleItem> {
    const data = await requestJson<KnowledgeRuleResponse>(
      `/api/knowledge/rules/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    return normalizeRuleItem({ ...data.rule, review: data.review ?? data.rule.review });
  },

  async deleteKnowledgeRule(id: string): Promise<{ ok: boolean }> {
    await requestJson<OkResponse>(`/api/knowledge/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return { ok: true };
  },

  async purgeDisabledKnowledgeRules(projectId?: string): Promise<{
    ok: boolean;
    deletedCount: number;
  }> {
    try {
      return await requestJson<PurgeDisabledResponse>('/api/knowledge/rules/purge-disabled', {
        method: 'POST',
        body: JSON.stringify(projectId ? { projectId } : {}),
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        const all = await knowledgePromptsApi.listKnowledgeRules(
          projectId ? { projectId } : undefined
        );
        const disabled = all.filter(r => r.category === 'rule' && !r.enabled && !r.review && !r.builtin);
        for (const r of disabled) {
          await knowledgePromptsApi.deleteKnowledgeRule(r.id);
        }
        return { ok: true, deletedCount: disabled.length };
      }
      throw err;
    }
  },

  async listRuleVersions(ruleId: string): Promise<RuleVersionItem[]> {
    const data = await requestJson<RuleVersionsListResponse>(
      `/api/knowledge/rules/${encodeURIComponent(ruleId)}/versions`
    );
    return data.versions;
  },

  async rollbackRuleVersion(
    ruleId: string,
    version: number,
    reason?: string
  ): Promise<KnowledgeRuleItem> {
    const data = await requestJson<KnowledgeRuleOkResponse>(
      `/api/knowledge/rules/${encodeURIComponent(ruleId)}/rollback`,
      {
        method: 'POST',
        body: JSON.stringify({
          version,
          ...(reason?.trim() ? { reason: reason.trim() } : {}),
        }),
      }
    );
    return normalizeRuleItem({ ...data.rule, review: data.review ?? data.rule.review });
  },

  // Prompt Templates Library
  async listPrompts(params?: {
    role?: string;
    q?: string;
    projectId?: string;
    scope?: 'global' | 'project';
    enabled?: boolean;
  }): Promise<PromptTemplateItem[]> {
    const qs = new URLSearchParams();
    if (params?.role) qs.set('role', params.role);
    if (params?.q) qs.set('q', params.q);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.scope) qs.set('scope', params.scope);
    if (typeof params?.enabled === 'boolean') qs.set('enabled', params.enabled ? '1' : '0');
    const query = qs.toString();
    const data = await requestJson<PromptTemplatesListResponse>(
      `/api/prompts${query ? `?${query}` : ''}`
    );
    return data.prompts.map(normalizePromptTemplate);
  },

  async createPrompt(input: CreatePromptTemplateInput): Promise<PromptTemplateItem> {
    const title = (input.title ?? input.name ?? '').trim();
    const slug = (input.slug ?? input.code ?? '').trim() || undefined;
    const role = normalizePromptRole(input.role);
    const isActive = input.isActive ?? input.enabled ?? true;
    const payload = {
      title,
      ...(slug ? { slug } : {}),
      role,
      description: input.description ?? '',
      content: input.content,
      enabled: isActive,
      isActive,
    };
    const data = await requestJson<PromptTemplateResponse>('/api/prompts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizePromptTemplate(data.prompt);
  },

  async updatePrompt(id: string, patch: UpdatePromptTemplatePatch): Promise<PromptTemplateItem> {
    const payload: Record<string, unknown> = {};
    const title = patch.title ?? patch.name;
    if (title !== undefined) payload.title = title;
    const slug = patch.slug ?? patch.code;
    if (slug !== undefined && slug.trim()) payload.slug = slug.trim();
    if (patch.role !== undefined) payload.role = normalizePromptRole(patch.role);
    if (patch.description !== undefined) payload.description = patch.description;
    if (patch.content !== undefined) payload.content = patch.content;
    if (typeof patch.expectedVersion === 'number') payload.expectedVersion = patch.expectedVersion;
    const isActive = patch.isActive ?? patch.enabled;
    if (isActive !== undefined) {
      payload.enabled = isActive;
      payload.isActive = isActive;
    }
    const data = await requestJson<PromptTemplateResponse>(`/api/prompts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return normalizePromptTemplate(data.prompt);
  },

  async deletePrompt(id: string): Promise<{ ok: boolean }> {
    await requestJson<OkResponse>(`/api/prompts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return { ok: true };
  },

  async purgeDisabledPrompts(): Promise<{ ok: boolean; deletedCount: number }> {
    try {
      return await requestJson<PurgeDisabledResponse>('/api/prompts/purge-disabled', {
        method: 'POST',
        body: JSON.stringify({}),
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        const all = await knowledgePromptsApi.listPrompts();
        const disabled = all.filter(p => !p.enabled);
        for (const p of disabled) {
          await knowledgePromptsApi.deletePrompt(p.id);
        }
        return { ok: true, deletedCount: disabled.length };
      }
      throw err;
    }
  },

  // Work Order Lessons (Experience Learning)
  async listLessons(params?: {
    status?: string;
    projectId?: string;
    category?: string;
    q?: string;
  }): Promise<WorkOrderLessonItem[]> {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    const query = qs.toString();
    const data = await requestJson<LessonsListResponse>(`/api/lessons${query ? `?${query}` : ''}`);
    return data.lessons;
  },

  async createLesson(input: CreateWorkOrderLessonInput): Promise<WorkOrderLessonItem> {
    const data = await requestJson<LessonResponse>('/api/lessons', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.lesson;
  },

  async adoptLesson(
    id: string
  ): Promise<{ lesson: WorkOrderLessonItem; rule?: KnowledgeRuleItem }> {
    const data = await requestJson<LessonAdoptResponse>(
      `/api/lessons/${encodeURIComponent(id)}/adopt`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return { lesson: data.lesson, rule: normalizeRuleItem(data.rule) };
  },

  async dismissLesson(id: string): Promise<WorkOrderLessonItem> {
    const data = await requestJson<LessonDismissResponse>(
      `/api/lessons/${encodeURIComponent(id)}/dismiss`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return data.lesson;
  },
};
