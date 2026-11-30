import type { DatabaseSync } from 'node:sqlite';
import { csvEscapeCell } from '@persim/shared';

export { csvEscapeCell };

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
  review_rev: number;
}

/** Resolves a non-deleted project by ID or slug. */
export function resolveActiveProject(db: DatabaseSync, idOrSlug: string): ResolvedProjectRow | null {
  const row = db
    .prepare(
      `SELECT id, slug, name, status, review_rev, requirement_code_prefix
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
      `SELECT id, slug, name, status, review_rev, requirement_code_prefix
       FROM projects
       WHERE id = ? OR slug = ?`
    )
    .get(idOrSlug, idOrSlug) as ResolvedProjectRow | undefined;
  return row ?? null;
}

export { parseJsonArray, parseJsonOr as safeJsonParse, parseJsonStringArray } from './json.js';

/** Clamps a numeric input into `[min, max]`, falling back when NaN/non-finite. */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/** Builds a complete RFC 4180 CSV document with formula-safe cells. */
export function buildCsvDocument(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const headerLine = headers.map(h => (/["\r\n,]|^[=+\-@\t\r]/.test(h) ? csvEscapeCell(h) : h)).join(',');
  const bodyLines = rows.map(row => row.map(csvEscapeCell).join(','));
  return [headerLine, ...bodyLines].join('\n');
}
