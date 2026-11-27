/**
 * Page graph service (v2.7.13: split by responsibility, this barrel keeps import paths stable).
 * - page-graph-types.ts  DB rows and response shapes
 * - link-scan.ts         HTML link extraction + auto_scan page_links sync
 * - menu-tree.ts         menu tree + menu blueprint
 * - graph-queries.ts     project graph, page lineage / impact, work-order context
 */
export type {
  EndpointMenuTree,
  MenuTreeNode,
  PageGraphEdge,
  PageGraphNode,
  PageLinkOrigin,
  PageLinkType
} from './page-graph-types.js';
export { extractHtmlPageLinks, normalizeCanonicalKey, syncAutoPageLinksForPage } from './link-scan.js';
export { buildMenuBlueprint } from './menu-tree.js';
export { buildProjectPageGraph, getPageLineageAndImpact, getWorkOrderPageGraphContext } from './graph-queries.js';
