import type { DatabaseSync } from 'node:sqlite';
import { csvEscapeCell } from '@persim/shared';

export { csvEscapeCell };

/**
 * Shared, low-coupling server primitives used across domain modules to eliminate
 * duplicated project lookup, JSON parsing, numeric clamping, and CSV escaping.
 */

/** A `projects` row as stored. */
export type ResolvedProjectRow = {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
  brand_color: string;
  logo_url: string | null;
  public_domain: string | null;
  requirement_code_prefix: string;
  status: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  review_rev: number;
  time_zone: string;
};

/**
 * The one way to turn a route or tool's project reference (ID or slug) into a project.
 * Callers choose whether a project in the trash still counts; the architecture tests reject
 * hand-written `id = ? OR slug = ?` lookups elsewhere.
 */
/** Resolves a non-deleted project by ID or slug. */
export function resolveActiveProject(db: DatabaseSync, idOrSlug: string): ResolvedProjectRow | null {
  const row = db
    .prepare('SELECT * FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .get(idOrSlug, idOrSlug) as ResolvedProjectRow | undefined;
  return row ?? null;
}

/** Resolves any project (including soft-deleted) by ID or slug. */
export function resolveAnyProject(db: DatabaseSync, idOrSlug: string): ResolvedProjectRow | null {
  const row = db
    .prepare('SELECT * FROM projects WHERE id = ? OR slug = ?')
    .get(idOrSlug, idOrSlug) as ResolvedProjectRow | undefined;
  return row ?? null;
}

export { parseJsonArray, parseJsonObject, parseJsonOr, parseJsonStringArray } from './json.js';

/** A JSON-style object: not null, not an array. */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/** Clamps a numeric input into `[min, max]`, falling back when NaN/non-finite. */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/** What every route, tool and job says when a project does not exist or is in the trash (ADR-020). */
export const PROJECT_NOT_FOUND = '项目不存在';

/** The requirement exists in this project and is not in its trash. */
export function requirementInProject(db: DatabaseSync, projectId: string, requirementId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL').get(requirementId, projectId));
}
