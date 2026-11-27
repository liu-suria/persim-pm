/**
 * Centralized URL & route parser for Suria AI Workbench + Internal Preview + Project Preview Site.
 * Eliminates ad-hoc window.location regexes scattered across components.
 */

export interface ParsedPreviewRoute {
  isInternalPreview: boolean;
  previewSlug: string | null;
  mode: string | null;
  projectId: string | null;
  guest: string | null;
}

const PREVIEW_PATH_RE = /^\/preview\/([^/?#]+)/;

export function isInternalPreviewPath(pathname?: string): boolean {
  const path =
    pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  return PREVIEW_PATH_RE.test(path);
}

export function extractPreviewSlug(pathname?: string): string | null {
  const path =
    pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  const m = PREVIEW_PATH_RE.exec(path);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

export function parseSiteContextParams(loc?: Pick<Location, 'pathname' | 'search'>): ParsedPreviewRoute {
  const pathname = loc?.pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  const searchStr = loc?.search ?? (typeof window !== 'undefined' ? window.location.search : '');
  const search = new URLSearchParams(searchStr);

  const previewSlug = extractPreviewSlug(pathname);
  const isInternalPreview = Boolean(previewSlug);
  const mode = search.get('mode') || (previewSlug ? 'formal-review' : null);
  const projectId =
    search.get('projectId') ||
    previewSlug ||
    (mode === 'formal-review' ? search.get('project') : null);
  const guest = search.get('guest');

  return {
    isInternalPreview,
    previewSlug,
    mode,
    projectId,
    guest,
  };
}

export function buildInternalPreviewUrl(
  projectSlug: string,
  params?: Record<string, string | null | undefined>
): string {
  const base = `/preview/${encodeURIComponent(projectSlug)}`;
  if (!params) return base;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && String(v).trim() !== '') {
      sp.set(k, String(v).trim());
    }
  }
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}
