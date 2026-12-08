import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { CommandError } from '../../utils/command.js';
import { nowIso } from '../../utils/ids.js';

export interface PageHeadRow {
  page_id: string;
  project_id: string;
  draft_package_id: string;
  previous_package_id: string | null;
  legacy_package_id: string | null;
  revision: number;
  updated_by: string;
  updated_at: string;
}

export class HeadConflictError extends CommandError {
  readonly expectedRevision: number;
  readonly actualRevision: number;

  constructor(pageId: string, expectedRevision: number, actualRevision: number) {
    super(
      `页面 "${pageId}" 版本冲突：期望 revision ${expectedRevision}，实际 ${actualRevision}`,
      409,
      'REVISION_CONFLICT'
    );
    this.name = 'HeadConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

export class HeadNotFoundError extends CommandError {
  constructor(pageId: string) {
    super(`页面 "${pageId}" 尚未初始化原子原型 v2 指针`, 404, 'HEAD_NOT_FOUND');
    this.name = 'HeadNotFoundError';
  }
}

export class NoPreviousPackageError extends CommandError {
  constructor(pageId: string) {
    super(`页面 "${pageId}" 没有可回退的上一版本`, 409, 'NO_PREVIOUS_PACKAGE');
    this.name = 'NoPreviousPackageError';
  }
}

/** Reads the mutable v2 head pointer for a page, or null if the page is still on v1. */
export function readHead(db: DatabaseSync, pageId: string): PageHeadRow | null {
  const row = db
    .prepare(
      `SELECT page_id, project_id, draft_package_id, previous_package_id,
              legacy_package_id, revision, updated_by, updated_at
       FROM page_heads
       WHERE page_id = ?`
    )
    .get(pageId) as PageHeadRow | undefined;
  return row ?? null;
}

export interface RestorePreviousResult {
  revision: number;
  draftPackageId: string;
  previousPackageId: string;
  head: PageHeadRow;
}

/**
 * Atomically swaps `draft_package_id` and `previous_package_id` with CAS (`revision + 1`).
 * Supports instant single-page rollback (R1' in §8.8).
 */
export function restorePrevious(
  db: DatabaseSync,
  pageId: string,
  expectedRevision: number,
  actor = 'system'
): RestorePreviousResult {
  if (!db.isTransaction) {
    return runTransaction(db, () => restorePrevious(db, pageId, expectedRevision, actor));
  }

  const head = readHead(db, pageId);
  if (!head) {
    throw new HeadNotFoundError(pageId);
  }
  if (head.revision !== expectedRevision) {
    throw new HeadConflictError(pageId, expectedRevision, head.revision);
  }
  if (!head.previous_package_id) {
    throw new NoPreviousPackageError(pageId);
  }

  const nextDraft = head.previous_package_id;
  const nextPrevious = head.draft_package_id;
  const nextRevision = head.revision + 1;
  const updatedAt = nowIso();

  const res = db
    .prepare(
      `UPDATE page_heads
       SET draft_package_id = ?,
           previous_package_id = ?,
           revision = ?,
           updated_by = ?,
           updated_at = ?
       WHERE page_id = ? AND revision = ?`
    )
    .run(nextDraft, nextPrevious, nextRevision, actor, updatedAt, pageId, expectedRevision);

  if (Number(res.changes) !== 1) {
    const current = readHead(db, pageId);
    throw new HeadConflictError(pageId, expectedRevision, current?.revision ?? -1);
  }

  const updated = readHead(db, pageId)!;
  return {
    revision: updated.revision,
    draftPackageId: updated.draft_package_id,
    previousPackageId: updated.previous_package_id!,
    head: updated,
  };
}

/**
 * Moves the head to a new revision without a new package (e.g. a spec-only save), under the same
 * CAS rule as a package commit, so two saves based on one revision cannot both succeed.
 */
export function bumpHeadRevision(db: DatabaseSync, pageId: string, expectedRevision: number, actor: string): number {
  const result = db
    .prepare('UPDATE page_heads SET revision = revision + 1, updated_by = ?, updated_at = ? WHERE page_id = ? AND revision = ?')
    .run(actor, nowIso(), pageId, expectedRevision);
  if (Number(result.changes) !== 1) {
    const head = readHead(db, pageId);
    if (!head) throw new HeadNotFoundError(pageId);
    throw new HeadConflictError(pageId, expectedRevision, head.revision);
  }
  return expectedRevision + 1;
}
