import type { PageLinkKind, PageLinkSource } from '@persim/shared';

export interface PageDbRow {
  id: string;
  project_id: string;
  requirement_id: string;
  endpoint_id: string | null;
  code: string;
  title: string;
  entry_file: string;
  sort_order: number;
  menu_path: string;
  canonical_key: string;
  source_page_id: string | null;
  confirmed_version: number;
  review_status: string;
  created_at: string;
  updated_at: string;
}

export interface EndpointDbRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  brand_color: string;
}

export interface RequirementDbRow {
  id: string;
  code: string;
  title: string;
  status: string;
  updated_at: string;
}

export interface PageLinkDbRow {
  rule_id?: string | null;
  id: string;
  project_id: string;
  source_page_id: string;
  target_page_id: string | null;
  target_canonical_key: string;
  target_code: string;
  trigger_label: string;
  link_type: PageLinkKind;
  origin: PageLinkSource;
  params_note: string;
  requirement_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtractedLink {
  targetCode: string;
  triggerLabel: string;
  linkTypeHint?: PageLinkKind;
  paramsNote: string;
}
