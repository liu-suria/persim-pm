import {
  ATOMIC_MAX_ASSET_BYTES,
  ATOMIC_MAX_INDEX_HTML_BYTES,
  ATOMIC_MAX_PACKAGE_BYTES,
  ATOMIC_RULES_VERSION,
  ATOMIC_RULE_BY_ID,
  VIEW_KEY_RE,
  isAllowedAssetPath,
  isAtomicControlId,
  isNavParseError,
  parseNavAttr,
  resolveNav,
  ruleSeverityAtStage,
  type AtomicRuleId,
  type EndpointKind,
  type GateIssue,
  type GateReport,
  type GateStage,
  type MountMode,
  type NavContext,
  type NavRef,
  type PageCatalog,
} from '@persim/shared';
import { sha256 } from '../../utils/ids.js';
import {
  attrsRecord,
  elementLocation,
  getAttr,
  hasAttr,
  inspectCss,
  inspectJs,
  isElement,
  parseHtmlDoc,
  textContent,
  walkHtml,
  type HtmlDocument,
  type HtmlElement,
} from './ast-helpers.js';
import {
  checkIdsInSubtree,
  isStatusbarLike,
  sanitizeAtomicHtml,
  type SanitizeResult,
} from './sanitize.js';

export { sanitizeAtomicHtml, type SanitizeResult };

export interface GateViewInfo {
  key: string;
  title: string;
  mount: MountMode;
  isDefault: boolean;
  reviewOnly: boolean;
  scenarioJson?: string | null;
}

export interface GateNavRefInfo {
  raw: string;
  sourceView: string;
  parsed: NavRef;
  location: string;
  anchor: string;
}

export interface GateArtifact {
  html: string;
  doc?: HtmlDocument;
  assets: Record<string, Uint8Array>;
  endpointKind: EndpointKind;
  entries?: Record<string, unknown>;
  views: GateViewInfo[];
  navRefs: GateNavRefInfo[];
  sharedRefs: Array<{ logicalPath: string; location: string }>;
  publishedSharedPaths: ReadonlySet<string>;
  publishedCssByHash?: ReadonlyMap<string, string>;
  pageId?: string;
  requirementId?: string | null;
  pageCatalog?: PageCatalog;
  navContext?: NavContext;
}

const CAPSULE_CLASS_RE = /\b(?:wx-capsule|mp-capsule|miniprogram-capsule|wechat-capsule|persim-capsule)\b/i;
const LEGACY_WRAPPER_RE = /(?:data-review-mobile|suria-viewport-root|page-toolbar-host|--mobile-preview-width)/i;
const HEADER_CLASS_RE = /\b(?:nav-bar|navbar|top-bar|topbar|page-header|app-header|header-bar|mp-header)\b/i;
const VERSIONED_SUFFIX_RE = /-v\d+$/i;
const HTML_FILE_HREF_RE = /(?:^|\/)[^/\s?#]+\.html?(?:[?#].*)?$/i;
const INLINE_EVENT_RE = /^on[a-z]+$/i;
// Pure v2: views switch through data-nav / window.persim.nav, never a ?entry= query or a location jump.
const QUERY_VIEW_RE = /(?:^|[?&])entry=/i;
const LOCATION_NAV_RE = /\blocation\s*(?:\.\s*(?:href\s*=(?!=)|assign\s*\(|replace\s*\()|=(?!=))/;
/** The v1 parent bridge: pages talk to the stage only through window.persim (which posts the v2 message). */
const V1_NAV_MESSAGE_RE = /suria:navigate-page|__SURIA_NAVIGATE__/;
/** Drops line and block comments, so a note that mentions the old bridge is not taken for a use of it. */
function withoutJsComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}
const SCRIPT_QUERY_VIEW_RE = /[?&]entry=|\.\s*(?:get|set|has)\s*\(\s*["']entry["']/;
const ABS_PATH_RE = /(?:^\/project-assets\/|[?&]v=[^&#\s]+|\.\.\/)/i;
/** Loopback hosts and v1 grant-token asset paths only work on the machine that rendered them. */
const LOCAL_ONLY_URL_RE =
  /(?:^(?:[a-z][a-z0-9+.-]*:)?\/\/(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)|__prototype-assets\/)/i;
const isForbiddenPath = (ref: string): boolean => ABS_PATH_RE.test(ref) || LOCAL_ONLY_URL_RE.test(ref);

function addIssue(
  errors: GateIssue[],
  warnings: GateIssue[],
  stage: GateStage,
  endpointKind: EndpointKind,
  ruleId: AtomicRuleId,
  message?: string,
  location?: string
): void {
  const spec = ATOMIC_RULE_BY_ID.get(ruleId);
  if (!spec || !spec.stages.includes(stage)) return;
  if (spec.endpointKinds && !(spec.endpointKinds as readonly string[]).includes(endpointKind)) return;
  const severity = ruleSeverityAtStage(spec, stage);
  const issue: GateIssue = {
    ruleId,
    severity,
    stage,
    message: message ?? spec.message,
    fixHint: spec.fixHint,
    ...(location ? { location } : {}),
  };
  if (severity === 'error') errors.push(issue);
  else warnings.push(issue);
}

/** Runs all 21 atomic prototype v2 gate rules for the given stage (§7). */
export function runGate(stage: GateStage, artifact: GateArtifact): GateReport {
  return inspectGate(stage, artifact).report;
}

/**
 * The package-local resources (`assets/...`, without a leading `./`) an index.html references, found by the
 * same walk P2_ASSET_CLOSURE checks: href/src/poster/srcset attributes, inline styles, <style> url()/@import
 * and script string literals. Shared refs (`persim:shared/...`) and external URLs are not package-local.
 */
export function localAssetReferences(html: string): string[] {
  const { localAssetRefs } = inspectGate('save', {
    html,
    assets: {},
    endpointKind: 'desktop',
    views: [],
    navRefs: [],
    sharedRefs: [],
    publishedSharedPaths: new Set(),
  });
  return [...new Set(localAssetRefs.map(ref => ref.ref))];
}

function inspectGate(
  stage: GateStage,
  artifact: GateArtifact
): { report: GateReport; localAssetRefs: ReadonlyArray<{ ref: string; loc: string }> } {
  const errors: GateIssue[] = [];
  const warnings: GateIssue[] = [];
  const doc = artifact.doc ?? parseHtmlDoc(artifact.html);
  const emit = (ruleId: AtomicRuleId, msg?: string, loc?: string) =>
    addIssue(errors, warnings, stage, artifact.endpointKind, ruleId, msg, loc);

  // 1. P2_SINGLE_HTML & P2_NO_LOCAL_CSS_COPY & P2_SIZE on package files
  if (artifact.entries && Object.keys(artifact.entries).length > 0) {
    emit('P2_SINGLE_HTML', 'Multi-file "entries" map is forbidden in atomic v2 packages');
  }
  const indexBytes = Buffer.byteLength(artifact.html, 'utf8');
  if (indexBytes > ATOMIC_MAX_INDEX_HTML_BYTES) {
    emit('P2_SIZE', `index.html size (${indexBytes} B) exceeds limit (${ATOMIC_MAX_INDEX_HTML_BYTES} B)`, 'index.html');
  }
  let totalBytes = indexBytes;
  for (const [assetPath, bytes] of Object.entries(artifact.assets)) {
    totalBytes += bytes.byteLength;
    const lower = assetPath.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      emit('P2_SINGLE_HTML', `Extra HTML file "${assetPath}" is forbidden`, assetPath);
    } else if (lower.endsWith('.css')) {
      emit('P2_NO_LOCAL_CSS_COPY', `Local CSS file "${assetPath}" is forbidden; use persim:shared/* or <style data-page>`, assetPath);
    } else if (!isAllowedAssetPath(assetPath)) {
      emit('P2_ASSET_CLOSURE', `Asset path "${assetPath}" is not in the v2 assets/* whitelist`, assetPath);
    }
    if (bytes.byteLength > ATOMIC_MAX_ASSET_BYTES) {
      emit('P2_SIZE', `Asset "${assetPath}" (${bytes.byteLength} B) exceeds limit (${ATOMIC_MAX_ASSET_BYTES} B)`, assetPath);
    }
  }
  if (totalBytes > ATOMIC_MAX_PACKAGE_BYTES) {
    emit('P2_SIZE', `Total package size (${totalBytes} B) exceeds limit (${ATOMIC_MAX_PACKAGE_BYTES} B)`);
  }

  // 2. HTML AST walk
  let hasHeaderEl = false;
  let usesCapsuleInset = false;
  let pageStyleCount = 0;
  const pageStyleBlocks: string[] = [];
  const emptyMediaCandidates: Array<{ classes: string[]; loc: string }> = [];
  const localAssetRefs: Array<{ ref: string; loc: string }> = [];

  walkHtml(doc, (node, parent) => {
    if (!isElement(node)) return;
    const tag = node.tagName.toLowerCase();
    const loc = elementLocation(node);
    const parentEl = parent && isElement(parent) ? parent : null;

    // P2_NO_META_REFRESH
    if (tag === 'meta' && (getAttr(node, 'http-equiv') ?? '').toLowerCase() === 'refresh') {
      emit('P2_NO_META_REFRESH', 'Forbidden <meta http-equiv="refresh"> redirect', loc);
    }

    // P2_SINGLE_HTML: iframe srcdoc or .html
    if (tag === 'iframe') {
      if (hasAttr(node, 'srcdoc')) emit('P2_SINGLE_HTML', 'Nested <iframe srcdoc> is forbidden', loc);
      const src = getAttr(node, 'src') ?? '';
      if (HTML_FILE_HREF_RE.test(src)) emit('P2_SINGLE_HTML', `Nested iframe loading HTML "${src}" is forbidden`, loc);
    }

    // P2_NO_DEVICE_CHROME
    if (isStatusbarLike(node, parentEl)) {
      emit('P2_NO_DEVICE_CHROME', `Simulated device chrome detected (${loc})`, loc);
    }

    // P2_NO_LEGACY_WRAPPER (HTML attributes/classes)
    if (
      hasAttr(node, 'data-review-mobile') ||
      LEGACY_WRAPPER_RE.test(getAttr(node, 'class') ?? '') ||
      LEGACY_WRAPPER_RE.test(getAttr(node, 'id') ?? '')
    ) {
      emit('P2_NO_LEGACY_WRAPPER', `Legacy review wrapper hook detected on element (${loc})`, loc);
    }

    // P2_CTRL_CONTRACT (validate exact attribute value consumed by CSS)
    if (hasAttr(node, 'data-ctrl')) {
      const rawCtrl = getAttr(node, 'data-ctrl') ?? '';
      if (!isAtomicControlId(rawCtrl)) {
        emit('P2_CTRL_CONTRACT', `Unknown data-ctrl="${rawCtrl}" is not in the canonical atomic control library`, loc);
      } else if (rawCtrl === 'navbar') {
        // Canonical data-ctrl="navbar" reserves --persim-capsule-inset via the injected endpoint stylesheet
        hasHeaderEl = true;
        usesCapsuleInset = true;
      }
    }

    // Collect empty .cover / .thumb candidates (checked against <style> backgrounds after AST walk)
    const elClasses = (getAttr(node, 'class') ?? '').split(/\s+/).filter(Boolean);
    if (tag === 'div' && (elClasses.includes('cover') || elClasses.includes('thumb'))) {
      const styleVal = getAttr(node, 'style') ?? '';
      const hasInlineBg = /background(?:-image)?\s*:\s*[^;]*(?:url\(|gradient\()/i.test(styleVal);
      const hasContent = (node.childNodes ?? []).some((ch) => isElement(ch)) || textContent(node).trim().length > 0;
      if (!hasInlineBg && !hasContent) {
        emptyMediaCandidates.push({ classes: elClasses, loc });
      }
    }

    // P2_NO_CAPSULE_OUTSIDE_MINIPROGRAM
    if (artifact.endpointKind !== 'miniprogram') {
      const cls = getAttr(node, 'class') ?? '';
      const id = getAttr(node, 'id') ?? '';
      if (CAPSULE_CLASS_RE.test(cls) || CAPSULE_CLASS_RE.test(id) || hasAttr(node, 'data-persim-capsule')) {
        emit('P2_NO_CAPSULE_OUTSIDE_MINIPROGRAM', `Capsule markup is forbidden on "${artifact.endpointKind}" endpoint`, loc);
      }
    }

    // Detect top header for P2_CAPSULE_INSET
    if (
      tag === 'header' ||
      tag === 'nav' ||
      HEADER_CLASS_RE.test(getAttr(node, 'class') ?? '') ||
      hasAttr(node, 'data-nav-bar')
    ) {
      hasHeaderEl = true;
    }

    // Every srcset candidate is a URL a review device may pick (e.g. the 2x image on a high-density screen).
    const srcset = getAttr(node, 'srcset')?.trim();
    if (srcset) {
      for (const candidate of srcset.split(',')) {
        const url = candidate.trim().split(/\s+/)[0];
        if (url && isForbiddenPath(url)) emit('P2_NO_ABS_PROJECT_PATH', `Forbidden path "${url}" in srcset`, loc);
        if (url && (url.startsWith('./assets/') || url.startsWith('assets/'))) {
          localAssetRefs.push({ ref: url.replace(/^\.\//, ''), loc });
        }
      }
    }
    // Check URL attributes (P2_NO_ABS_PROJECT_PATH, P2_NO_FILE_NAV, P2_NO_LOCAL_CSS_COPY, P2_ASSET_CLOSURE)
    for (const attrName of ['href', 'src', 'poster'] as const) {
      const val = getAttr(node, attrName)?.trim();
      if (!val) continue;
      if (isForbiddenPath(val)) {
        emit('P2_NO_ABS_PROJECT_PATH', `Forbidden path "${val}" in ${attrName}`, loc);
      }
      if (attrName === 'href' && tag === 'link' && (getAttr(node, 'rel') ?? '').toLowerCase() === 'stylesheet') {
        if (!val.startsWith('persim:shared/') && !/^https?:\/\//i.test(val)) {
          emit('P2_NO_LOCAL_CSS_COPY', `Stylesheet link "${val}" must use persim:shared/*`, loc);
        }
      }
      if (attrName === 'href' && tag === 'a' && HTML_FILE_HREF_RE.test(val.split(/[?#]/)[0]!)) {
        emit('P2_NO_FILE_NAV', `File-based navigation href="${val}" is forbidden; use data-nav="page:<key>" or data-nav="view:<key>"`, loc);
      }
      if (attrName === 'href' && QUERY_VIEW_RE.test(val.split('#')[0]!.replace(/^[^?]*\?/, '?'))) {
        emit('P2_NO_FILE_NAV', `Query-string view navigation href="${val}" is forbidden; use data-nav="view:<key>"`, loc);
      }
      if (val.startsWith('./assets/') || val.startsWith('assets/')) {
        localAssetRefs.push({ ref: val.replace(/^\.\//, ''), loc });
      }
    }

    // Check inline event handlers for .html navigation
    for (const attr of node.attrs) {
      if (INLINE_EVENT_RE.test(attr.name) && /\.html?\b/i.test(attr.value)) {
        emit('P2_NO_FILE_NAV', `Inline handler ${attr.name} references .html file`, loc);
      }
      if (INLINE_EVENT_RE.test(attr.name) && V1_NAV_MESSAGE_RE.test(withoutJsComments(attr.value))) {
        emit('P2_NO_FILE_NAV', `Inline handler ${attr.name} uses the v1 suria:navigate-page bridge; use window.persim.nav`, loc);
      }
      if (INLINE_EVENT_RE.test(attr.name) && (LOCATION_NAV_RE.test(attr.value) || SCRIPT_QUERY_VIEW_RE.test(attr.value))) {
        emit('P2_NO_FILE_NAV', `Inline handler ${attr.name} navigates via location or ?entry=; use window.persim.nav`, loc);
      }
    }

    // Check data-nav syntax & P2_NO_VERSIONED_CODE
    const rawNav = getAttr(node, 'data-nav');
    if (rawNav !== undefined) {
      const parsed = parseNavAttr(rawNav, attrsRecord(node));
      if (isNavParseError(parsed)) {
        if (parsed.code === 'VERSIONED_PAGE_KEY') {
          emit('P2_NO_VERSIONED_CODE', parsed.message, loc);
        } else {
          emit('P2_NO_FILE_NAV', parsed.message, loc);
        }
      }
    }
    const rawLegacyCode = getAttr(node, 'data-page-code');
    if (rawLegacyCode && VERSIONED_SUFFIX_RE.test(rawLegacyCode.trim())) {
      emit('P2_NO_VERSIONED_CODE', `Versioned data-page-code="${rawLegacyCode}" is forbidden`, loc);
    }

    // Inline style attribute check (P2_NO_IMPORTANT, capsule inset)
    const inlineStyle = getAttr(node, 'style');
    if (inlineStyle) {
      if (inlineStyle.includes('--persim-capsule-inset')) usesCapsuleInset = true;
      const cssCheck = inspectCss(`*{${inlineStyle}}`);
      for (const imp of cssCheck.importantDecls) {
        emit('P2_NO_IMPORTANT', `Inline style uses forbidden !important on "${imp.prop}"`, loc);
      }
      for (const aRef of cssCheck.assetRefs) {
        if (isForbiddenPath(aRef.ref)) emit('P2_NO_ABS_PROJECT_PATH', `Forbidden CSS path "${aRef.ref}"`, loc);
        if (aRef.ref.startsWith('./assets/') || aRef.ref.startsWith('assets/')) {
          localAssetRefs.push({ ref: aRef.ref.replace(/^\.\//, ''), loc });
        }
      }
    }

    // <style> block checks
    if (tag === 'style') {
      const cssText = textContent(node);
      pageStyleBlocks.push(cssText);
      if (LEGACY_WRAPPER_RE.test(cssText)) {
        emit('P2_NO_LEGACY_WRAPPER', 'Legacy review wrapper selector or variable detected in <style>', loc);
      }
      if (hasAttr(node, 'data-page')) {
        pageStyleCount += 1;
        if (pageStyleCount > 1) {
          emit('P2_NO_LOCAL_CSS_COPY', 'At most one <style data-page> block is allowed', loc);
        }
      }
      if (artifact.publishedCssByHash?.has(sha256(cssText))) {
        emit('P2_NO_LOCAL_CSS_COPY', 'Inline <style> duplicates a published shared CSS asset', loc);
      }
      const cssCheck = inspectCss(cssText);
      if (cssCheck.usesCapsuleInset) usesCapsuleInset = true;
      for (const imp of cssCheck.importantDecls) {
        emit('P2_NO_IMPORTANT', `CSS declaration "${imp.prop}" uses forbidden !important`, loc);
      }
      for (const ov of cssCheck.rootTokenOverrides) {
        emit('P2_NO_ROOT_TOKEN_OVERRIDE', `Root token override "${ov.prop}" on "${ov.selector}" is forbidden`, loc);
      }
      for (const aRef of cssCheck.assetRefs) {
        if (isForbiddenPath(aRef.ref)) {
          emit('P2_NO_ABS_PROJECT_PATH', `Forbidden CSS asset path "${aRef.ref}"`, loc);
        } else if (aRef.ref.startsWith('persim:shared/')) {
          const lp = aRef.ref.slice('persim:shared/'.length).toLowerCase();
          if (!artifact.publishedSharedPaths.has(lp)) {
            emit('P2_SHARED_REF_EXISTS', `Referenced shared asset "${aRef.ref}" is missing or unpublished`, loc);
          }
        } else if (aRef.ref.startsWith('./assets/') || aRef.ref.startsWith('assets/')) {
          localAssetRefs.push({ ref: aRef.ref.replace(/^\.\//, ''), loc });
        } else if (!/^https?:\/\//i.test(aRef.ref)) {
          emit('P2_ASSET_CLOSURE', `Unresolvable CSS asset reference "${aRef.ref}"`, loc);
        }
      }
    }

    // <script> block checks (skip JSON scenario scripts)
    if (tag === 'script' && !hasAttr(node, 'src')) {
      const type = (getAttr(node, 'type') ?? '').toLowerCase();
      if (!type || type === 'text/javascript' || type === 'application/javascript' || type === 'module') {
        const jsCheck = inspectJs(textContent(node));
        for (const fn of jsCheck.fileNavRefs) {
          emit('P2_NO_FILE_NAV', `Script navigates to HTML file "${fn.value}"`, loc);
        }
        const scriptText = textContent(node);
        if (V1_NAV_MESSAGE_RE.test(withoutJsComments(scriptText))) {
          emit('P2_NO_FILE_NAV', 'Script uses the v1 suria:navigate-page bridge; use window.persim.nav(\'page:<key>\')', loc);
        }
        if (LOCATION_NAV_RE.test(scriptText) || SCRIPT_QUERY_VIEW_RE.test(scriptText)) {
          emit('P2_NO_FILE_NAV', 'Script navigates via location or ?entry=; use window.persim.nav(\'view:<key>\')', loc);
        }
        for (const ap of jsCheck.absProjectPaths) {
          emit('P2_NO_ABS_PROJECT_PATH', `Script references forbidden path "${ap.value}"`, loc);
        }
        for (const enc of jsCheck.encodedHtml) {
          emit('P2_SINGLE_HTML', `Script contains encoded HTML (${enc.detail})`, loc);
        }
        for (const pa of jsCheck.parentAccess) {
          emit('P2_NO_PARENT_ACCESS', `Direct access to "${pa.expr}" is discouraged; use window.persim`, loc);
        }
        for (const as of jsCheck.assetStrings) {
          if (as.value.startsWith('persim:shared/')) {
            const lp = as.value.slice('persim:shared/'.length).toLowerCase();
            if (!artifact.publishedSharedPaths.has(lp)) {
              emit('P2_ASSET_CLOSURE', `Script references missing shared asset "${as.value}"`, loc);
            }
          } else {
            localAssetRefs.push({ ref: as.value.replace(/^\.\//, ''), loc });
          }
        }
      }
    }
  });

  // 3. P2_NO_EMPTY_MEDIA (skip elements backed by CSS background/gradient in <style>)
  if (emptyMediaCandidates.length > 0) {
    const combinedCss = pageStyleBlocks.join('\n');
    for (const cand of emptyMediaCandidates) {
      const hasCssBg = cand.classes.some((cls) => {
        const esc = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\.${esc}(?![a-zA-Z0-9_-])[^{]*\\{[^}]*background(?:-image)?\\s*:[^;]*(?:url\\(|gradient\\()`, 'i').test(combinedCss);
      });
      if (!hasCssBg) {
        emit('P2_NO_EMPTY_MEDIA', `Empty media placeholder (.cover/.thumb) detected (${cand.loc})`, cand.loc);
      }
    }
  }

  // 3. P2_SHARED_REF_EXISTS
  for (const ref of artifact.sharedRefs) {
    if (!artifact.publishedSharedPaths.has(ref.logicalPath.toLowerCase())) {
      emit('P2_SHARED_REF_EXISTS', `Shared asset "persim:shared/${ref.logicalPath}" does not exist or is unpublished`, ref.location);
    }
  }

  // 4. P2_CAPSULE_INSET (miniprogram only)
  if (artifact.endpointKind === 'miniprogram' && hasHeaderEl && !usesCapsuleInset) {
    emit('P2_CAPSULE_INSET');
  }

  // 5. P2_VIEW_CONTRACT
  const seenKeys = new Set<string>();
  const nonIsolatedModes = new Set<MountMode>();
  let defaultCount = 0;
  for (const v of artifact.views) {
    if (!VIEW_KEY_RE.test(v.key)) emit('P2_VIEW_CONTRACT', `Invalid view key "${v.key}"`);
    if (seenKeys.has(v.key)) emit('P2_VIEW_CONTRACT', `Duplicate view key "${v.key}"`);
    seenKeys.add(v.key);
    if (v.isDefault) {
      defaultCount += 1;
      if (v.reviewOnly) emit('P2_VIEW_CONTRACT', `Default view "${v.key}" cannot be review_only`);
    }
    if (v.mount !== 'isolated') nonIsolatedModes.add(v.mount);
    if (v.mount === 'scenario') {
      if (!v.scenarioJson) emit('P2_VIEW_CONTRACT', `Scenario view "${v.key}" is missing scenario JSON`);
      else {
        try { JSON.parse(v.scenarioJson); } catch { emit('P2_VIEW_CONTRACT', `Scenario view "${v.key}" has invalid JSON`); }
      }
    }
  }
  if (defaultCount !== 1) emit('P2_VIEW_CONTRACT', `Expected exactly 1 default view, found ${defaultCount}`);
  if (nonIsolatedModes.size > 1) emit('P2_VIEW_CONTRACT', `Mixed mount modes are forbidden (${[...nonIsolatedModes].join(', ')})`);
  if (artifact.views.length > 1) {
    emit(
      'P2_MOBILE_SINGLE_VIEW',
      `Mobile/H5/Miniprogram page defines ${artifact.views.length} views (${artifact.views.map((v) => v.key).join(', ')}); split reviewable screens into independent pages on the flow board`
    );
  }
  checkIdsInSubtree(doc, 'document', (msg) => emit('P2_VIEW_CONTRACT', msg));
  walkHtml(doc, (node) => {
    if (isElement(node) && node.tagName.toLowerCase() === 'template' && hasAttr(node, 'data-view')) {
      const key = getAttr(node, 'data-view') ?? 'unknown';
      const content = (node as unknown as { content?: HtmlElement }).content;
      if (content) checkIdsInSubtree(content, `view "${key}"`, (msg) => emit('P2_VIEW_CONTRACT', msg));
    }
  });

  // 6. P2_NAV_RESOLVABLE
  const viewByKey = new Map(artifact.views.map((v) => [v.key, v]));
  for (const nav of artifact.navRefs) {
    if (nav.parsed.kind === 'view') {
      const target = viewByKey.get(nav.parsed.view);
      if (!target) emit('P2_NAV_RESOLVABLE', `Navigation target view "${nav.parsed.view}" does not exist`, nav.location);
      else if (target.reviewOnly) emit('P2_NAV_RESOLVABLE', `Navigation target view "${nav.parsed.view}" is review_only`, nav.location);
    } else if (nav.parsed.kind === 'page') {
      const ctx: NavContext | undefined =
        artifact.navContext ??
        (artifact.pageCatalog && artifact.pageId
          ? { mode: 'draft', sourcePageId: artifact.pageId, requirementId: artifact.requirementId ?? null, catalog: artifact.pageCatalog }
          : undefined);
      if (ctx) {
        const res = resolveNav(nav.parsed, ctx);
        if (!res.ok) emit('P2_NAV_RESOLVABLE', `Navigation "${nav.raw}" failed (${res.reason})`, nav.location);
      }
    }
  }

  // 7. P2_ASSET_CLOSURE (confirm / publish)
  for (const ref of localAssetRefs) {
    // A query or fragment (`icons.svg#approve`) addresses part of the file; the file is what must exist.
    if (!(ref.ref.split(/[?#]/)[0]! in artifact.assets)) emit('P2_ASSET_CLOSURE', `Missing local asset "./${ref.ref}"`, ref.loc);
  }

  return { report: { ok: errors.length === 0, stage, rulesVersion: ATOMIC_RULES_VERSION, errors, warnings }, localAssetRefs };
}
