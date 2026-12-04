/** v2.7.12: the one JSON-parsing helper (previously copy-pasted in four modules). */

/** Parses JSON; on failure returns the raw string unchanged. */
export function safeParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Parses JSON; returns `fallback` for empty input or invalid JSON. */
export function parseJsonOr<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Parses a JSON object string; returns `{}` for empty, invalid, or non-object (array, scalar) inputs. */
export function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Parses a JSON array string; returns `[]` for empty, invalid, or non-array inputs. */
export function parseJsonArray<T = unknown>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Parses a JSON string array into deduplicated, trimmed non-empty strings. An item that cannot become
 * text throws: reference checks (work-order requirement/page links) must not mistake a bad row for "no links".
 */
export function parseJsonStringArray(raw: unknown): string[] {
  return Array.from(
    new Set(
      parseJsonArray<unknown>(raw)
        .map(x => String(x ?? '').trim())
        .filter(Boolean)
    )
  );
}

/** A list stored as a JSON array or, in older rows, a delimited string (endpoint target users). */
export function parseEndpointTargetUsersJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(v => String(v ?? '').trim()).filter(Boolean);
      }
    } catch {
      return raw.split(/[\n,，、;；]+/).map(s => s.trim()).filter(Boolean);
    }
  }
  return [];
}
