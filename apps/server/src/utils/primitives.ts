import type { DatabaseSync } from 'node:sqlite';

/**
 * Shared, low-coupling server primitives used across domain modules to eliminate
 * duplicated project lookup, JSON parsing, numeric clamping, and CSV escaping.
 */

export interface ResolvedProjectRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  requirement_code_prefix: string;
}

/** Resolves a non-deleted project by ID or slug. */
export function resolveActiveProject(db: DatabaseSync, idOrSlug: string): ResolvedProjectRow | null {
  const row = db
    .prepare(
      `SELECT id, slug, name, status, requirement_code_prefix
       FROM projects
       WHERE (id = ? OR slug = ?) AND deleted_at IS NULL`
    )
    .get(idOrSlug, idOrSlug) as ResolvedProjectRow | undefined;
  return row ?? null;
}

/** Resolves any project (including soft-deleted) by ID or slug. */
export function resolveAnyProject(db: DatabaseSync, idOrSlug: string): ResolvedProjectRow | null {
  const row = db
    .prepare(
      `SELECT id, slug, name, status, requirement_code_prefix
       FROM projects
       WHERE id = ? OR slug = ?`
    )
    .get(idOrSlug, idOrSlug) as ResolvedProjectRow | undefined;
  return row ?? null;
}

/** Parses JSON safely, returning `fallback` on empty or malformed input. */
export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Clamps a numeric input into `[min, max]`, falling back when NaN/non-finite. */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/** Escapes a single CSV cell per RFC 4180 with spreadsheet formula-injection protection. */
export function csvEscapeCell(value: unknown): string {
  const s = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

/** Builds a complete RFC 4180 CSV document with formula-safe cells. */
export function buildCsvDocument(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const headerLine = headers.map(h => (/["\r\n,]|^[=+\-@\t\r]/.test(h) ? csvEscapeCell(h) : h)).join(',');
  const bodyLines = rows.map(row => row.map(csvEscapeCell).join(','));
  return [headerLine, ...bodyLines].join('\n');
}
