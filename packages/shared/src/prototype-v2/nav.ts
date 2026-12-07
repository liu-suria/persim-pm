import { VIEW_KEY_RE } from './contract.js';

export type NavRef =
  | { kind: 'page'; pageKey: string; view?: string; params: Record<string, string> }
  | { kind: 'view'; view: string; params: Record<string, string> }
  | { kind: 'back' }
  | { kind: 'external'; href: string };

export type NavParseErrorCode =
  | 'EMPTY'
  | 'INVALID_SCHEME'
  | 'INVALID_PAGE_KEY'
  | 'VERSIONED_PAGE_KEY'
  | 'INVALID_VIEW_KEY'
  | 'INVALID_EXTERNAL_URL';

export interface NavParseError {
  ok: false;
  code: NavParseErrorCode;
  message: string;
  raw: string;
}

export interface FrozenNavEntry {
  pageId: string;
  viewKey: string | null;
  reviewOnly?: boolean;
  forbidden?: boolean;
}

/** Snapshot-frozen navigation table keyed by [sourcePageId][anchor] (§4.3). */
export type FrozenNavIndex = Record<string, Record<string, FrozenNavEntry>>;

export interface PageCatalogView {
  key: string;
  isDefault?: boolean;
  reviewOnly?: boolean;
}

export interface PageCatalogEntry {
  pageId: string;
  familyKey: string;
  requirementId: string | null;
  versionNumber: number;
  confirmed: boolean;
  defaultView?: string | null;
  views?: readonly PageCatalogView[];
  forbidden?: boolean;
}

export interface PageCatalog {
  pages: readonly PageCatalogEntry[];
  /** Page IDs referenced by the source requirement via requirement_page_refs. */
  requirementPageRefIds?: ReadonlySet<string> | readonly string[];
}

export interface FlowCatalogNode {
  nodeId: string;
  pageId: string;
  familyKey: string;
  viewKey?: string | null;
  reviewOnly?: boolean;
  forbidden?: boolean;
}

export interface FlowCatalogEdge {
  fromNodeId: string;
  toNodeId: string;
}

export interface FlowCatalog {
  nodes: readonly FlowCatalogNode[];
  edges: readonly FlowCatalogEdge[];
  /** Optional draft catalog used when a target family is not in this flow (§2.3). */
  draftCatalog?: PageCatalog;
  requirementId?: string | null;
}

/** Three mutually exclusive navigation resolution contexts (§2.3). */
export type NavContext =
  | { mode: 'snapshot'; sourcePageId: string; anchor: string; navIndex: FrozenNavIndex }
  | { mode: 'flow'; sourcePageId: string; flowId: string; nodeId: string; catalog: FlowCatalog }
  | { mode: 'draft'; sourcePageId: string; requirementId: string | null; catalog: PageCatalog };

export type NavFailureReason = 'not_found' | 'ambiguous' | 'forbidden' | 'review_only';

export type NavResolution =
  | { ok: true; pageId: string; viewKey: string | null; params: Record<string, string>; via: string }
  | { ok: false; reason: NavFailureReason; candidates?: string[] };

/** v2 iframe postMessage payload for `suria:navigate-page` (§2.3). */
export interface NavigateMessageV2 {
  type: 'suria:navigate-page';
  v: 2;
  frameId?: string;
  sourceView?: string;
  ref: NavRef;
  params?: Record<string, string>;
  requestId?: string;
}

export interface PageFamilyIdentity {
  canonical_key?: string | null;
  base_code?: string | null;
  code: string;
}

export interface ViewTargetCandidate {
  key: string;
  legacyFile?: string | null;
  code?: string | null;
}

/**
 * Single-source-of-truth view resolver shared by server (`renderAtomicDocument`)
 * and web (`usePrototypeStageModel`). Resolves a `view_key`, `legacy_file` (e.g.
 * `detail.html`), or sub-view `code` deterministically without scattered `.html` patches.
 */
export function resolveViewTarget<T extends ViewTargetCandidate>(
  views: readonly T[],
  rawTarget: string | null | undefined,
  codeHint?: string | null
): T | undefined {
  const cleaned = (rawTarget ?? '')
    .trim()
    .split(/[?#]/)[0]
    .replace(/^\.\//, '')
    .toLowerCase();
  const base = cleaned.split('/').pop() ?? cleaned;
  const stem = base.endsWith('.html') ? base.slice(0, -5) : base;
  const codeLower = (codeHint ?? '').trim().toLowerCase();

  if (cleaned) {
    return (
      views.find(v => v.key.toLowerCase() === cleaned) ??
      views.find(v => (v.legacyFile ?? '').trim().toLowerCase() === cleaned) ??
      views.find(v => (v.legacyFile ?? '').trim().toLowerCase() === base) ??
      views.find(v => v.key.toLowerCase() === stem) ??
      views.find(v => v.key.toLowerCase().endsWith(`-${stem}`)) ??
      (codeLower ? views.find(v => (v.code ?? '').trim().toLowerCase() === codeLower) : undefined)
    );
  }
  if (codeLower) {
    return views.find(v => (v.code ?? '').trim().toLowerCase() === codeLower);
  }
  return undefined;
}

const PAGE_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VERSIONED_SUFFIX_RE = /-v\d+$/i;
const NAV_PARAM_PREFIX = 'data-nav-param-';

export function isNavParseError(value: NavRef | NavParseError): value is NavParseError {
  return 'ok' in value && value.ok === false;
}

/** Matches `LOWER(COALESCE(NULLIF(canonical_key,''), NULLIF(base_code,''), code))` in `flow-links.ts`. */
export function familyKey(page: PageFamilyIdentity): string {
  const canonical = page.canonical_key?.trim();
  if (canonical) return canonical.toLowerCase();
  const base = page.base_code?.trim();
  if (base) return base.toLowerCase();
  return page.code.trim().toLowerCase();
}

function extractNavParams(attrs: Record<string, string>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [rawKey, value] of Object.entries(attrs)) {
    const lowerKey = rawKey.toLowerCase();
    if (!lowerKey.startsWith(NAV_PARAM_PREFIX)) continue;
    const suffix = lowerKey.slice(NAV_PARAM_PREFIX.length);
    if (suffix) {
      params[suffix.replace(/-([a-z0-9])/gi, (_, ch: string) => ch.toUpperCase())] = value;
    }
  }
  return params;
}

function parseInlineQuery(query: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!query) return out;
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const k = eq >= 0 ? part.slice(0, eq) : part;
    const v = eq >= 0 ? part.slice(eq + 1) : '';
    if (!k) continue;
    try {
      out[decodeURIComponent(k)] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function parseError(code: NavParseErrorCode, message: string, raw: string): NavParseError {
  return { ok: false, code, message, raw };
}

/** Parses a `data-nav` attribute value plus sibling attributes (`data-nav-view`, `data-nav-param-*`). */
export function parseNavAttr(raw: string, attrs: Record<string, string> = {}): NavRef | NavParseError {
  const trimmed = raw.trim();
  if (!trimmed) return parseError('EMPTY', 'data-nav attribute must not be empty', raw);

  const lower = trimmed.toLowerCase();
  if (lower === 'back') return { kind: 'back' };

  if (lower.startsWith('https://') || lower.startsWith('external:')) {
    const href = lower.startsWith('external:') ? trimmed.slice('external:'.length).trim() : trimmed;
    if (!/^https:\/\/[^\s]+$/i.test(href)) {
      return parseError('INVALID_EXTERNAL_URL', `External navigation must be a valid https:// URL: ${raw}`, raw);
    }
    return { kind: 'external', href };
  }

  const attrParams = extractNavParams(attrs);

  if (lower.startsWith('page:')) {
    const body = trimmed.slice('page:'.length).trim();
    const qIdx = body.indexOf('?');
    const keyPart = (qIdx >= 0 ? body.slice(0, qIdx) : body).trim().toLowerCase();
    const inlineParams = qIdx >= 0 ? parseInlineQuery(body.slice(qIdx + 1)) : {};

    if (!keyPart) return parseError('INVALID_PAGE_KEY', 'Missing page family key after "page:"', raw);
    if (VERSIONED_SUFFIX_RE.test(keyPart)) {
      return parseError('VERSIONED_PAGE_KEY', `Page navigation must use family key without -vN suffix: "${keyPart}"`, raw);
    }
    if (!PAGE_KEY_RE.test(keyPart)) {
      return parseError('INVALID_PAGE_KEY', `Invalid page family key: "${keyPart}"`, raw);
    }

    const rawView = (attrs['data-nav-view'] ?? attrs['DATA-NAV-VIEW'] ?? '').trim().toLowerCase();
    if (rawView && !VIEW_KEY_RE.test(rawView)) {
      return parseError('INVALID_VIEW_KEY', `Invalid target view key: "${rawView}"`, raw);
    }

    const params = { ...inlineParams, ...attrParams };
    return rawView ? { kind: 'page', pageKey: keyPart, view: rawView, params } : { kind: 'page', pageKey: keyPart, params };
  }

  if (lower.startsWith('view:')) {
    const body = trimmed.slice('view:'.length).trim();
    const qIdx = body.indexOf('?');
    const viewPart = (qIdx >= 0 ? body.slice(0, qIdx) : body).trim().toLowerCase();
    const inlineParams = qIdx >= 0 ? parseInlineQuery(body.slice(qIdx + 1)) : {};

    if (!VIEW_KEY_RE.test(viewPart)) {
      return parseError('INVALID_VIEW_KEY', `Invalid view key: "${viewPart}"`, raw);
    }
    return { kind: 'view', view: viewPart, params: { ...inlineParams, ...attrParams } };
  }

  return parseError('INVALID_SCHEME', `Unsupported data-nav value: "${trimmed}"`, raw);
}

function resolvePageEntry(
  entry: PageCatalogEntry,
  requestedView: string | undefined,
  params: Record<string, string>,
  via: string,
): NavResolution {
  if (entry.forbidden) return { ok: false, reason: 'forbidden' };
  const viewKey = requestedView ?? entry.defaultView ?? null;
  if (entry.views && viewKey !== null) {
    const matchedView = entry.views.find((v) => v.key === viewKey);
    if (!matchedView) return { ok: false, reason: 'not_found' };
    if (matchedView.reviewOnly) return { ok: false, reason: 'review_only' };
  }
  return { ok: true, pageId: entry.pageId, viewKey, params, via };
}

function pickUniqueOrAmbiguous(
  candidates: readonly PageCatalogEntry[],
  requestedView: string | undefined,
  params: Record<string, string>,
  via: string,
): NavResolution | null {
  if (candidates.length === 0) return null;
  if (candidates.length > 1) return { ok: false, reason: 'ambiguous', candidates: candidates.map((c) => c.pageId) };
  return resolvePageEntry(candidates[0]!, requestedView, params, via);
}

function highestVersionSubset(entries: readonly PageCatalogEntry[]): PageCatalogEntry[] {
  if (entries.length === 0) return [];
  const maxVersion = entries.reduce((max, e) => (e.versionNumber > max ? e.versionNumber : max), -Infinity);
  return entries.filter((e) => e.versionNumber === maxVersion);
}

function resolveDraftPage(
  pageKey: string,
  requestedView: string | undefined,
  params: Record<string, string>,
  requirementId: string | null,
  catalog: PageCatalog,
  viaPrefix = '',
): NavResolution {
  const targetKey = pageKey.toLowerCase();
  const familyMatches = catalog.pages.filter((p) => p.familyKey.toLowerCase() === targetKey);
  if (familyMatches.length === 0) return { ok: false, reason: 'not_found' };

  if (requirementId) {
    const sameReq = familyMatches.filter((p) => p.requirementId === requirementId);
    const res1 = pickUniqueOrAmbiguous(sameReq, requestedView, params, `${viaPrefix}draft:same_requirement`);
    if (res1) return res1;

    if (catalog.requirementPageRefIds) {
      const refSet = catalog.requirementPageRefIds instanceof Set
        ? catalog.requirementPageRefIds
        : new Set(catalog.requirementPageRefIds);
      const refMatches = familyMatches.filter((p) => refSet.has(p.pageId));
      const res2 = pickUniqueOrAmbiguous(refMatches, requestedView, params, `${viaPrefix}draft:requirement_page_ref`);
      if (res2) return res2;
    }
  }

  const confirmed = highestVersionSubset(familyMatches.filter((p) => p.confirmed));
  const res3 = pickUniqueOrAmbiguous(confirmed, requestedView, params, `${viaPrefix}draft:highest_confirmed`);
  if (res3) return res3;

  const latest = highestVersionSubset(familyMatches);
  return (
    pickUniqueOrAmbiguous(latest, requestedView, params, `${viaPrefix}draft:highest_version`) ?? {
      ok: false,
      reason: 'not_found',
    }
  );
}

function resolveSamePageView(
  sourcePageId: string,
  view: string,
  params: Record<string, string>,
  catalog: PageCatalog | undefined,
  via: string,
): NavResolution {
  const source = catalog?.pages.find((p) => p.pageId === sourcePageId);
  if (source?.forbidden) return { ok: false, reason: 'forbidden' };
  if (source?.views) {
    const matched = source.views.find((v) => v.key === view);
    if (!matched) return { ok: false, reason: 'not_found' };
    if (matched.reviewOnly) return { ok: false, reason: 'review_only' };
  }
  return { ok: true, pageId: sourcePageId, viewKey: view, params, via };
}

function resolveFlowNode(
  node: FlowCatalogNode,
  requestedView: string | undefined,
  params: Record<string, string>,
  draftCatalog: PageCatalog | undefined,
  via: string,
): NavResolution {
  if (node.forbidden) return { ok: false, reason: 'forbidden' };
  if (node.reviewOnly) return { ok: false, reason: 'review_only' };
  const viewKey = requestedView ?? node.viewKey ?? null;
  const pageEntry = draftCatalog?.pages.find((p) => p.pageId === node.pageId);
  if (pageEntry) return resolvePageEntry(pageEntry, viewKey ?? undefined, params, via);
  return { ok: true, pageId: node.pageId, viewKey, params, via };
}

/**
 * Pure navigation resolver shared by server and web (§2.3).
 * `snapshot`, `flow`, and `draft` are mutually exclusive contexts; snapshot NEVER falls back.
 */
export function resolveNav(ref: NavRef, ctx: NavContext): NavResolution {
  if (ref.kind === 'external' || ref.kind === 'back') return { ok: false, reason: 'forbidden' };

  if (ctx.mode === 'snapshot') {
    const entry = ctx.navIndex[ctx.sourcePageId]?.[ctx.anchor];
    if (!entry) return { ok: false, reason: 'not_found' };
    if (entry.forbidden) return { ok: false, reason: 'forbidden' };
    if (entry.reviewOnly) return { ok: false, reason: 'review_only' };
    return { ok: true, pageId: entry.pageId, viewKey: entry.viewKey, params: ref.params, via: 'snapshot:nav_index' };
  }

  if (ref.kind === 'view') {
    const catalog = ctx.mode === 'draft' ? ctx.catalog : ctx.catalog.draftCatalog;
    return resolveSamePageView(ctx.sourcePageId, ref.view, ref.params, catalog, `${ctx.mode}:same_page_view`);
  }

  if (ctx.mode === 'draft') {
    return resolveDraftPage(ref.pageKey, ref.view, ref.params, ctx.requirementId, ctx.catalog);
  }

  // ctx.mode === 'flow'
  const targetKey = ref.pageKey.toLowerCase();
  const nodeById = new Map(ctx.catalog.nodes.map((n) => [n.nodeId, n]));
  const outgoingIds = new Set<string>();
  const outgoingMatches: FlowCatalogNode[] = [];
  for (const edge of ctx.catalog.edges) {
    if (edge.fromNodeId !== ctx.nodeId || outgoingIds.has(edge.toNodeId)) continue;
    const target = nodeById.get(edge.toNodeId);
    if (target && target.familyKey.toLowerCase() === targetKey) {
      outgoingIds.add(edge.toNodeId);
      outgoingMatches.push(target);
    }
  }
  if (outgoingMatches.length === 1) {
    return resolveFlowNode(outgoingMatches[0]!, ref.view, ref.params, ctx.catalog.draftCatalog, 'flow:outgoing_edge');
  }
  if (outgoingMatches.length > 1) {
    return { ok: false, reason: 'ambiguous', candidates: outgoingMatches.map((n) => n.pageId) };
  }

  const flowMatches = ctx.catalog.nodes.filter((n) => n.familyKey.toLowerCase() === targetKey);
  if (flowMatches.length === 1) {
    return resolveFlowNode(flowMatches[0]!, ref.view, ref.params, ctx.catalog.draftCatalog, 'flow:unique_node');
  }
  if (flowMatches.length > 1) {
    return { ok: false, reason: 'ambiguous', candidates: flowMatches.map((n) => n.pageId) };
  }

  if (ctx.catalog.draftCatalog) {
    return resolveDraftPage(
      ref.pageKey,
      ref.view,
      ref.params,
      ctx.catalog.requirementId ?? null,
      ctx.catalog.draftCatalog,
      'flow:fallback_',
    );
  }
  return { ok: false, reason: 'not_found' };
}
