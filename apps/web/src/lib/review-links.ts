import { DEFAULT_SITE_SETTINGS } from '@persim/shared';

export function browserSiteSettings() {
  return { ...DEFAULT_SITE_SETTINGS, workbenchUrl: typeof window === 'undefined' ? DEFAULT_SITE_SETTINGS.workbenchUrl : window.location.origin };
}

/**
 * The origin of a project's review site from its bound domain, as stored (a bare host or a full URL):
 * https unless a scheme is given, no trailing slash, so paths can be appended. Null when unbound.
 * The one place that turns a public domain into a link.
 */
export function reviewSiteOrigin(domain: string | null | undefined): string | null {
  const trimmed = (domain ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function livePreviewHref(slug: string) {
  return `/preview/${encodeURIComponent(slug)}`;
}

/** Render one page, at the view (screen key) its caller chose or the page's default view. */
export function reviewRenderHref(projectId: string, pageId: string, {
  queryParams, view, draft = false, rev,
}: { queryParams?: string; view?: string | null; draft?: boolean; rev?: string | null } = {}) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(pageId)}/render`;
  const params = new URLSearchParams(queryParams);
  params.delete('entry');
  if (view) params.set('entry', view);
  if (draft) params.set('source', 'draft');
  if (rev) params.set('rev', rev);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

/** The lite review-data address: the formal snapshot, or the live drafts for an internal preview. */
export function reviewDataUrl(projectId: string, live: boolean): string {
  return `/api/projects/${encodeURIComponent(projectId)}/review-data?lite=1${live ? '&source=live' : ''}`;
}
