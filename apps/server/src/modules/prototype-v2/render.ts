import type { DatabaseSync } from 'node:sqlite';
import {
  assertShellProfile,
  defaultShellProfile,
  escapeHtml,
  shellContentSize,
  shellCssVars,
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
}

export interface RenderedAtomicDocument {
  html: string;
  csp: string;
  viewKey: string;
  shellProfile: ShellProfile;
  packageHash: string;
}

const DEFAULT_V2_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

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
  shellProfile: ShellProfile
): string {
  const vars = shellCssVars(shellProfile);
  const varDecls = Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');

  const isTouchShell =
    shellProfile.kind === 'mobile' ||
    shellProfile.kind === 'miniprogram' ||
    shellProfile.kind === 'h5';
  const scrollbarCss = isTouchShell
    ? 'html, body, * { scrollbar-width: none !important; -ms-overflow-style: none !important; }\nhtml::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }'
    : 'html, body, * { scrollbar-width: thin; scrollbar-color: rgba(100,116,139,.28) transparent; }\n*::-webkit-scrollbar { width: 6px; height: 6px; }\n*::-webkit-scrollbar-track { background: transparent; }\n*::-webkit-scrollbar-thumb { background: rgba(100,116,139,.28); border-radius: 999px; }\n*::-webkit-scrollbar-thumb:hover { background: rgba(100,116,139,.48); }';

  const chunks: string[] = [
    '@layer persim.reset, persim.tokens, persim.library, project.shared;',
    `@layer persim.reset {\n:root {\n${varDecls}\n}\n*, *::before, *::after { box-sizing: border-box; }\nhtml, body { margin: 0; padding: 0; }\n}`,
  ];

  if (endpointId) {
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

  chunks.push(scrollbarCss);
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
    if (mode === 'draft') {
      const row = db
        .prepare(
          `SELECT latest_version FROM shared_assets
           WHERE project_id = ? AND logical_path = ? AND status = 'active' AND latest_version >= 1`
        )
        .get(projectId, lp) as { latest_version: number } | undefined;
      if (row) map.set(lp, row.latest_version);
    }
  }
  return map;
}

function rewriteUrlsInHtml(
  db: DatabaseSync,
  html: string,
  projectId: string,
  pageId: string,
  packageId: string,
  sharedVersions: Map<string, number>,
  opts: { sharedBaseUrl?: string; assetBaseUrl?: string; inlinePackageAssets?: boolean }
): string {
  const sharedBase = (opts.sharedBaseUrl ?? `/api/projects/${encodeURIComponent(projectId)}/shared`).replace(/\/$/, '');
  const assetBase = (
    opts.assetBaseUrl ??
    `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/v2/assets`
  ).replace(/\/$/, '');

  // Rewrite persim:shared/<logicalPath> -> /api/projects/:id/shared/:version/<logicalPath>
  let out = html.replace(/persim:shared\/([a-z0-9./_-]+)/gi, (_match, rawPath: string) => {
    const lp = rawPath.toLowerCase();
    const ver = sharedVersions.get(lp);
    return `${sharedBase}/${ver ?? 'latest'}/${lp}`;
  });

  // Rewrite ./assets/<file> in HTML attributes & CSS url()
  out = out.replace(
    /((?:href|src|poster)\s*=\s*["']|url\(\s*["']?)\.\/assets\/([^"'\s)]+)/gi,
    (_match, prefix: string, rest: string) => {
      if (opts.inlinePackageAssets) {
        const cleanRest = rest.split(/[?#]/)[0];
        const pkgFile = readPackageFile(db, packageId, `assets/${cleanRest}`);
        if (pkgFile) {
          const mime = pkgFile.mime || 'application/octet-stream';
          return `${prefix}data:${mime};base64,${Buffer.from(pkgFile.bytes).toString('base64')}`;
        }
      }
      return `${prefix}${assetBase}/${rest}?pkg=${encodeURIComponent(packageId)}`;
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
  const endpointKind = (pageRow?.endpoint_kind ?? 'desktop') as EndpointKind;
  const shellProfile = resolveShellProfile(endpointKind, pageRow?.shell_profile_json);

  const viewRows = listPackageViews(db, opts.packageId);
  const views: RuntimeViewSpec[] = viewRows.map((v) => ({
    key: v.view_key,
    mount: v.mount_mode,
    reviewOnly: v.review_only === 1,
    scenario: v.scenario_json ? (JSON.parse(v.scenario_json) as Record<string, unknown>) : undefined,
  }));

  const requestedRaw = (opts.viewKey ?? '').trim();
  const requestedLower = requestedRaw.toLowerCase();
  const requestedBase = requestedLower.split('/').pop() ?? requestedLower;
  const requestedStem = requestedBase.endsWith('.html') ? requestedBase.slice(0, -5) : requestedBase;
  const matchedViewRow = requestedLower
    ? viewRows.find((v) => v.view_key.toLowerCase() === requestedLower) ??
      viewRows.find((v) => (v.legacy_file ?? '').trim().toLowerCase() === requestedLower) ??
      viewRows.find((v) => (v.legacy_file ?? '').trim().toLowerCase() === requestedBase) ??
      viewRows.find((v) => v.view_key.toLowerCase() === requestedStem) ??
      viewRows.find((v) => v.view_key.toLowerCase().endsWith('-' + requestedStem))
    : undefined;
  const activeView = matchedViewRow ? matchedViewRow.view_key : pkg.default_view;

  let rawHtml = new TextDecoder().decode(indexFile.bytes);
  rawHtml = fillPageIdentity(db, opts.projectId, endpointId, rawHtml);

  const sharedVersions = resolveSharedVersionMap(db, opts.projectId, opts.packageId, opts.mode, opts.pins);
  const deferredSharedScripts: string[] = [];
  if (opts.inlineSharedAssets) {
    // Inline resolved `persim:shared/*.css` (wrapped in @layer project.shared) in <head>
    rawHtml = rawHtml.replace(
      /<link\b[^>]*\bhref=(["'])persim:shared\/([^"']+)\1[^>]*>/gi,
      (full, _q: string, lp: string) => {
        const ver = sharedVersions.get(lp);
        if (!ver) return full;
        const resolved = resolveSharedAsset(db, opts.projectId, lp, ver);
        if (!resolved || resolved.asset.kind !== 'css') return full;
        const css = new TextDecoder().decode(resolved.bytes).replace(/<\/style/gi, '<\\/style');
        const isAdminShellCss = /^desktop\/admin-(?:tokens|layout|components)\.css$/i.test(lp);
        if (isAdminShellCss) {
          return `<style data-shared-asset="${escapeHtml(lp)}" data-version="${ver}">\n${css}\n</style>`;
        }
        return `<style data-shared-asset="${escapeHtml(lp)}" data-version="${ver}">\n@layer project.shared {\n${css}\n}\n</style>`;
      }
    );
    // Defer inlined `persim:shared/*.js` to end of <body> AFTER default <template> is mounted
    rawHtml = rawHtml.replace(
      /<script\b[^>]*\bsrc=(["'])persim:shared\/([^"']+)\1[^>]*>\s*<\/script>/gi,
      (full, _q: string, lp: string) => {
        const ver = sharedVersions.get(lp);
        if (!ver) return full;
        const resolved = resolveSharedAsset(db, opts.projectId, lp, ver);
        if (!resolved || resolved.asset.kind !== 'js') return full;
        const js = new TextDecoder().decode(resolved.bytes).replace(/<\/script/gi, '<\\/script');
        deferredSharedScripts.push(`<script data-shared-asset="${escapeHtml(lp)}" data-version="${ver}">\n${js}\n</script>`);
        return '';
      }
    );
  }
  rawHtml = rewriteUrlsInHtml(db, rawHtml, opts.projectId, opts.pageId, opts.packageId, sharedVersions, {
    sharedBaseUrl: opts.sharedBaseUrl,
    assetBaseUrl: opts.assetBaseUrl,
    inlinePackageAssets: Boolean(opts.inlineSharedAssets),
  });

  const layerStyles = buildLayerStyleBlock(db, opts.projectId, endpointId, shellProfile);
  const runtimeJs = buildL4RuntimeScript({
    pageId: opts.pageId,
    frameId: opts.frameId,
    defaultView: pkg.default_view,
    initialView: activeView,
    views,
  });
  const runtimeTag = `<script data-persim-runtime="l4">${runtimeJs.replace(/<\/script/gi, '<\\/script')}</script>`;
  const viewportMeta = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';

  let html = injectIntoHead(rawHtml, `${viewportMeta}\n${layerStyles}\n${runtimeTag}`);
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
  const libJs = endpointRuntimeJs(db, endpointId);
  if (libJs) html = withLibraryRuntime(html, libJs);

  return {
    html,
    csp: DEFAULT_V2_CSP,
    viewKey: activeView,
    shellProfile,
    packageHash: pkg.package_hash,
  };
}

/**
 * Minimal standalone device shell host page for `?frame=device` (§2.1).
 * Renders bezel, status bar, optional miniprogram capsule, content iframe, and home indicator outside the iframe.
 */
export function renderDeviceFrameShellHtml(opts: {
  title: string;
  iframeSrc: string;
  shell: ShellProfile;
}): string {
  const { shell } = opts;
  const content = shellContentSize(shell);
  const isLight = shell.statusbar === 'light';
  const fg = isLight ? '#ffffff' : '#0f172a';
  const bg = isLight ? '#0f172a' : '#ffffff';
  const showCapsule = shell.kind === 'miniprogram' && shell.capsule;

  const statusBarHtml =
    shell.safeTop > 0
      ? `<div class="persim-shell-status" style="height:${shell.safeTop}px;color:${fg};background:${bg};">
          <span class="time">9:41</span>
          <span class="indicators">5G · 100%</span>
        </div>`
      : '';

  const capsuleHtml = showCapsule
    ? `<div class="persim-shell-capsule" style="top:${shell.safeTop + 6}px;right:8px;width:${shell.capsuleInset - 12}px;height:${shell.capsuleHeight}px;" aria-hidden="true">
        <span>•••</span><span class="sep"></span><span>◎</span>
      </div>`
    : '';

  const homeHtml =
    shell.homeIndicator && shell.safeBottom > 0
      ? `<div class="persim-shell-home" style="height:${shell.safeBottom}px;background:${bg};"><span style="background:${fg};"></span></div>`
      : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title)}</title>
<style>
  html,body{margin:0;padding:0;min-height:100vh;background:#e2e8f0;display:grid;place-items:center;font-family:-apple-system,BlinkMacSystemFont,sans-serif;}
  .persim-device{position:relative;width:${shell.width}px;height:${shell.height}px;border-radius:${shell.safeTop > 0 ? 44 : 8}px;overflow:hidden;background:${bg};box-shadow:0 24px 60px rgba(15,23,42,.24),0 0 0 10px #0f172a;display:flex;flex-direction:column;}
  .persim-shell-status{display:flex;align-items:flex-end;justify-content:space-between;padding:0 24px 8px;font-size:13px;font-weight:600;flex:none;user-select:none;}
  .persim-shell-capsule{position:absolute;z-index:20;display:flex;align-items:center;justify-content:space-evenly;border-radius:999px;border:1px solid rgba(15,23,42,.14);background:rgba(255,255,255,.82);color:#0f172a;font-size:12px;backdrop-filter:blur(8px);pointer-events:none;}
  .persim-shell-capsule .sep{width:1px;height:14px;background:rgba(15,23,42,.18);}
  .persim-shell-iframe{width:${content.width}px;height:${content.height}px;border:0;flex:1 1 auto;display:block;background:#fff;}
  .persim-shell-home{display:flex;align-items:center;justify-content:center;flex:none;}
  .persim-shell-home span{width:134px;height:5px;border-radius:999px;opacity:.85;}
</style>
</head>
<body>
  <div class="persim-device" data-shell-kind="${escapeHtml(shell.kind)}">
    ${statusBarHtml}
    ${capsuleHtml}
    <iframe class="persim-shell-iframe" src="${escapeHtml(opts.iframeSrc)}" sandbox="allow-scripts allow-forms allow-modals allow-popups"></iframe>
    ${homeHtml}
  </div>
</body>
</html>`;
}
