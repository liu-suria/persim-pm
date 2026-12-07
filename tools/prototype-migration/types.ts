import type { EndpointKind } from '../../packages/shared/src/endpoint-kinds.js';
import type { MountMode, SharedAssetKind, StatusbarTone, ViewDescriptor } from '../../packages/shared/src/prototype-v2/contract.js';

export const COMPILER_VERSION = '2.0.0-p4';
export const RULES_VERSION = '2026.12.v1';

export type Archetype = 'single' | 'slice' | 'crud' | 'tabs' | 'scenario' | 'modern' | 'manual';

export type FileVerdict = 'entry' | 'view' | 'alias' | 'history_only' | 'orphan' | 'pending';

export type MigrationMode = 'dry_run' | 'shadow' | 'cutover';

export type BatchSelector = '0' | '1' | '2' | '3' | 'all';

export type PageResultStatus = 'ok' | 'needs_review' | 'approved' | 'failed' | 'skipped';

export interface PageRow {
  id: string;
  project_id: string;
  requirement_id: string | null;
  endpoint_id: string;
  endpoint_kind: EndpointKind;
  endpoint_name: string;
  code: string;
  base_code: string | null;
  canonical_key: string | null;
  title: string;
  entry_file: string;
  version_num: number;
  family_key: string;
}

export interface DeclaredEntry {
  code: string;
  title: string;
  file: string;
}

export interface CensusFile {
  relPath: string;
  absPath: string;
  sizeBytes: number;
  sha256: string;
  ext: string;
  isHtml: boolean;
  isNested: boolean;
  verdict: FileVerdict;
  verdictReason: string;
  targetViewKey?: string;
}

export interface MigrationIssue {
  code: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
  file?: string;
  viewKey?: string;
  detail?: Record<string, unknown>;
}

export interface SuriaScreenConfig {
  routesHash: string;
  routes: Record<string, string>;
  rawFile: string;
}

export interface PageCensus {
  page: PageRow;
  pageDir: string;
  dirExists: boolean;
  sourceFingerprint: string;
  declaredEntries: DeclaredEntry[];
  files: CensusFile[];
  htmlFiles: CensusFile[];
  archetype: Archetype;
  archetypeNotes: string[];
  mountMode: MountMode;
  screenConfig: SuriaScreenConfig | null;
  cssRefs: Array<{ fromFile: string; rawHref: string }>;
  jsRefs: Array<{ fromFile: string; rawSrc: string }>;
  issues: MigrationIssue[];
}

export interface SharedAssetCandidate {
  logicalPath: string;
  endpointKind: EndpointKind;
  kind: SharedAssetKind;
  rawSha256: string;
  cleanedBytes: Uint8Array;
  cleanedSha256: string;
  title: string;
  pageIds: string[];
  sourcePaths: string[];
  strippedImportant: number;
  removedChromeRules: number;
}

export interface LegacyAliasRecord {
  projectId: string;
  contextKey: string;
  oldRef: string;
  status: 'resolved' | 'archived' | 'dangling';
  targetPageId: string | null;
  targetView: string;
  confidence: 'exact' | 'family' | 'manual';
  evidence: Record<string, unknown>;
}

export interface NavRefRecord {
  ordinal: number;
  sourceView: string;
  kind: 'page' | 'view' | 'back' | 'external';
  targetPageKey: string;
  targetView: string;
  params: Record<string, string>;
  triggerLabel: string;
  anchor: string;
}

export interface SharedRefRecord {
  logicalPath: string;
  kind: SharedAssetKind;
  loadOrder: number;
}

export interface CompiledPageResult {
  page: PageRow;
  census: PageCensus;
  status: PageResultStatus;
  defaultView: string;
  statusbar: StatusbarTone;
  views: ViewDescriptor[];
  navRefs: NavRefRecord[];
  sharedRefs: SharedRefRecord[];
  packageFiles: Map<string, { bytes: Uint8Array; mimeType: string; sha256: string }>;
  indexHtml: string;
  indexHash: string;
  packageHash: string;
  metrics: {
    legacyFileCount: number;
    legacyHtmlCount: number;
    v2FileCount: number;
    viewCount: number;
    isolatedViewCount: number;
    chromeNodesRemoved: number;
    chromeCssRulesRemoved: number;
    importantStripped: number;
    sharedRefsCount: number;
    navRefsCount: number;
    indexBytes: number;
    totalV2Bytes: number;
  };
  issues: MigrationIssue[];
}

export function sha256Hex(data: Uint8Array | string): string {
  // Lazy-imported via node:crypto in callers or direct here:
  return cryptoHash(data);
}

import { createHash } from 'node:crypto';

function cryptoHash(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function mimeTypeForPath(filePath: string): string {
  const dot = filePath.lastIndexOf('.');
  const ext = dot >= 0 ? filePath.slice(dot + 1).toLowerCase() : '';
  switch (ext) {
    case 'html':
    case 'htm':
      return 'text/html; charset=utf-8';
    case 'css':
      return 'text/css; charset=utf-8';
    case 'js':
    case 'mjs':
      return 'application/javascript; charset=utf-8';
    case 'json':
      return 'application/json; charset=utf-8';
    case 'svg':
      return 'image/svg+xml';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'woff2':
      return 'font/woff2';
    case 'woff':
      return 'font/woff';
    case 'mp4':
      return 'video/mp4';
    default:
      return 'application/octet-stream';
  }
}

export function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}
