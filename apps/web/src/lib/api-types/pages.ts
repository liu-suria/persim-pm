import type { ConsistencyPageLint, DraftLintResult, DraftPair, PageItem } from '@persim/shared';

/** Requirement pages, working drafts and requirement consistency checks. */
export type DraftPairWithLint = DraftPair & {
  lint?: DraftLintResult;
};

export type EndpointKind = 'mobile' | 'desktop' | 'miniprogram' | 'h5' | 'tablet' | (string & {});

export type PageItemWithMeta = PageItem & {
  isReusable?: boolean;
  sortOrder?: number;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  changeRole?: 'new' | 'modified' | 'context' | (string & {});
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
};

export interface CreatePageInput {
  code?: string;
  title: string;
  endpointId?: string | null;
  entryFile?: string;
  initialHtml?: string;
  isReusable?: boolean;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  changeRole?: 'new' | 'modified' | 'context' | (string & {});
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
}

export interface UpdatePageInput {
  title?: string;
  code?: string;
  entryFile?: string;
  endpointId?: string | null;
  sortOrder?: number;
  isReusable?: boolean;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  changeRole?: 'new' | 'modified' | 'context' | (string & {});
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
}

export interface ClonePageInput {
  sourcePageId: string;
  title?: string;
  code?: string;
  menuPath?: string;
  endpointId?: string | null;
}

export interface ConfirmAllMilestonesResult {
  ok: boolean;
  confirmedCount: number;
  skippedCount: number;
  publicDomain: string | null;
}

export interface RequirementConsistencyIssue {
  severity: 'error' | 'warning' | 'info' | string;
  code?: string;
  category?: string;
  message: string;
  pageId?: string | null;
  pageTitle?: string;
  suggestion?: string;
}

export interface RequirementConsistencyResult {
  requirementId: string;
  requirementCode?: string;
  requirementTitle?: string;
  pageCount?: number;
  matchedTerms: string[];
  missingInPrd: string[];
  prdLint?: DraftLintResult;
  pageLints: ConsistencyPageLint[];
  ok: boolean;
  score?: number;
  status?: 'consistent' | 'warning' | 'mismatch' | string;
  checkedPages?: number;
  issues: RequirementConsistencyIssue[];
  summary?: string;
  checkedAt?: string;
}
