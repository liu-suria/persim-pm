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
