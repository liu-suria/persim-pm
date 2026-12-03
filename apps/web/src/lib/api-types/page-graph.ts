import type { PageLinkKind, PageLinkSource } from '@persim/shared';

/** Page links, page lineage and menu paths (graph shapes come from @persim/shared). */
export interface CreatePageLinkInput {
  sourcePageId: string;
  targetPageId?: string;
  targetCode?: string;
  triggerLabel: string;
  linkType: PageLinkKind;
  paramsNote?: string;
}

export interface PageLineageVersion {
  id: string;
  code: string;
  title: string;
  entryFile: string;
  menuPath: string;
  canonicalKey: string;
  sourcePageId: string | null;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  requirementStatus: string;
  endpointId: string | null;
  endpointName: string;
  endpointKind: string;
  confirmedVersion: number;
  reviewStatus: string;
  createdAt: string;
  updatedAt: string;
  isCurrent: boolean;
}

export interface PageLineageUpstreamLink {
  linkId: string;
  sourcePageId: string;
  sourceCode: string;
  sourceTitle: string;
  sourceEndpointId: string | null;
  sourceEndpointName: string;
  sourceRequirementId: string;
  sourceRequirementCode: string;
  triggerLabel: string;
  linkType: PageLinkKind;
  origin: PageLinkSource;
  paramsNote: string;
}

export interface PageLineageDownstreamLink {
  linkId: string;
  targetPageId: string | null;
  targetCode: string;
  targetTitle: string;
  targetEndpointId: string | null;
  targetEndpointName: string;
  targetRequirementId: string;
  targetRequirementCode: string;
  triggerLabel: string;
  linkType: PageLinkKind;
  origin: PageLinkSource;
  paramsNote: string;
  broken: boolean;
}

export interface PageLineageResponse {
  page: PageLineageVersion;
  lineageVersions: PageLineageVersion[];
  upstream: PageLineageUpstreamLink[];
  downstream: PageLineageDownstreamLink[];
  crossEndLinks: Array<
    | ({ direction: 'upstream' } & PageLineageUpstreamLink)
    | ({ direction: 'downstream' } & PageLineageDownstreamLink)
  >;
}

export interface MenuPathsResponse {
  menuPathsByEndpoint: Record<string, string[]>;
}
