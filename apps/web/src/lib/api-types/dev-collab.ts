import type { ContractAckRecord, ContractAlignmentRecord, ContractDiffRecord, ContractPathRecord } from '@persim/shared';

/** Developer collaboration: API contracts and dev issues. */
export interface ApiContractItem {
  specHash: string;
  id: string;
  projectId: string;
  requirementId: string | null;
  title: string;
  name: string;
  version: string;
  status?: 'draft' | 'published' | 'deprecated';
  format: 'json' | 'yaml';
  specFormat: string;
  specText: string;
  specContent: string;
  endpointCount?: number;
  pathsSummary: ContractPathRecord[];
  paths?: string[];
  alignment?: ContractAlignmentRecord;
  diff?: ContractDiffRecord;
  acks?: ContractAckRecord[];
  createdAt?: string;
  updatedAt: string;
}

export interface PublishContractInput {
  title?: string;
  name?: string;
  version?: string;
  requirementId?: string | null;
  format?: 'json' | 'yaml';
  specFormat?: string;
  specText?: string;
  specContent?: string;
  status?: 'draft' | 'published' | 'deprecated';
}

export type CreateContractInput = PublishContractInput;

export interface UpdateContractPatch {
  title?: string;
  name?: string;
  version?: string;
  format?: 'json' | 'yaml';
  specFormat?: string;
  specText?: string;
  specContent?: string;
  status?: 'draft' | 'published' | 'deprecated';
}

// v2.7.13: tracks, categories and statuses are project dictionaries on the server, so custom
// keys (and the built-in 'in_progress' status) reach the client; keep the known keys as hints.
export type DevIssueTrack = 'product' | 'frontend' | 'backend' | 'qa' | 'design' | (string & {});

export type DevIssueCategory = 'clarification' | 'bug' | 'api_gap' | 'ux_change' | (string & {});

export type DevIssueStatus = 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed' | (string & {});

export interface DevIssueItem {
  id: string;
  projectId: string;
  requirementId: string | null;
  pageId: string | null;
  fromTrack?: DevIssueTrack;
  toTrack?: DevIssueTrack;
  category: DevIssueCategory;
  title: string;
  description?: string;
  body?: string;
  status: DevIssueStatus;
  /** Never sent by the server (v2.7.13); kept optional for older callers. */
  reporter?: string;
  workOrderId?: string | null;
  linkedWorkOrderId?: string | null;
  reply?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDevIssueInput {
  fromTrack: DevIssueTrack;
  toTrack: DevIssueTrack;
  category: DevIssueCategory;
  title: string;
  description?: string;
  body?: string;
  requirementId?: string | null;
  pageId?: string | null;
  reporter?: string;
}
