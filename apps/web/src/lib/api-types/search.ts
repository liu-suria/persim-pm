import type { ProjectSummary, RequirementItem, SearchDevIssueRow, SearchFieldRow, SearchMilestoneRow, SearchPageRow, SearchPromptRow, SearchWorkOrderRow } from '@persim/shared';

/** Global search results and the cross-project to-do inbox. */
export interface SearchContractHit {
  id: string;
  projectId: string;
  projectName?: string;
  requirementId?: string | null;
  title?: string;
  name?: string;
  version?: string;
  status?: string;
  format?: string;
  endpointCount?: number;
  updatedAt?: string;
}

export interface GlobalSearchResult {
  rules?: import('@persim/shared').SearchRuleRow[];
  knowledge?: import('@persim/shared').SearchKnowledgeRow[];
  query?: string;
  projects: ProjectSummary[];
  requirements: (RequirementItem & { projectName?: string })[];
  pages: SearchPageRow[];
  milestones: SearchMilestoneRow[];
  workOrders: SearchWorkOrderRow[];
  devIssues: SearchDevIssueRow[];
  prompts: SearchPromptRow[];
  fields?: SearchFieldRow[];
  contracts?: SearchContractHit[];
}

export type SearchResults = GlobalSearchResult;

export interface TrashedProjectSummary extends ProjectSummary {
  deletedAt?: string | null;
}

export type TodoInboxKind =
  | 'work_order_review'
  | 'work_order_scope'
  | 'annotation'
  | 'outcome_review'
  | 'dev_issue'
  | string;

export interface TodoInboxItem {
  id: string;
  kind: TodoInboxKind;
  type?: string;
  projectId: string;
  projectName?: string;
  title: string;
  subtitle?: string;
  description?: string;
  priority?: string;
  status?: string;
  targetTab: string;
  targetId?: string | null;
  requirementId?: string | null;
  workOrderId?: string | null;
  pageId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TodosSummary {
  ownerDecisions?:number;
  openVerdicts?: number;
  total: number;
  workOrderReview: number;
  workOrderScope: number;
  annotations: number;
  outcomeReviews?: number;
  devIssues: number;
}

export interface TodosResponse {
  nextCursor?: string | null;
  items: TodoInboxItem[];
  total: number;
  summary: TodosSummary;
}
