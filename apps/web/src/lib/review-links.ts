export function reviewSiteHref(domain: string) {
  const trimmed = domain.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function livePreviewHref(slug: string) {
  return `/preview/${encodeURIComponent(slug)}`;
}
