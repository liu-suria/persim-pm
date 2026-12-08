/** Opaque tag of an entity-tag, without the weak `W/` prefix: `W/"a"` and `"a"` both give `"a"`. */
function opaqueTag(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith('W/') ? trimmed.slice(2) : trimmed;
}

/**
 * True when an If-None-Match header matches the current entity-tag, so the response may be 304.
 * Uses the weak comparison RFC 9110 prescribes for If-None-Match (`W/"a"` matches `"a"`), accepts
 * comma-separated lists, repeated headers, and `*`.
 */
export function ifNoneMatchHits(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  const current = opaqueTag(etag);
  for (const candidate of splitEntityTags(raw)) {
    if (candidate === '*') return true;
    if (opaqueTag(candidate) === current) return true;
  }
  return false;
}

/** Splits a list of entity-tags on commas outside quotes (an opaque tag may itself contain commas). */
function splitEntityTags(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  for (const ch of raw) {
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
