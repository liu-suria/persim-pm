/**
 * v2.15 project-level UI template library (per project × endpoint).
 *
 * Three layers: design tokens (the endpoint style kit), components (`data-ui="admin.filter-bar"`
 * snippets) and scene pages (`data-ui-scene="admin.list"` benchmark pages). Editing touches the
 * draft; publishing freezes an immutable whole-library snapshot with a monotonically increasing
 * version. The import/export document below is a stable, documented contract
 * (docs/UI_LIBRARY_FORMAT.md) — bump `formatVersion` for any breaking change.
 */

export const UI_LIBRARY_FORMAT = 'suria-ui-library';
export const UI_LIBRARY_FORMAT_VERSION = 1;

/** Lowercase dotted code: `admin.filter-bar`, `h5.order-card`, `admin.list`. */
export const UI_LIBRARY_CODE_RE = /^[a-z][a-z0-9-]{0,31}(?:\.[a-z0-9][a-z0-9-]{0,47}){1,3}$/;
/** Block / slot names inside a snippet or scene: `filter`, `table-actions`. */
export const UI_LIBRARY_NAME_RE = /^[a-z][a-z0-9-]{0,47}$/;
/** Reserved `data-ui` value for the dashed "component missing from the library" placeholder. */
export const UI_MISSING_CODE = 'missing';

export const UI_LIBRARY_STATE_KEYS = ['disabled', 'empty', 'error', 'loading'] as const;
export type UiLibraryStateKey = (typeof UI_LIBRARY_STATE_KEYS)[number];

export type UiLibraryItemKind = 'component' | 'scene';

export interface UiLibrarySlot {
  name: string;
  description: string;
}

export interface UiLibraryRequiredBlock {
  /** Matches `data-ui-block="<block>"` in pages built on the scene. */
  block: string;
  name: string;
}

export type UiLibraryStates = Partial<Record<UiLibraryStateKey, string>>;

export interface UiLibraryComponentDoc {
  code: string;
  name: string;
  category: string;
  purpose: string;
  html: string;
  css: string;
  slots: UiLibrarySlot[];
  states: UiLibraryStates;
  devNotes: string;
}

export interface UiLibrarySceneDoc {
  code: string;
  name: string;
  category: string;
  purpose: string;
  html: string;
  css: string;
  requiredBlocks: UiLibraryRequiredBlock[];
  /** Component codes allowed on the scene; empty = any library component. */
  allowedComponents: string[];
  devNotes: string;
}

/** Import / export document and the shape frozen in every published snapshot. */
export interface UiLibraryDocument {
  format: typeof UI_LIBRARY_FORMAT;
  formatVersion: number;
  endpointKind: string;
  name: string;
  /** Endpoint design tokens (same keys as the style kit). Omit on import to leave them unchanged. */
  tokens?: Record<string, unknown>;
  baseCss: string;
  /** Library runtime (icons, interactions) injected into every prototype page of the endpoint. */
  baseJs?: string;
  /** House rules the AI must follow when building from this library. */
  rules?: string[];
  /** Business vocabulary (free-form JSON object). */
  glossary?: Record<string, unknown>;
  components: UiLibraryComponentDoc[];
  scenes: UiLibrarySceneDoc[];
  /** Export only: the published version exported (0 = draft). Ignored on import. */
  version?: number;
  exportedAt?: string;
}

export interface UiLibraryItemRecord {
  id: string;
  kind: UiLibraryItemKind;
  code: string;
  name: string;
  category: string;
  purpose: string;
  html: string;
  css: string;
  slots: UiLibrarySlot[];
  states: UiLibraryStates;
  requiredBlocks: UiLibraryRequiredBlock[];
  allowedComponents: string[];
  devNotes: string;
  sortOrder: number;
  updatedAt: string;
}

export interface UiLibraryRecord {
  id: string;
  projectId: string;
  endpointId: string;
  name: string;
  baseCss: string;
  baseJs: string;
  rules: string[];
  glossary: Record<string, unknown>;
  publishedVersion: number;
  draftDirty: boolean;
  sourceTemplateId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UiLibraryEndpointSummary {
  endpoint: { id: string; code: string; name: string; kind: string; brandColor: string; logoUrl?: string | null };
  library: UiLibraryRecord | null;
  componentCount: number;
  sceneCount: number;
  openGapCount: number;
}

export interface UiLibraryVersionRecord {
  version: number;
  note: string;
  itemCount: number;
  publishedBy: string;
  publishedAt: string;
}

export type UiLibraryGapStatus = 'open' | 'resolved' | 'dismissed';

export interface UiLibraryGapSourcePage {
  pageId: string;
  code: string;
  title: string;
}

export interface UiLibraryGapRecord {
  id: string;
  endpointId: string;
  suggestedCode: string;
  purpose: string;
  suggestion: string;
  sourcePages: UiLibraryGapSourcePage[];
  workOrderId: string | null;
  status: UiLibraryGapStatus;
  resolvedCode: string;
  resolvedVersion: number;
  reportCount: number;
  reportedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface UiLibraryIssue {
  /** JSON-ish path, e.g. `components[3].html`. */
  path: string;
  message: string;
}

export type UiLibraryImportMode = 'merge' | 'replace';

export interface UiLibraryImportReport {
  ok: boolean;
  mode: UiLibraryImportMode;
  errors: UiLibraryIssue[];
  warnings: UiLibraryIssue[];
  added: string[];
  updated: string[];
  removed: string[];
  unchanged: number;
  tokensChanged: boolean;
  /** Shared CSS, runtime script, rules or glossary differ from the draft. */
  settingsChanged: boolean;
  /** Pass back on the real import; it fails if the draft changed after the dry run. */
  draftToken?: string;
}

/** GET /api/projects/:id/ui-libraries */
export interface UiLibraryListResponse {
  endpoints: UiLibraryEndpointSummary[];
}

/** GET /api/projects/:id/endpoints/:epId/ui-library */
export interface UiLibraryDetailResponse {
  endpoint: UiLibraryEndpointSummary['endpoint'];
  projectName: string;
  library: UiLibraryRecord | null;
  items: UiLibraryItemRecord[];
  versions: UiLibraryVersionRecord[];
  gaps: UiLibraryGapRecord[];
  /** Compiled endpoint theme + library CSS for previews (draft). */
  previewCss: string;
  /** Library runtime for previews (draft). */
  previewJs: string;
  /** Fingerprint of the draft shown here; publishing sends it back so a newer draft is never published unseen. */
  draftToken?: string | null;
}

/** Collects every `data-ui="…"` value (in document order, de-duplicated). */
export function extractUiCodes(html: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /\bdata-ui\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const code = (m[1] ?? m[2] ?? '').trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

/** The scene a page declares with `data-ui-scene="…"` (or the alias `data-scene`), or ''. */
export function extractUiScene(html: string): string {
  const m = /\bdata-(?:ui-)?scene\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(html);
  return (m?.[1] ?? m?.[2] ?? '').trim();
}

/** Every `data-ui-block="…"` value present in the HTML. */
export function extractUiBlocks(html: string): Set<string> {
  const out = new Set<string>();
  const re = /\bdata-ui-block\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    for (const part of (m[1] ?? m[2] ?? '').split(/\s+/)) if (part) out.add(part);
  }
  return out;
}
