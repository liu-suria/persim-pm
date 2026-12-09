import type { DatabaseSync } from 'node:sqlite';
import {
  ATOMIC_RULES_VERSION,
  isNavParseError,
  normalizeViewTitle,
  parseNavAttr,
  type EndpointKind,
  type GateReport,
  type MountMode,
  type NavContext,
  type PackageManifestV2,
  type PageCatalog,
  type SharedAssetKind,
  type StatusbarTone,
  type ViewDescriptor,
} from '@persim/shared';
import { sha256 } from '../../utils/ids.js';
import { parseJsonObject, parseJsonOr } from '../../utils/json.js';
import {
  attrsRecord,
  elementLocation,
  getAttr,
  hasAttr,
  isElement,
  textContent,
  walkHtml,
  type HtmlDocument,
  type HtmlElement,
} from './ast-helpers.js';
import {
  runGate,
  sanitizeAtomicHtml,
  type GateNavRefInfo,
  type GateViewInfo,
} from './gate.js';
import {
  computePackageHash,
  mimeTypeForPath,
  type NewPackageFileInput,
  type NewPackageNavRefInput,
  type NewPackageSharedRefInput,
  type NewPackageViewInput,
} from './package-store.js';
import { listPublishedSharedAssets } from './shared-assets.js';

const ATOMIC_COMPILER_VERSION = '2.0.0';

export interface PrepareAtomicPageInput {
  projectId: string;
  pageId?: string;
  html: string;
  assets?: Record<string, Uint8Array>;
  endpointKind: EndpointKind;
  entries?: Record<string, unknown>;
  compilerVersion?: string;
  requirementId?: string | null;
  pageCatalog?: PageCatalog;
  navContext?: NavContext;
  /** Requirements the caller may see; the auto-loaded page catalog never reaches past them. */
  visibleRequirementIds?: ReadonlySet<string> | null;
  /**
   * View attributes a copied/imported head carries over where its HTML does not spell them out (a migrated
   * package records titles and review-only views in its view rows). Applied before the gate, so the gate
   * judges them (one default, the default not review-only, no navigation into a review-only view).
   */
  viewAttributes?: ReadonlyMap<string, ViewAttributes>;
}

export interface ViewAttributes {
  title?: string;
  reviewOnly?: boolean;
  isDefault?: boolean;
}

function applyViewAttributes(views: GateViewInfo[], attributes: ReadonlyMap<string, ViewAttributes>): void {
  const defaultKey = [...attributes].find(([key, a]) => a.isDefault === true && views.some((v) => v.key === key))?.[0];
  for (const view of views) {
    const a = attributes.get(view.key);
    if (a?.title !== undefined) view.title = normalizeViewTitle(a.title, view.key);
    if (a?.reviewOnly !== undefined) view.reviewOnly = a.reviewOnly;
    if (defaultKey !== undefined) view.isDefault = view.key === defaultKey;
  }
}

export interface PreparedAtomicPage {
  ok: boolean;
  sanitizedHtml: string;
  sanitizationActions: string[];
  packageFiles: Array<NewPackageFileInput & { blobHash: string; mime: string }>;
  packageHash: string;
  indexHash: string;
  defaultView: string;
  manifest: PackageManifestV2;
  manifestJson: string;
  views: NewPackageViewInput[];
  navRefs: NewPackageNavRefInput[];
  sharedRefs: NewPackageSharedRefInput[];
  report: GateReport;
}

function inferSharedKind(logicalPath: string, tag: string): SharedAssetKind {
  const lower = logicalPath.toLowerCase();
  if (lower.endsWith('.css') || tag === 'link') return 'css';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || tag === 'script') return 'js';
  if (lower.endsWith('.svg')) return 'svg';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.woff2') || lower.endsWith('.woff') || lower.endsWith('.ttf')) return 'font';
  return 'image';
}

function extractViews(doc: HtmlDocument): GateViewInfo[] {
  const templateViews: GateViewInfo[] = [];
  let scenarioScriptEl: HtmlElement | null = null;
  let pageTitle = 'Default';

  walkHtml(doc, (node) => {
    if (!isElement(node)) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'title') {
      const t = textContent(node).trim();
      if (t) pageTitle = normalizeViewTitle(t, 'Default');
    }
    if (tag === 'template' && hasAttr(node, 'data-view')) {
      const key = (getAttr(node, 'data-view') ?? '').trim().toLowerCase();
      const title = normalizeViewTitle(getAttr(node, 'data-view-title') ?? getAttr(node, 'title') ?? key, key);
      const isolated = hasAttr(node, 'data-isolated');
      const reviewOnly = hasAttr(node, 'data-review-only');
      const isDefault = hasAttr(node, 'data-default') || hasAttr(node, 'data-view-default');
      templateViews.push({
        key,
        title,
        mount: isolated ? 'isolated' : 'template',
        isDefault,
        reviewOnly,
      });
    }
    if (tag === 'script' && hasAttr(node, 'data-view-scenarios')) {
      scenarioScriptEl = node;
    }
  });

  // Scenario mount mode (§2.2)
  if (scenarioScriptEl !== null) {
    const raw = textContent(scenarioScriptEl).trim();
    const views: GateViewInfo[] = [];
    const invalid = Symbol('invalid');
    if (parseJsonOr<unknown>(raw, invalid) !== invalid) {
      const entries = Object.entries(parseJsonObject(raw));
      entries.forEach(([rawKey, val], idx) => {
        const key = rawKey.trim().toLowerCase();
        const obj = val && typeof val === 'object' ? (val as Record<string, unknown>) : {};
        const title = normalizeViewTitle(typeof obj.title === 'string' ? obj.title : '', key);
        const reviewOnly = obj.reviewOnly === true;
        const isDefault = obj.default === true || (idx === 0 && !entries.some(([, v]) => (v as Record<string, unknown>)?.default === true));
        views.push({
          key,
          title,
          mount: 'scenario',
          isDefault,
          reviewOnly,
          scenarioJson: JSON.stringify(val ?? {}),
        });
      });
    } else {
      // Invalid scenario JSON: create a placeholder so P2_VIEW_CONTRACT reports it cleanly
      views.push({
        key: 'default',
        title: pageTitle,
        mount: 'scenario',
        isDefault: true,
        reviewOnly: false,
        scenarioJson: raw || undefined,
      });
    }
    if (templateViews.length > 0) {
      return [...views, ...templateViews];
    }
    return views;
  }

  // Template mount mode
  if (templateViews.length > 0) {
    if (!templateViews.some((v) => v.isDefault)) {
      const firstInteractive = templateViews.find((v) => !v.reviewOnly) ?? templateViews[0]!;
      firstInteractive.isDefault = true;
    }
    return templateViews;
  }

  // Default static single-view page
  return [
    {
      key: 'default',
      title: pageTitle,
      mount: 'static',
      isDefault: true,
      reviewOnly: false,
    },
  ];
}

function extractNavAndShared(doc: HtmlDocument): {
  navRefs: GateNavRefInfo[];
  navRefInputs: NewPackageNavRefInput[];
  sharedRefs: Array<{ logicalPath: string; kind: SharedAssetKind; location: string }>;
  statusbar?: StatusbarTone;
} {
  const navRefs: GateNavRefInfo[] = [];
  const navRefInputs: NewPackageNavRefInput[] = [];
  const sharedRefs: Array<{ logicalPath: string; kind: SharedAssetKind; location: string }> = [];
  const seenShared = new Set<string>();
  let statusbar: StatusbarTone | undefined;
  let navOrdinal = 0;

  function visit(node: HtmlElement | HtmlDocument, currentView: string): void {
    walkHtml(node, (n) => {
      if (!isElement(n)) return;
      const tag = n.tagName.toLowerCase();
      const loc = elementLocation(n);

      if (tag === 'meta' && (getAttr(n, 'name') ?? '').toLowerCase() === 'persim:statusbar') {
        const content = (getAttr(n, 'content') ?? '').trim().toLowerCase();
        if (content === 'light' || content === 'dark') statusbar = content;
      }

      // Track view scope when descending into <template data-view="...">
      if (tag === 'template' && hasAttr(n, 'data-view')) {
        const viewKey = (getAttr(n, 'data-view') ?? '').trim().toLowerCase();
        const tplContent = (n as unknown as { content?: HtmlElement }).content;
        if (tplContent) visit(tplContent, viewKey);
        return false;
      }

      // Shared asset references
      for (const attrName of ['href', 'src'] as const) {
        const val = getAttr(n, attrName)?.trim();
        if (val && val.startsWith('persim:shared/')) {
          const logicalPath = val.slice('persim:shared/'.length).toLowerCase();
          if (logicalPath && !seenShared.has(logicalPath)) {
            seenShared.add(logicalPath);
            sharedRefs.push({ logicalPath, kind: inferSharedKind(logicalPath, tag), location: loc });
          }
        }
      }

      // data-nav declarations
      const rawNav = getAttr(n, 'data-nav');
      if (rawNav !== undefined) {
        const parsed = parseNavAttr(rawNav, attrsRecord(n));
        if (!isNavParseError(parsed)) {
          const anchor = (getAttr(n, 'data-nav-id') ?? '').trim();
          const triggerLabel = textContent(n).replace(/\s+/g, ' ').trim().slice(0, 120);
          navRefs.push({ raw: rawNav, sourceView: currentView, parsed, location: loc, anchor });
          navRefInputs.push({
            ordinal: navOrdinal++,
            sourceView: currentView,
            kind: parsed.kind,
            targetPageKey: parsed.kind === 'page' ? parsed.pageKey : '',
            targetView:
              parsed.kind === 'view' ? parsed.view : parsed.kind === 'page' ? (parsed.view ?? '') : '',
            paramsJson:
              parsed.kind === 'page' || parsed.kind === 'view' ? JSON.stringify(parsed.params) : '{}',
            triggerLabel,
            anchor,
          });
        }
      }
    });
  }

  visit(doc, '');
  return { navRefs, navRefInputs, sharedRefs, statusbar };
}

function loadActivePageCatalog(
  db: DatabaseSync,
  projectId: string,
  sourcePageId: string,
  visibleRequirementIds?: ReadonlySet<string> | null
): { requirementId: string | null; catalog: PageCatalog } | null {
  try {
    const rows = db
      .prepare(
        `SELECT id, code, base_code, version_num, requirement_id, confirmed_version
         FROM pages
         WHERE project_id = ? AND deleted_at IS NULL`
      )
      .all(projectId) as Array<{
        id: string;
        code: string;
        base_code: string | null;
        version_num: number | null;
        requirement_id: string | null;
        confirmed_version: number | null;
      }>;
    const sourceRow = rows.find((r) => r.id === sourcePageId);
    if (!sourceRow) return null;
    // A scoped caller must not learn from warnings whether pages outside its requirements exist.
    const visible = visibleRequirementIds
      ? rows.filter((r) => r.requirement_id !== null && visibleRequirementIds.has(r.requirement_id))
      : rows;
    const pages = visible.map((r) => {
      const rawBase = (r.base_code && r.base_code.trim()) || r.code;
      const familyKey = rawBase.replace(/-v\d+$/i, '').trim().toLowerCase();
      return {
        pageId: r.id,
        familyKey,
        requirementId: r.requirement_id ?? null,
        versionNumber: Number(r.version_num) || 1,
        confirmed: Number(r.confirmed_version) > 0,
      };
    });
    return {
      requirementId: sourceRow.requirement_id ?? null,
      catalog: { pages },
    };
  } catch {
    return null;
  }
}

/**
 * Pure preparation pipeline for atomic v2 pages (§6.2):
 * parse5 -> deterministic sanitization -> extract views/navRefs/sharedRefs -> run save-stage atomic gate.
 */
export function prepareAtomicPage(
  db: DatabaseSync | null,
  input: PrepareAtomicPageInput
): PreparedAtomicPage {
  const published = db ? listPublishedSharedAssets(db, input.projectId) : [];
  const publishedSharedPaths = new Set(published.map((a) => a.logicalPath));
  const publishedCssByHash = new Map<string, string>();
  for (const item of published) {
    if (item.kind === 'css' && !publishedCssByHash.has(item.blobHash)) {
      publishedCssByHash.set(item.blobHash, item.logicalPath);
    }
  }

  const sanitized = sanitizeAtomicHtml(input.html, publishedCssByHash);
  const extractedViews = extractViews(sanitized.doc);
  if (input.viewAttributes?.size) applyViewAttributes(extractedViews, input.viewAttributes);
  const { navRefs, navRefInputs, sharedRefs, statusbar } = extractNavAndShared(sanitized.doc);
  const assets = input.assets ?? {};

  const autoCatalog =
    db && input.pageId && !input.pageCatalog && !input.navContext
      ? loadActivePageCatalog(db, input.projectId, input.pageId, input.visibleRequirementIds)
      : null;

  const report = runGate('save', {
    html: sanitized.html,
    doc: sanitized.doc,
    assets,
    endpointKind: input.endpointKind,
    entries: input.entries,
    views: extractedViews,
    navRefs,
    sharedRefs: sharedRefs.map((r) => ({ logicalPath: r.logicalPath, location: r.location })),
    publishedSharedPaths,
    publishedCssByHash,
    pageId: input.pageId,
    requirementId: input.requirementId !== undefined ? input.requirementId : autoCatalog?.requirementId,
    pageCatalog: input.pageCatalog ?? autoCatalog?.catalog,
    navContext: input.navContext,
  });

  const indexBytes = new TextEncoder().encode(sanitized.html);
  const indexHash = sha256(indexBytes);
  const packageFiles: Array<NewPackageFileInput & { blobHash: string; mime: string }> = [
    {
      path: 'index.html',
      bytes: indexBytes,
      mime: 'text/html; charset=utf-8',
      blobHash: indexHash,
    },
  ];
  for (const [assetPath, bytes] of Object.entries(assets)) {
    packageFiles.push({
      path: assetPath,
      bytes,
      mime: mimeTypeForPath(assetPath),
      blobHash: sha256(bytes),
    });
  }

  const defaultView =
    extractedViews.find((v) => v.isDefault)?.key ?? extractedViews[0]?.key ?? 'default';
  const compilerVersion = input.compilerVersion ?? ATOMIC_COMPILER_VERSION;

  const viewDescriptors: ViewDescriptor[] = extractedViews.map((v) => ({
    key: v.key,
    title: v.title,
    mount: v.mount as MountMode,
    reviewOnly: v.reviewOnly,
    ...(v.scenarioJson ? { scenario: safeParseObject(v.scenarioJson) } : {}),
  }));

  const manifest: PackageManifestV2 = {
    format: 2,
    defaultView,
    views: viewDescriptors,
    ...(statusbar ? { statusbar } : {}),
    compilerVersion,
    rulesVersion: ATOMIC_RULES_VERSION,
  };
  const manifestJson = JSON.stringify(manifest);

  const packageHash = computePackageHash({
    formatVersion: 2,
    defaultView,
    files: packageFiles,
    manifestJson,
  });

  const views: NewPackageViewInput[] = extractedViews.map((v, idx) => ({
    viewKey: v.key,
    title: v.title,
    sortOrder: idx,
    mountMode: v.mount,
    scenarioJson: v.mount === 'scenario' ? (v.scenarioJson ?? '{}') : null,
    isDefault: v.isDefault,
    reviewOnly: v.reviewOnly,
  }));

  const sharedRefInputs: NewPackageSharedRefInput[] = sharedRefs.map((ref, idx) => ({
    logicalPath: ref.logicalPath,
    kind: ref.kind,
    loadOrder: idx,
  }));

  return {
    ok: report.ok,
    sanitizedHtml: sanitized.html,
    sanitizationActions: sanitized.actions,
    packageFiles,
    packageHash,
    indexHash,
    defaultView,
    manifest,
    manifestJson,
    views,
    navRefs: navRefInputs,
    sharedRefs: sharedRefInputs,
    report,
  };
}

function safeParseObject(json: string): Record<string, unknown> | undefined {
  const parsed = parseJsonOr<unknown>(json, undefined);
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
}
