import { DEFAULT_SITE_SETTINGS } from '@persim/shared';

export function browserSiteSettings() {
  return { ...DEFAULT_SITE_SETTINGS, workbenchUrl: typeof window === 'undefined' ? DEFAULT_SITE_SETTINGS.workbenchUrl : window.location.origin };
}

export function reviewSiteHref(domain: string) {
  const trimmed = domain.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function livePreviewHref(slug: string) {
  return `/preview/${encodeURIComponent(slug)}`;
}

/** Render one page with the entry and viewport chosen by its caller. */
export function reviewRenderHref(projectId: string, pageId: string, {
  queryParams, entryFile, mobileViewport = false, draft = false, rev,
}: { queryParams?: string; entryFile?: string | null; mobileViewport?: boolean; draft?: boolean; rev?: string | null } = {}) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/render`;
  const params = new URLSearchParams(queryParams);
  params.delete('entry');
  if (entryFile) params.set('entry', entryFile);
  if (mobileViewport) params.set('viewport', 'mobile');
  if (draft) params.set('source', 'draft');
  if (rev) params.set('rev', rev);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}
