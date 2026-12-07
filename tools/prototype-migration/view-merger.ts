import fs from 'node:fs';
import path from 'node:path';
import { parse, serialize } from 'parse5';
import {
  ATOMIC_ALLOWED_ASSET_EXTS,
  type StatusbarTone,
  type ViewDescriptor,
} from '../../packages/shared/src/prototype-v2/contract.js';
import {
  type P5Node,
  getAttr,
  getTextContent,
  scopeCssToView,
  setAttr,
  stripChromeCss,
  stripChromeFromHtml,
} from './chrome-stripper.js';
import {
  type PlannedView,
  collectNodeIds,
  deriveViewPlan,
  extractScenarioJson,
  rewriteIdsInTree,
  rewriteViewScriptAst,
} from './script-rewriter.js';
import {
  type SharedAssetIndex,
  isDiscardedCssRef,
  isDiscardedJsRef,
  resolveAssetRefOnDisk,
} from './style-merger.js';
import {
  type MigrationIssue,
  type PageCensus,
  type SharedRefRecord,
  mimeTypeForPath,
  sha256Hex,
} from './types.js';

export { deriveViewPlan, type PlannedView };

const ALLOWED_EXT_SET = new Set<string>(ATOMIC_ALLOWED_ASSET_EXTS);

function findTag(node: P5Node, tagName: string): P5Node | null {
  if (node.tagName?.toLowerCase() === tagName) return node;
  for (const ch of node.childNodes ?? []) {
    const found = findTag(ch, tagName);
    if (found) return found;
  }
  return null;
}

export interface MergeViewsOutput {
  indexHtml: string;
  views: ViewDescriptor[];
  defaultView: string;
  statusbar: StatusbarTone;
  sharedRefs: SharedRefRecord[];
  packageAssets: Map<string, { bytes: Uint8Array; mimeType: string; sha256: string }>;
  chromeNodesRemoved: number;
  chromeCssRulesRemoved: number;
  importantStripped: number;
  isolatedViewCount: number;
  issues: MigrationIssue[];
}

export function mergePageViews(
  census: PageCensus,
  plans: PlannedView[],
  sharedIndex: SharedAssetIndex,
  assetsRoot: string,
  projectId: string,
): MergeViewsOutput {
  const issues: MigrationIssue[] = [...census.issues];
  const epKind = census.page.endpoint_kind;
  const packageAssets = new Map<string, { bytes: Uint8Array; mimeType: string; sha256: string }>();
  const sharedCssOrder: string[] = [];
  const sharedJsOrder: string[] = [];
  const sharedCssSeen = new Set<string>();
  const sharedJsSeen = new Set<string>();
  const pagePrivateCss: Array<{ viewKey: string | null; css: string; hash: string }> = [];
  const pagePrivateCssSeen = new Set<string>();
  const pageSharedInlineJs: Array<{ hash: string; code: string }> = [];
  const pageSharedInlineJsSeen = new Set<string>();
  const hoistedSprites = new Map<string, string>();

  let chromeNodesRemoved = 0;
  let chromeCssRulesRemoved = 0;
  let importantStripped = 0;
  let statusbar: StatusbarTone = 'dark';
  let pageTitle = census.page.title || census.page.code;

  function registerLocalAsset(rawRef: string, fromFileRel: string): string | null {
    const diskPath = resolveAssetRefOnDisk(rawRef, fromFileRel, census.pageDir, assetsRoot, projectId);
    if (!diskPath) return null;
    const ext = path.extname(diskPath).slice(1).toLowerCase();
    if (!ALLOWED_EXT_SET.has(ext)) return null;
    const bytes = fs.readFileSync(diskPath);
    const hash = sha256Hex(bytes);
    const safeBase = path.basename(diskPath, `.${ext}`).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 32) || 'asset';
    const pkgPath = `assets/${safeBase}-${hash.slice(0, 8)}.${ext}`;
    if (!packageAssets.has(pkgPath)) {
      packageAssets.set(pkgPath, { bytes, mimeType: mimeTypeForPath(pkgPath), sha256: hash });
    }
    return `./${pkgPath}`;
  }

  function rewriteAssetAttrs(node: P5Node, fromFileRel: string): void {
    for (const attrName of ['src', 'poster', 'data-src']) {
      const val = getAttr(node, attrName);
      if (!val || /^(?:https?:|data:|blob:|persim:|\.?\/assets\/)/i.test(val)) continue;
      if (node.tagName?.toLowerCase() === 'script') continue;
      const mapped = registerLocalAsset(val, fromFileRel);
      if (mapped) setAttr(node, attrName, mapped);
    }
    for (const ch of node.childNodes ?? []) rewriteAssetAttrs(ch, fromFileRel);
  }

  const processed: Array<{ plan: PlannedView; bodyNode: P5Node; inlineScripts: string[]; scenario?: Record<string, unknown> }> = [];

  for (const plan of plans) {
    const rawHtml = fs.readFileSync(plan.absPath, 'utf8');
    const scenario = plan.mount === 'scenario' ? extractScenarioJson(rawHtml) : undefined;
    const stripped = stripChromeFromHtml(rawHtml, epKind, plan.relPath);
    chromeNodesRemoved += stripped.removedNodes + stripped.unwrappedNodes;
    if (stripped.statusbarTone === 'light') statusbar = 'light';
    issues.push(...stripped.issues);

    const doc = parse(stripped.html) as unknown as P5Node;
    const head = findTag(doc, 'head');
    const body = findTag(doc, 'body') ?? ({ nodeName: 'body', tagName: 'body', attrs: [], childNodes: [] } as P5Node);
    if (plan.isDefault && head) {
      const t = findTag(head, 'title');
      if (t && getTextContent(t).trim()) pageTitle = getTextContent(t).trim();
    }

    const viewInlineScripts: string[] = [];
    function extractStylesAndScripts(container: P5Node, inHead: boolean): void {
      if (!container.childNodes) return;
      const kept: P5Node[] = [];
      for (const ch of container.childNodes) {
        const tag = ch.tagName?.toLowerCase();
        if (tag === 'link' && (getAttr(ch, 'rel') ?? '').toLowerCase() === 'stylesheet') {
          const href = getAttr(ch, 'href') ?? '';
          if (isDiscardedCssRef(href, '')) continue;
          const disk = resolveAssetRefOnDisk(href, plan.relPath, census.pageDir, assetsRoot, projectId);
          if (!disk && !/^https?:\/\//i.test(href)) {
            issues.push({ code: 'UNRESOLVED_EXTERNAL_ASSET', severity: 'error', message: `Unresolved stylesheet href="${href}"`, viewKey: plan.key, file: plan.relPath });
            continue;
          }
          if (disk) {
            const buf = fs.readFileSync(disk);
            const rawCss = buf.toString('utf8');
            if (!isDiscardedCssRef(href, rawCss)) {
              const shared = sharedIndex.byEndpointAndHash.get(`${epKind}:css:${sha256Hex(buf)}`);
              if (shared) {
                if (!sharedCssSeen.has(shared.logicalPath)) {
                  sharedCssSeen.add(shared.logicalPath);
                  sharedCssOrder.push(shared.logicalPath);
                }
              } else {
                const cleaned = stripChromeCss(rawCss, epKind, { stripRootTokenOverrides: true });
                chromeCssRulesRemoved += cleaned.removedRules;
                importantStripped += cleaned.strippedImportant;
                const cHash = sha256Hex(cleaned.css);
                const scopeKey = plans.length > 1 && plan.mount === 'template' ? plan.key : null;
                if (cleaned.css.trim() && !pagePrivateCssSeen.has(`${scopeKey ?? '*'}:${cHash}`)) {
                  pagePrivateCssSeen.add(`${scopeKey ?? '*'}:${cHash}`);
                  pagePrivateCss.push({ viewKey: scopeKey, css: cleaned.css, hash: cHash });
                }
              }
            }
          }
          continue;
        }
        if (tag === 'style') {
          const cleaned = stripChromeCss(getTextContent(ch), epKind, { stripRootTokenOverrides: true });
          chromeCssRulesRemoved += cleaned.removedRules;
          importantStripped += cleaned.strippedImportant;
          const cHash = sha256Hex(cleaned.css);
          const scopeKey = plans.length > 1 && plan.mount === 'template' ? plan.key : null;
          if (cleaned.css.trim() && !pagePrivateCssSeen.has(`${scopeKey ?? '*'}:${cHash}`)) {
            pagePrivateCssSeen.add(`${scopeKey ?? '*'}:${cHash}`);
            pagePrivateCss.push({ viewKey: scopeKey, css: cleaned.css, hash: cHash });
          }
          continue;
        }
        if (tag === 'script') {
          if ((getAttr(ch, 'id') ?? '').toLowerCase() === 'suria-screen-config') continue;
          const src = getAttr(ch, 'src');
          if (src) {
            if (isDiscardedJsRef(src)) continue;
            const disk = resolveAssetRefOnDisk(src, plan.relPath, census.pageDir, assetsRoot, projectId);
            if (!disk && !/^https?:\/\//i.test(src)) {
              issues.push({ code: 'UNRESOLVED_EXTERNAL_ASSET', severity: 'error', message: `Unresolved script src="${src}"`, viewKey: plan.key, file: plan.relPath });
              continue;
            }
            if (disk) {
              const buf = fs.readFileSync(disk);
              const rawSha = sha256Hex(buf);
              const shared = sharedIndex.byEndpointAndHash.get(`${epKind}:js:${rawSha}`);
              if (shared) {
                if (!sharedJsSeen.has(shared.logicalPath)) {
                  sharedJsSeen.add(shared.logicalPath);
                  sharedJsOrder.push(shared.logicalPath);
                }
              } else {
                const jsText = buf.toString('utf8');
                if (jsText.trim() && !pageSharedInlineJsSeen.has(rawSha)) {
                  pageSharedInlineJsSeen.add(rawSha);
                  pageSharedInlineJs.push({ hash: rawSha, code: jsText });
                }
              }
            }
            continue;
          }
          const code = getTextContent(ch);
          if ((/__PROTOTYPE_SCENARIO__\s*=/.test(code) && plan.mount === 'scenario') || /suria-screen-config/.test(code)) continue;
          if (code.trim()) {
            if (plan.mount === 'scenario' || plans.length === 1) {
              const h = sha256Hex(code.trim());
              if (!pageSharedInlineJsSeen.has(h)) {
                pageSharedInlineJsSeen.add(h);
                pageSharedInlineJs.push({ hash: h, code: code.trim() });
              }
            } else {
              viewInlineScripts.push(code.trim());
            }
          }
          continue;
        }
        if (!inHead && tag === 'svg') {
          const ser = serialize(ch as never);
          if (/<symbol\b/i.test(ser)) {
            hoistedSprites.set(sha256Hex(ser), ser);
            continue;
          }
        }
        if (!inHead) extractStylesAndScripts(ch, false);
        kept.push(ch);
      }
      container.childNodes = kept;
    }

    if (head) extractStylesAndScripts(head, true);
    extractStylesAndScripts(body, false);
    rewriteAssetAttrs(body, plan.relPath);
    processed.push({ plan, bodyNode: body, inlineScripts: viewInlineScripts, scenario });
  }

  const cssCounts = new Map<string, number>();
  for (const item of pagePrivateCss) cssCounts.set(item.hash, (cssCounts.get(item.hash) ?? 0) + 1);
  const finalCssChunks: string[] = [];
  const emittedUnscoped = new Set<string>();
  for (const item of pagePrivateCss) {
    if (plans.length > 1 && (cssCounts.get(item.hash) ?? 0) >= plans.length) {
      if (!emittedUnscoped.has(item.hash)) {
        emittedUnscoped.add(item.hash);
        finalCssChunks.push(item.css);
      }
    } else if (item.viewKey) {
      finalCssChunks.push(scopeCssToView(item.css, item.viewKey));
    } else {
      finalCssChunks.push(item.css);
    }
  }

  const idFreq = new Map<string, number>();
  if (plans.length > 1 && census.mountMode === 'template') {
    for (const pv of processed) {
      const ids = new Set<string>();
      collectNodeIds(pv.bodyNode, ids);
      for (const id of ids) idFreq.set(id, (idFreq.get(id) ?? 0) + 1);
    }
  }

  const views: ViewDescriptor[] = [];
  const bodyParts: string[] = Array.from(hoistedSprites.values());
  const wrappedViewScripts: string[] = [];
  let isolatedViewCount = 0;
  const defaultView = plans[0]?.key ?? 'default';

  if (processed.length === 1) {
    const only = processed[0]!;
    bodyParts.push(serialize(only.bodyNode as never));
    views.push({ key: only.plan.key, title: only.plan.title, mount: 'static', reviewOnly: false, legacyFile: only.plan.relPath });
  } else if (census.mountMode === 'scenario') {
    bodyParts.push(serialize(processed[0]!.bodyNode as never));
    const scenariosMap: Record<string, unknown> = {};
    for (const pv of processed) {
      scenariosMap[pv.plan.key] = pv.scenario ?? {};
      views.push({ key: pv.plan.key, title: pv.plan.title, mount: 'scenario', reviewOnly: pv.plan.reviewOnly, scenario: pv.scenario ?? {}, legacyFile: pv.plan.relPath });
    }
    bodyParts.push(`<script type="application/json" data-view-scenarios>${JSON.stringify(scenariosMap)}</script>`);
  } else {
    bodyParts.push(`<div data-view-outlet data-active-view="${defaultView}"></div>`);
    for (const pv of processed) {
      // Single active mount outlet guarantees only one view's DOM exists at a time, so
      // cross-view IDs (like #app, #modal, #toast used by external scripts) do NOT collide.
      const idMap = new Map<string, string>();
      let useIsolated = false;
      const viewWrapped: string[] = [];
      for (const code of pv.inlineScripts) {
        const res = rewriteViewScriptAst(code, pv.plan.key, idMap);
        if (res.ok) {
          if (res.wrapped) viewWrapped.push(res.wrapped);
        } else {
          useIsolated = true;
          issues.push({ code: 'SCRIPT_AST_FALLBACK', severity: 'warn', message: `View "${pv.plan.key}" fell back to isolated mount (${res.reason})`, viewKey: pv.plan.key, file: pv.plan.relPath });
          break;
        }
      }

      const inner = serialize(pv.bodyNode as never);
      const reviewAttr = pv.plan.reviewOnly ? ' data-review-only="true"' : '';
      const viewDataAttrs = (pv.bodyNode.attrs ?? [])
        .filter((a) => ['data-module', 'data-view', 'data-page'].includes(a.name.toLowerCase()))
        .map((a) => ` data-body-${a.name.toLowerCase().slice(5)}="${escapeAttr(a.value)}"`)
        .join('');
      if (useIsolated) {
        isolatedViewCount++;
        bodyParts.push(`<template data-view="${pv.plan.key}" data-title="${escapeAttr(pv.plan.title)}"${reviewAttr}${viewDataAttrs} data-isolated>${inner}</template>`);
        views.push({ key: pv.plan.key, title: pv.plan.title, mount: 'isolated', reviewOnly: pv.plan.reviewOnly, legacyFile: pv.plan.relPath });
      } else {
        bodyParts.push(`<template data-view="${pv.plan.key}" data-title="${escapeAttr(pv.plan.title)}"${reviewAttr}${viewDataAttrs}>${inner}</template>`);
        wrappedViewScripts.push(...viewWrapped);
        views.push({ key: pv.plan.key, title: pv.plan.title, mount: 'template', reviewOnly: pv.plan.reviewOnly, legacyFile: pv.plan.relPath });
      }
    }
  }

  const sharedRefs: SharedRefRecord[] = [];
  const headParts: string[] = ['<meta charset="utf-8">', `<title>${escapeHtml(pageTitle)}</title>`, `<meta name="persim:statusbar" content="${statusbar}">`];
  let loadOrder = 0;
  for (const lp of sharedCssOrder) {
    headParts.push(`<link rel="stylesheet" href="persim:shared/${lp}">`);
    sharedRefs.push({ logicalPath: lp, kind: 'css', loadOrder: loadOrder++ });
  }
  if (finalCssChunks.length > 0) headParts.push(`<style data-page>\n${finalCssChunks.join('\n')}\n</style>`);
  for (const lp of sharedJsOrder) {
    headParts.push(`<script src="persim:shared/${lp}" defer></script>`);
    sharedRefs.push({ logicalPath: lp, kind: 'js', loadOrder: loadOrder++ });
  }

  const allScripts = [...pageSharedInlineJs.map((s) => s.code), ...wrappedViewScripts];
  if (allScripts.length > 0) bodyParts.push(`<script>\n${allScripts.join('\n')}\n</script>`);

  const keptBodyAttrStr = (processed[0]?.bodyNode.attrs ?? [])
    .filter((a) => ['class', 'data-ui-scene', 'data-theme', 'data-module', 'data-view', 'data-page'].includes(a.name.toLowerCase()))
    .map((a) => ` ${a.name}="${escapeAttr(a.value)}"`)
    .join('');

  const indexHtml = `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n${headParts.join('\n')}\n</head>\n<body${keptBodyAttrStr}>\n${bodyParts.join('\n')}\n</body>\n</html>\n`;

  return {
    indexHtml,
    views,
    defaultView,
    statusbar,
    sharedRefs,
    packageAssets,
    chromeNodesRemoved,
    chromeCssRulesRemoved,
    importantStripped,
    isolatedViewCount,
    issues,
  };
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
