/** Opens a requirement's PRD in the standalone reader tab (?prd=<id>). Kept apart from PrdReader so callers don't pull the reader chunk in. */
export function openPrdReader(id: string, annotationId?: string) {
  const url = new URL(window.location.href);
  for (const key of ['page', 'entry', 'ver', 'version', 'tab', 'annotation', 'comments']) url.searchParams.delete(key);
  if (annotationId) url.searchParams.set('annotation', annotationId);
  url.searchParams.set('view', 'requirements');
  url.searchParams.set('req', id);
  url.searchParams.set('prd', id);
  url.hash = '';
  window.open(url, '_blank', 'noopener,noreferrer');
}
