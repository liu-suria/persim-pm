import type { EndpointKind } from '../endpoint-kinds.js';

/** Valid view_key format (mirrors SQLite CHECK constraint on page_views.view_key). */
export const VIEW_KEY_RE = /^[a-z][a-z0-9-]{0,39}$/;

/** Valid shared asset logical path (mirrors SQLite CHECK constraint on shared_assets.logical_path). */
export const SHARED_LOGICAL_PATH_RE = /^[a-z][a-z0-9-]*\/[a-z0-9._/-]+$/;

const PERSIM_SHARED_SCHEME = 'persim:shared/';

/** Logical path of a `persim:shared/<endpoint>/<name>` reference, or null when the value is not a valid one. */
export function persimSharedLogicalPath(ref: string): string | null {
  const value = ref.trim();
  if (!value.toLowerCase().startsWith(PERSIM_SHARED_SCHEME)) return null;
  const logical = value.slice(PERSIM_SHARED_SCHEME.length).toLowerCase();
  return SHARED_LOGICAL_PATH_RE.test(logical) && !logical.split('/').includes('..') ? logical : null;
}

/** Longest view title a package records, in characters (code points). */
export const MAX_VIEW_TITLE_LENGTH = 200;

/**
 * The title a view row records, wherever it came from (the HTML, a copied package, a bundle): trimmed, the view
 * key when blank, and cut to MAX_VIEW_TITLE_LENGTH. Every title is accepted; saving and importing agree.
 */
export function normalizeViewTitle(raw: string, fallback: string): string {
  const title = raw.trim() || fallback;
  const chars = Array.from(title);
  return chars.length > MAX_VIEW_TITLE_LENGTH ? chars.slice(0, MAX_VIEW_TITLE_LENGTH).join('').trimEnd() : title;
}

/** Package size budgets (§4.1). */
export const ATOMIC_MAX_INDEX_HTML_BYTES = 512 * 1024;
export const ATOMIC_MAX_ASSET_BYTES = 2 * 1024 * 1024;
export const ATOMIC_MAX_PACKAGE_BYTES = 8 * 1024 * 1024;

/** Whitelisted asset extensions inside v2 page packages (assets/*). */
export const ATOMIC_ALLOWED_ASSET_EXTS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'woff2',
  'json',
  'mp4',
] as const;

/** View mount modes (§2.2). */
export const MOUNT_MODES = ['static', 'template', 'scenario', 'isolated'] as const;
export type MountMode = (typeof MOUNT_MODES)[number];

export type StatusbarTone = 'light' | 'dark';
export type PrototypeMode = 'legacy' | 'shadow' | 'atomic';
export type ViewportRenderMode = 'device' | 'bare' | 'thumbnail';

export const SHARED_ASSET_KINDS = ['css', 'js', 'font', 'image', 'svg', 'json'] as const;
export type SharedAssetKind = (typeof SHARED_ASSET_KINDS)[number];

export const PACKAGE_ORIGINS = [
  'mcp',
  'editor',
  'template',
  'import',
  'migration',
  'restore',
  'clone',
  'legacy_archive',
] as const;
export type PackageOrigin = (typeof PACKAGE_ORIGINS)[number];

/** Descriptor of a single view within an atomic v2 page package (§6.1). */
export interface ViewDescriptor {
  key: string;
  title: string;
  mount: MountMode;
  reviewOnly: boolean;
  scenario?: Record<string, unknown>;
  legacyFile?: string;
}

/** Device shell parameters rendered outside the prototype iframe (§2.1, §4.3). */
export interface ShellProfile {
  kind: EndpointKind;
  device: string;
  width: number;
  height: number;
  safeTop: number;
  safeBottom: number;
  capsule: boolean;
  capsuleInset: number;
  capsuleHeight: number;
  statusbar: StatusbarTone;
  homeIndicator: boolean;
}

/** Manifest stored in page_packages.manifest_json for format_version=2 (§6.1). */
export interface PackageManifestV2 {
  format: 2;
  defaultView: string;
  views: ViewDescriptor[];
  sharedPins?: Record<string, { version: number; hash: string }>;
  statusbar?: StatusbarTone;
  compilerVersion: string;
  rulesVersion: string;
}

export function isValidViewKey(key: string): boolean {
  return VIEW_KEY_RE.test(key);
}

export function isAllowedAssetPath(path: string): boolean {
  if (!path.startsWith('assets/') || path.includes('..') || path.includes('\\') || path.includes('?') || path.includes('#')) {
    return false;
  }
  const dot = path.lastIndexOf('.');
  if (dot <= 'assets/'.length || dot === path.length - 1) return false;
  const ext = path.slice(dot + 1).toLowerCase();
  return (ATOMIC_ALLOWED_ASSET_EXTS as readonly string[]).includes(ext);
}
