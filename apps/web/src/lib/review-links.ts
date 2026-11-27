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
