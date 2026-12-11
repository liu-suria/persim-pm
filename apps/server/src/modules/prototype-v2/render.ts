import type { DatabaseSync } from 'node:sqlite';
import {
  assertShellProfile,
  defaultShellProfile,
  endpointFormFactor,
  escapeHtml,
  resolveViewTarget,
  shellCssVars,
  pageEndpointKind,
  type EndpointKind,
  type ShellProfile,
} from '@persim/shared';
import { loadSingleEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import {
  endpointRenderCss,
  endpointRuntimeJs,
  fillPageIdentity,
  withLibraryRuntime,
} from '../ui-library/render.js';
import { compileLibraryCss, getPublishedSnapshot } from '../ui-library/service.js';
import {
  listPackageSharedRefs,
  listPackageViews,
  readPackage,
  readPackageFile,
} from './package-store.js';
import { resolveSharedAsset } from './shared-assets.js';
import { buildL4RuntimeScript, type RuntimeViewSpec } from './runtime-script.js';
import { inlineSvgUseReferences } from './svg-use-inline.js';

export interface RenderAtomicDocumentOptions {
  projectId: string;
  pageId: string;
  packageId: string;
  viewKey?: string;
  mode: 'draft' | 'milestone' | 'snapshot';
  pins?: Record<string, { version: number; hash?: string }>;
  frameId?: string;
  assetBaseUrl?: string;
  sharedBaseUrl?: string;
  /** When true (used inside sandboxed CSP iframe delivery), inline resolved `persim:shared/*` CSS & JS directly. */
  inlineSharedAssets?: boolean;
  /** Frozen theme/library CSS captured in a published review snapshot (used in snapshot mode instead of live theme). */
  frozenThemeCss?: string;
  /** Frozen UI library runtime JS captured in a published review snapshot (used in snapshot mode instead of live runtime). */
  frozenRuntimeJs?: string;
}

export interface RenderedAtomicDocument {
  html: string;
  viewKey: string;
  /** Whether the requested view key named one of the package's views (else the default view rendered). */
  viewMatched: boolean;
  shellProfile: ShellProfile;
  packageHash: string;
}

function resolveShellProfile(
  endpointKind: EndpointKind,
  shellProfileJson: string | null | undefined
): ShellProfile {
  const base = defaultShellProfile(endpointKind);
  if (!shellProfileJson || shellProfileJson === '{}') return base;
  try {
    const parsed = JSON.parse(shellProfileJson);
    if (parsed && typeof parsed === 'object') {
      const merged: ShellProfile = { ...base, ...(parsed as Partial<ShellProfile>), kind: endpointKind };
      assertShellProfile(endpointKind, merged);
      return merged;
    }
  } catch {
    // Fall back to canonical default profile for the endpoint kind
  }
  return base;
}

function buildLayerStyleBlock(
  db: DatabaseSync,
  projectId: string,
  endpointId: string | null,
  shellProfile: ShellProfile,
  frozenThemeCss?: string
): string {
  const vars = shellCssVars(shellProfile);
  const varDecls = Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');

  const isTouchShell = endpointFormFactor(shellProfile.kind) === 'phone';
  const scrollbarCss = isTouchShell
    ? 'html, body, * { scrollbar-width: none !important; -ms-overflow-style: none !important; }\nhtml::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }'
    : 'html, body, * { scrollbar-width: thin; scrollbar-color: rgba(100,116,139,.28) transparent; }\n*::-webkit-scrollbar { width: 6px; height: 6px; }\n*::-webkit-scrollbar-track { background: transparent; }\n*::-webkit-scrollbar-thumb { background: rgba(100,116,139,.28); border-radius: 999px; }\n*::-webkit-scrollbar-thumb:hover { background: rgba(100,116,139,.48); }';

  const motionTokenDecls = [
    '  --spring-snap: linear(0, 0.0543, 0.1756, 0.3201, 0.4626, 0.59, 0.697, 0.7828, 0.8491, 0.8987, 0.9346, 0.9598, 0.977, 0.9883, 1);',
    '  --spring-snap-duration: 229ms;',
    '  --spring-glide: linear(0, 0.0361, 0.1235, 0.2385, 0.3627, 0.4835, 0.5936, 0.6895, 0.7703, 0.8365, 0.8895, 0.931, 0.9628, 0.9866, 1);',
    '  --spring-glide-duration: 320ms;',
    '  --spring-flow: linear(0, 0.0218, 0.0789, 0.1604, 0.2564, 0.3584, 0.4601, 0.5567, 0.6451, 0.7235, 0.7911, 0.8481, 0.895, 0.9329, 0.9629, 0.9862, 1);',
    '  --spring-flow-duration: 460ms;',
    '  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);',
    '  --ease-exit: cubic-bezier(0.3, 0, 0.8, 0.15);',
    '  --lh-tight: 1.2;',
    '  --lh-snug: 1.35;',
    '  --lh-body: 1.6;',
  ].join('\n');

  const compatAliasDecls = [
    '  --mf-primary: var(--brand-primary, var(--ui-primary, #cc1f1f));',
    '  --mobile-preview-gap: 12px;',
    '  --text-muted: var(--ui-text-secondary, #78716c);',
  ].join('\n');

  const reducedMotionCss = [
    '@media (prefers-reduced-motion: reduce) {',
    '  :root {',
    '    --spring-snap-duration: 1ms;',
    '    --spring-glide-duration: 1ms;',
    '    --spring-flow-duration: 1ms;',
    '  }',
    '}',
  ].join('\n');

  const chunks: string[] = [
    '@layer persim.reset, persim.tokens, persim.library, project.shared;',
    `@layer persim.reset {\n:root {\n${varDecls}\n${motionTokenDecls}\n${compatAliasDecls}\n}\n${reducedMotionCss}\n*, *::before, *::after { box-sizing: border-box; }\nhtml, body { margin: 0; padding: 0; }\nh1, h2, h3, h4 { text-wrap: balance; }\np { text-wrap: pretty; }\n:is(button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])):focus-visible { outline: 2px solid color-mix(in oklab, var(--ui-primary, #d95d39) 70%, transparent); outline-offset: 2px; }\n:is(button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])):focus:not(:focus-visible) { outline: none; }\n:is([data-overlay], dialog, .persim-modal-bd, .persim-drawer) { overscroll-behavior: contain; }\n.ui-hit-24, .ui-hit-44 { position: relative; }\n.ui-hit-24::after { content: ''; position: absolute; inset: -6px; }\n.ui-hit-44::after { content: ''; position: absolute; inset: -10px; }\n@media (prefers-reduced-motion: no-preference) { button:not(:disabled):active { scale: 0.97; } }${isTouchShell ? '' : `\n${scrollbarCss}`}\n}`,
  ];

  if (frozenThemeCss !== undefined) {
    const trimmed = frozenThemeCss.trim();
    if (trimmed) chunks.push(`@layer persim.tokens {\n${trimmed}\n}`);
  } else if (endpointId) {
    const kit = loadSingleEndpointStyleKit(db, projectId, endpointId);
    const snap = getPublishedSnapshot(db, endpointId);
    if (kit?.compiledCss?.trim()) {
      chunks.push(`@layer persim.tokens {\n${kit.compiledCss.trim()}\n}`);
    }
    if (snap) {
      const libCss = compileLibraryCss(snap.doc).trim();
      if (libCss) chunks.push(`@layer persim.library {\n${libCss}\n}`);
    } else if (!kit) {
      const fallbackCss = endpointRenderCss(db, projectId, endpointId)?.trim();
      if (fallbackCss) chunks.push(`@layer persim.tokens {\n${fallbackCss}\n}`);
    }
  }

  if (isTouchShell) {
    chunks.push(scrollbarCss);
  }
  return `<style data-persim-layers="v2">\n${chunks.join('\n')}\n</style>`;
}

function resolveSharedVersionMap(
  db: DatabaseSync,
  projectId: string,
  packageId: string,
  mode: 'draft' | 'milestone' | 'snapshot',
  pins?: Record<string, { version: number; hash?: string }>
): Map<string, number> {
  const map = new Map<string, number>();
  if (pins) {
    for (const [lp, pin] of Object.entries(pins)) {
      map.set(lp.toLowerCase(), pin.version);
    }
  }
  const refs = listPackageSharedRefs(db, packageId);
  for (const ref of refs) {
    const lp = ref.logical_path.toLowerCase();
    if (map.has(lp)) continue;
    const row = db
      .prepare(
        `SELECT latest_version FROM shared_assets
         WHERE project_id = ? AND logical_path = ? AND status = 'active' AND latest_version >= 1`
      )
      .get(projectId, lp) as { latest_version: number } | undefined;
    if (row) map.set(lp, row.latest_version);
  }
  return map;
}

function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function rewriteUrlsInHtml(
  db: DatabaseSync,
  html: string,
  projectId: string,
  pageId: string,
  packageId: string,
  sharedVersions: Map<string, number>,
  opts: { sharedBaseUrl?: string; assetBaseUrl?: string; inlinePackageAssets?: boolean; frozen?: boolean }
): string {
  const sharedBase = (opts.sharedBaseUrl ?? `/api/projects/${encodeURIComponent(projectId)}/shared`).replace(/\/$/, '');
  const assetBase = (
    opts.assetBaseUrl ??
    `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/v2/assets`
  ).replace(/\/$/, '');

  // Rewrite persim:shared/<logicalPath> -> /api/projects/:id/shared/:version/<logicalPath>
  let out = rewriteSharedRefs(html, sharedBase, sharedVersions, Boolean(opts.frozen));

  // Rewrite ./assets/<file> in HTML attributes & CSS url()
  out = out.replace(
    /((?:href|src|poster)\s*=\s*["']|url\(\s*["']?)\.\/assets\/([^"'\s)]+)/gi,
    (_match, prefix: string, rest: string) => {
      // `icons.svg?v=2#approve`: the package query joins the reference's own query, and the fragment stays last.
      const hashAt = rest.indexOf('#');
      const fragment = hashAt < 0 ? '' : rest.slice(hashAt);
      const beforeHash = hashAt < 0 ? rest : rest.slice(0, hashAt);
      const queryAt = beforeHash.indexOf('?');
      const file = queryAt < 0 ? beforeHash : beforeHash.slice(0, queryAt);
      const query = queryAt < 0 ? '' : beforeHash.slice(queryAt + 1);
      if (opts.inlinePackageAssets) {
        // A percent-encoded reference (`body%2Dregular.woff2`) names the file the browser would ask for decoded.
        const pkgFile = readPackageFile(db, packageId, `assets/${file}`) ?? readPackageFile(db, packageId, `assets/${decodedPath(file)}`);
        if (pkgFile) {
          const mime = pkgFile.mime || 'application/octet-stream';
          return `${prefix}data:${mime};base64,${Buffer.from(pkgFile.bytes).toString('base64')}${fragment}`;
        }
      }
      return `${prefix}${assetBase}/${file}?${query ? query + '&' : ''}pkg=${encodeURIComponent(packageId)}${fragment}`;
    }
  );

  return out;
}

function injectIntoHead(html: string, headPrefix: string): string {
  const headOpen = /<head\b[^>]*>/i.exec(html);
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length;
    return `${html.slice(0, at)}\n${headPrefix}\n${html.slice(at)}`;
  }
  const htmlOpen = /<html\b[^>]*>/i.exec(html);
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${headPrefix}</head>${html.slice(at)}`;
  }
  return `<!doctype html><html><head>${headPrefix}</head><body>${html}</body></html>`;
}

/**
 * Renders an atomic v2 page package into a complete iframe-ready HTML document (§6.2, §2.5, §4.2).
 */
export function renderAtomicDocument(
  db: DatabaseSync,
  opts: RenderAtomicDocumentOptions
): RenderedAtomicDocument {
  const pkg = readPackage(db, opts.packageId);
  if (!pkg || pkg.page_id !== opts.pageId || pkg.project_id !== opts.projectId) {
    throw new Error(`Atomic package "${opts.packageId}" not found for page "${opts.pageId}"`);
  }

  const indexFile = readPackageFile(db, opts.packageId, 'index.html');
  if (!indexFile) {
    throw new Error(`Atomic package "${opts.packageId}" is missing index.html`);
  }

  const pageRow = db
    .prepare(
      `SELECT p.id, p.endpoint_id, e.kind AS endpoint_kind, e.shell_profile_json
       FROM pages p
       LEFT JOIN endpoints e ON e.id = p.endpoint_id
       WHERE p.id = ? AND p.project_id = ?`
    )
    .get(opts.pageId, opts.projectId) as
    | { id: string; endpoint_id: string | null; endpoint_kind: string | null; shell_profile_json: string | null }
    | undefined;

  const endpointId = pageRow?.endpoint_id ?? null;
  const endpointKind = pageEndpointKind(pageRow?.endpoint_kind);
  const shellProfile = resolveShellProfile(endpointKind, pageRow?.shell_profile_json);

  const viewRows = listPackageViews(db, opts.packageId);
  const views: RuntimeViewSpec[] = viewRows.map((v) => ({
    key: v.view_key,
    mount: v.mount_mode,
    reviewOnly: v.review_only === 1,
    scenario: v.scenario_json ? (JSON.parse(v.scenario_json) as Record<string, unknown>) : undefined,
  }));

  const matchedViewRow = resolveViewTarget(
    viewRows.map(v => ({ key: v.view_key, row: v })),
    opts.viewKey
  );
  const activeView = matchedViewRow ? matchedViewRow.key : pkg.default_view;

  let rawHtml = new TextDecoder().decode(indexFile.bytes);
  rawHtml = fillPageIdentity(db, opts.projectId, endpointId, rawHtml);

  const sharedVersions = resolveSharedVersionMap(db, opts.projectId, opts.packageId, opts.mode, opts.pins);
  const sharedBase = (opts.sharedBaseUrl ?? `/api/projects/${encodeURIComponent(opts.projectId)}/shared`).replace(
    /\/$/,
    ''
  );
  const isSnapshot = opts.mode === 'snapshot';
  const inlinedSharedStyles: string[] = [];
  const deferredSharedScripts: string[] = [];
  if (opts.inlineSharedAssets) {
    // Hoist all resolved `persim:shared/*.css` into `@layer project.shared` BEFORE page `<style>`
    // so cascade order is deterministic regardless of `<link>` vs `<style>` order in source HTML.
    rawHtml = rawHtml.replace(
      /<link\b[^>]*\bhref=(["'])persim:shared\/([^"']+)\1[^>]*>/gi,
      (full, _q: string, lp: string) => {
        const key = lp.toLowerCase();
        const ver = sharedVersions.get(key);
        if (!ver) return full;
        const resolved = resolveSharedAsset(db, opts.projectId, key, ver);
        if (!resolved || resolved.asset.kind !== 'css') return full;
        const css = rewriteSharedRefs(new TextDecoder().decode(resolved.bytes), sharedBase, sharedVersions, isSnapshot)
          .replace(/<\/style/gi, '<\\/style');
        inlinedSharedStyles.push(
          `<style data-shared-asset="${escapeHtml(key)}" data-version="${ver}">\n@layer project.shared {\n${css}\n}\n</style>`
        );
        return '';
      }
    );
    // Defer inlined `persim:shared/*.js` to end of <body> AFTER default <template> is mounted
    rawHtml = rawHtml.replace(
      /<script\b[^>]*\bsrc=(["'])persim:shared\/([^"']+)\1[^>]*>\s*<\/script>/gi,
      (full, _q: string, lp: string) => {
        const key = lp.toLowerCase();
        const ver = sharedVersions.get(key);
        if (!ver) return full;
        const resolved = resolveSharedAsset(db, opts.projectId, key, ver);
        if (!resolved || resolved.asset.kind !== 'js') return full;
        const js = rewriteSharedRefs(new TextDecoder().decode(resolved.bytes), sharedBase, sharedVersions, isSnapshot)
          .replace(/<\/script/gi, '<\\/script');
        deferredSharedScripts.push(`<script data-shared-asset="${escapeHtml(key)}" data-version="${ver}">\n${js}\n</script>`);
        return '';
      }
    );
  } else {
    // External mode: preserve identical cascade priority with inline mode by wrapping shared CSS
    // `<link>` tags into `@import url(...) layer(project.shared);` hoisted before page `<style>`.
    rawHtml = rawHtml.replace(
      /<link\b[^>]*\bhref=(["'])persim:shared\/([^"']+)\1[^>]*>/gi,
      (full, _q: string, lp: string) => {
        const key = lp.toLowerCase();
        const isStylesheet =
          /\brel\s*=\s*(?:["']stylesheet["']|stylesheet(?=[\s/>]))/i.test(full) ||
          (!/\brel\s*=/i.test(full) && key.endsWith('.css'));
        if (!isStylesheet) return full;
        const ver = sharedVersions.get(key);
        const resolvedUrl = sharedAssetUrl(sharedBase, ver, key, isSnapshot);
        inlinedSharedStyles.push(
          `<style data-persim-shared="${escapeHtml(key)}">@import url("${resolvedUrl.replace(/["\\\r\n]/g, '')}") layer(project.shared);</style>`
        );
        return '';
      }
    );
  }
  if (opts.inlineSharedAssets) {
    // A sprite `<use>` cannot load the data: URL the asset rewrite below would give it: inline its symbol.
    rawHtml = inlineSvgUseReferences(rawHtml, file => {
      const svg = /\.svg$/i.test(file)
        ? (readPackageFile(db, opts.packageId, `assets/${file}`) ?? readPackageFile(db, opts.packageId, `assets/${decodedPath(file)}`))
        : undefined;
      return svg ? new TextDecoder().decode(svg.bytes) : undefined;
    });
  }
  rawHtml = rewriteUrlsInHtml(db, rawHtml, opts.projectId, opts.pageId, opts.packageId, sharedVersions, {
    sharedBaseUrl: opts.sharedBaseUrl,
    assetBaseUrl: opts.assetBaseUrl,
    inlinePackageAssets: Boolean(opts.inlineSharedAssets),
    frozen: opts.mode === 'snapshot',
  });

  const layerStyles = buildLayerStyleBlock(
    db,
    opts.projectId,
    endpointId,
    shellProfile,
    isSnapshot ? opts.frozenThemeCss : undefined
  );
  const runtimeJs = buildL4RuntimeScript({
    pageId: opts.pageId,
    frameId: opts.frameId,
    defaultView: pkg.default_view,
    initialView: activeView,
    views,
  });
  const runtimeTag = `<script data-persim-runtime="l4">${runtimeJs.replace(/<\/script/gi, '<\\/script')}</script>`;
  const viewportMeta = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';

  const sharedStylesBlock = inlinedSharedStyles.length > 0 ? `\n${inlinedSharedStyles.join('\n')}` : '';
  let html = injectIntoHead(rawHtml, `${viewportMeta}\n${layerStyles}${sharedStylesBlock}\n${runtimeTag}`);
  if (deferredSharedScripts.length > 0) {
    const preScripts = `<script data-persim-mount-dom>window.persim&&window.persim.__mountDomOnly&&window.persim.__mountDomOnly();</script>\n${deferredSharedScripts.join('\n')}`;
    const bodyStart = /<body\b[^>]*>/i.exec(html);
    const bodyScript = bodyStart
      ? /<script\b/i.exec(html.slice(bodyStart.index + bodyStart[0].length))
      : null;
    if (bodyStart && bodyScript) {
      const insertAt = bodyStart.index + bodyStart[0].length + bodyScript.index;
      html = `${html.slice(0, insertAt)}\n${preScripts}\n${html.slice(insertAt)}`;
    } else {
      const bodyCloseIdx = html.toLowerCase().lastIndexOf('</body>');
      if (bodyCloseIdx !== -1) {
        html = `${html.slice(0, bodyCloseIdx)}\n${preScripts}\n${html.slice(bodyCloseIdx)}`;
      } else {
        html = `${html}\n${preScripts}`;
      }
    }
  }
  const libJs =
    isSnapshot && opts.frozenRuntimeJs !== undefined
      ? opts.frozenRuntimeJs
      : endpointRuntimeJs(db, endpointId);
  if (libJs) html = withLibraryRuntime(html, libJs);

  return {
    html,
    viewKey: activeView,
    viewMatched: Boolean(matchedViewRow),
    shellProfile,
    packageHash: pkg.package_hash,
  };
}
/** Every `persim:shared/<path>` the renderer rewrites, anywhere in the document (markup, styles, scripts). */
const SHARED_REF_RE = /persim:shared\/([a-z0-9./_-]+)/gi;

/**
 * The URL a shared reference renders to. A release (frozen) shows only the versions it pinned: an unpinned
 * reference gets a version segment the server always refuses, so it never starts showing a later publish.
 */
function sharedAssetUrl(sharedBase: string, version: number | undefined, logicalPath: string, frozen: boolean): string {
  return `${sharedBase}/${version ?? (frozen ? 'unpinned' : 'latest')}/${logicalPath}`;
}

function rewriteSharedRefs(
  text: string,
  sharedBase: string,
  sharedVersions: Map<string, number>,
  frozen: boolean
): string {
  return text.replace(SHARED_REF_RE, (_match, rawPath: string) => {
    const lp = rawPath.toLowerCase();
    return sharedAssetUrl(sharedBase, sharedVersions.get(lp), lp, frozen);
  });
}

/** The shared asset paths (lower case) a document loads, exactly as the renderer finds them. */
export function sharedRefsInHtml(html: string): string[] {
  return [...new Set([...html.matchAll(SHARED_REF_RE)].map(match => match[1]!.toLowerCase()))];
}

