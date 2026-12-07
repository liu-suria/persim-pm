import fs from 'node:fs';
import path from 'node:path';
import type { EndpointKind } from '../../packages/shared/src/endpoint-kinds.js';
import type { SharedAssetKind } from '../../packages/shared/src/prototype-v2/contract.js';
import { stripChromeCss } from './chrome-stripper.js';
import {
  type PageCensus,
  type SharedAssetCandidate,
  normalizeRelPath,
  sha256Hex,
} from './types.js';

const DISCARDED_CSS_BASENAMES = new Set([
  'theme.css',
  'mini-app-shell.css',
  'mobile-review.css',
  'page-toolbar.css',
]);

const DISCARDED_JS_BASENAMES = new Set([
  'mini-app-shell.js',
  'page-flow-nav.js',
  'page-toolbar.js',
]);

export function isDiscardedCssRef(rawHref: string, content?: string): boolean {
  const clean = rawHref.split(/[?#]/)[0]!;
  const base = path.basename(clean).toLowerCase();
  if (DISCARDED_CSS_BASENAMES.has(base)) return true;
  if (content && /^\/\*\s*platform-theme:/i.test(content.trimStart())) return true;
  return false;
}

export function isDiscardedJsRef(rawSrc: string): boolean {
  const clean = rawSrc.split(/[?#]/)[0]!;
  const base = path.basename(clean).toLowerCase();
  return DISCARDED_JS_BASENAMES.has(base) || base.startsWith('screen-clean-');
}

/**
 * Resolves a CSS/JS/asset reference (local relative or `/project-assets/<projectId>/...`)
 * to an absolute file path on disk, if it exists.
 */
export function resolveAssetRefOnDisk(
  rawRef: string,
  fromFileRel: string,
  pageDir: string,
  assetsRoot: string,
  projectId: string,
): string | null {
  const trimmed = rawRef.trim();
  if (!trimmed || /^(?:https?:|data:|blob:|javascript:|mailto:|tel:|#|persim:)/i.test(trimmed)) {
    return null;
  }
  const clean = trimmed.split(/[?#]/)[0]!;
  if (!clean) return null;

  // Handle `/project-assets/<projectId>/...`
  const projPrefix = `/project-assets/${projectId}/`;
  if (clean.startsWith(projPrefix)) {
    const rest = clean.slice(projPrefix.length);
    const candidates = [
      path.join(assetsRoot, rest),
      path.join(assetsRoot, rest.replace(/^project-assets\//, '')),
      path.join(assetsRoot, 'assets', rest),
      path.join(assetsRoot, 'assets', 'shared', path.basename(rest)),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    return null;
  }

  // Handle `/assets/...`
  if (clean.startsWith('/assets/')) {
    const c = path.join(assetsRoot, clean.slice(1));
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    return null;
  }

  // Relative to referencing file inside pageDir
  const fromDir = path.dirname(path.join(pageDir, fromFileRel));
  const resolved = path.resolve(fromDir, clean);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;

  // Fallback: directly under pageDir
  const direct = path.join(pageDir, normalizeRelPath(clean));
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;

  return null;
}

function sanitizeSlug(rawName: string, ext: string, sha: string, usedPaths: Set<string>, endpointKind: EndpointKind): string {
  const baseNoExt = path.basename(rawName.split(/[?#]/)[0]!, `.${ext}`).toLowerCase();
  let slug = baseNoExt
    .replace(/^review-shared-[0-9a-f]{8,}$/i, `shared-${sha.slice(0, 8)}`)
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/\.{2,}/g, '.');
  if (!slug || !/^[a-z0-9]/.test(slug)) slug = `asset-${sha.slice(0, 8)}`;
  if (slug.length > 48) slug = `${slug.slice(0, 39)}-${sha.slice(0, 8)}`;

  let candidate = `${endpointKind}/${slug}.${ext}`;
  if (usedPaths.has(candidate)) {
    candidate = `${endpointKind}/${slug}-${sha.slice(0, 8)}.${ext}`;
  }
  usedPaths.add(candidate);
  return candidate;
}

export interface SharedAssetIndex {
  /** All promoted shared assets (CSS + JS reused by >= 3 pages on the same endpointKind). */
  assets: SharedAssetCandidate[];
  /** Lookup: `${endpointKind}:${rawSha256}` -> SharedAssetCandidate */
  byEndpointAndHash: Map<string, SharedAssetCandidate>;
  /** Summary counters */
  discardedThemeCount: number;
  discardedShellCssCount: number;
}

interface RawBucket {
  endpointKind: EndpointKind;
  kind: SharedAssetKind;
  rawSha256: string;
  rawBytes: Uint8Array;
  pageIds: Set<string>;
  sourceNames: Map<string, number>;
  sourcePaths: Set<string>;
}

/**
 * Scans all pages' referenced CSS and JS, deduplicates by full 64-char SHA-256,
 * discards legacy theme.css & platform shell CSS/JS, and promotes assets reused by
 * >= 3 pages on the same endpointKind into shared_assets (§2.5).
 */
export function buildSharedAssetIndex(
  censuses: PageCensus[],
  assetsRoot: string,
  projectId: string,
  minReusePages = 3,
): SharedAssetIndex {
  const buckets = new Map<string, RawBucket>();
  let discardedThemeCount = 0;
  let discardedShellCssCount = 0;

  for (const census of censuses) {
    if (!census.dirExists) continue;
    const epKind = census.page.endpoint_kind;

    // 1. CSS references
    const seenCssOnPage = new Set<string>();
    for (const ref of census.cssRefs) {
      const diskPath = resolveAssetRefOnDisk(ref.rawHref, ref.fromFile, census.pageDir, assetsRoot, projectId);
      if (!diskPath) continue;
      const rawBytes = fs.readFileSync(diskPath);
      const rawText = rawBytes.toString('utf8');

      if (isDiscardedCssRef(ref.rawHref, rawText)) {
        if (path.basename(ref.rawHref.split(/[?#]/)[0]!).toLowerCase() === 'theme.css' || /^\/\*\s*platform-theme:/i.test(rawText.trimStart())) {
          discardedThemeCount++;
        } else {
          discardedShellCssCount++;
        }
        continue;
      }

      const rawSha = sha256Hex(rawBytes);
      if (seenCssOnPage.has(rawSha)) continue;
      seenCssOnPage.add(rawSha);

      const key = `${epKind}:css:${rawSha}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          endpointKind: epKind,
          kind: 'css',
          rawSha256: rawSha,
          rawBytes,
          pageIds: new Set(),
          sourceNames: new Map(),
          sourcePaths: new Set(),
        };
        buckets.set(key, b);
      }
      b.pageIds.add(census.page.id);
      const base = path.basename(ref.rawHref.split(/[?#]/)[0]!);
      b.sourceNames.set(base, (b.sourceNames.get(base) ?? 0) + 1);
      b.sourcePaths.add(ref.rawHref);
    }

    // 2. JS references (also promoted when reused by >= 3 pages on same endpointKind)
    const seenJsOnPage = new Set<string>();
    for (const ref of census.jsRefs) {
      if (isDiscardedJsRef(ref.rawSrc)) continue;
      const diskPath = resolveAssetRefOnDisk(ref.rawSrc, ref.fromFile, census.pageDir, assetsRoot, projectId);
      if (!diskPath) continue;
      const rawBytes = fs.readFileSync(diskPath);
      const rawSha = sha256Hex(rawBytes);
      if (seenJsOnPage.has(rawSha)) continue;
      seenJsOnPage.add(rawSha);

      const key = `${epKind}:js:${rawSha}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          endpointKind: epKind,
          kind: 'js',
          rawSha256: rawSha,
          rawBytes,
          pageIds: new Set(),
          sourceNames: new Map(),
          sourcePaths: new Set(),
        };
        buckets.set(key, b);
      }
      b.pageIds.add(census.page.id);
      const base = path.basename(ref.rawSrc.split(/[?#]/)[0]!);
      b.sourceNames.set(base, (b.sourceNames.get(base) ?? 0) + 1);
      b.sourcePaths.add(ref.rawSrc);
    }
  }

  // Deterministic ordering by (endpointKind, kind, rawSha256)
  const sortedBuckets = Array.from(buckets.values())
    .filter((b) => b.pageIds.size >= minReusePages)
    .sort((a, b) =>
      a.endpointKind.localeCompare(b.endpointKind)
      || a.kind.localeCompare(b.kind)
      || a.rawSha256.localeCompare(b.rawSha256),
    );

  const usedPaths = new Set<string>();
  const assets: SharedAssetCandidate[] = [];
  const byEndpointAndHash = new Map<string, SharedAssetCandidate>();

  for (const b of sortedBuckets) {
    // Pick most common basename deterministically
    const bestName = Array.from(b.sourceNames.entries())
      .sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0]))[0]?.[0] ?? `shared.${b.kind}`;

    let cleanedBytes = b.rawBytes;
    let strippedImportant = 0;
    let removedChromeRules = 0;

    if (b.kind === 'css') {
      const stripped = stripChromeCss(b.rawBytes.toString('utf8'), b.endpointKind, { stripRootTokenOverrides: false });
      cleanedBytes = Buffer.from(stripped.css, 'utf8');
      strippedImportant = stripped.strippedImportant;
      removedChromeRules = stripped.removedRules;
      // Skip completely empty CSS after stripping
      if (stripped.css.trim().length === 0) continue;
    }

    const cleanedSha256 = sha256Hex(cleanedBytes);
    const logicalPath = sanitizeSlug(bestName, b.kind, b.rawSha256, usedPaths, b.endpointKind);

    const candidate: SharedAssetCandidate = {
      logicalPath,
      endpointKind: b.endpointKind,
      kind: b.kind,
      rawSha256: b.rawSha256,
      cleanedBytes,
      cleanedSha256,
      title: bestName,
      pageIds: Array.from(b.pageIds).sort(),
      sourcePaths: Array.from(b.sourcePaths).sort(),
      strippedImportant,
      removedChromeRules,
    };

    assets.push(candidate);
    byEndpointAndHash.set(`${b.endpointKind}:${b.kind}:${b.rawSha256}`, candidate);
  }

  return {
    assets,
    byEndpointAndHash,
    discardedThemeCount,
    discardedShellCssCount,
  };
}
