import type { TaskRuleScene } from '@persim/shared';

/** Knowledge rules and prompt templates. */
export interface KnowledgeRuleItem {
  review?: import('@persim/shared').RuleReviewDraft;
  scene?: TaskRuleScene | null;
  builtin?: boolean;
  id: string;
  projectId: string | null;
  scope: 'global' | 'project';
  category: 'skill' | 'rule' | 'template' | string;
  title: string;
  content: string;
  enabled: boolean;
  enforcedByGuardId?: string | null;
  enforcedGuardCode?: string | null;
  updatedAt: string;
}

export interface CreateKnowledgeRuleInput {
  scene?: TaskRuleScene | null;
  projectId?: string | null;
  scope?: 'global' | 'project';
  category?: 'skill' | 'rule' | 'template' | string;
  title: string;
  content: string;
  enabled?: boolean;
}

export interface UpdateKnowledgeRulePatch {
  scene?: TaskRuleScene | null;
  scope?: 'global' | 'project';
  category?: 'skill' | 'rule' | 'template' | string;
  title?: string;
  content?: string;
  enabled?: boolean;
}

export interface PromptTemplateItem {
  id: string;
  slug: string;
  code: string;
  title: string;
  name: string;
  role: string;
  description: string;
  content: string;
  variables: string[];
  version: number;
  enabled: boolean;
  isActive: boolean;
  isBuiltin?: boolean;
  projectId: string | null;
  scope: 'global' | 'project';
  createdAt: string;
  updatedAt: string;
}

export interface CreatePromptTemplateInput {
  slug?: string;
  code?: string;
  title?: string;
  name?: string;
  role: string;
  description?: string;
  content: string;
  variables?: string[];
  enabled?: boolean;
  isActive?: boolean;
  scope?: 'global' | 'project';
  projectId?: string | null;
  expectedVersion?: number;
}

export interface UpdatePromptTemplatePatch {
  slug?: string;
  code?: string;
  title?: string;
  name?: string;
  role?: string;
  description?: string;
  content?: string;
  variables?: string[];
  enabled?: boolean;
  isActive?: boolean;
  scope?: 'global' | 'project';
  projectId?: string | null;
  expectedVersion?: number;
}
