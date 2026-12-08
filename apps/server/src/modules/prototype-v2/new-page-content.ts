import type { DatabaseSync } from 'node:sqlite';
import { pageEndpointKind, type PackageOrigin } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { commitAtomicPage, GateRejectedError, type CommitAtomicPageResult } from './commit.js';
import { ensureDesktopAdminKitForPage } from './desktop-admin-kit.js';
import { readHead } from './heads.js';
import { readPackageFile } from './package-store.js';
import { prepareAtomicPage, type ViewAttributes } from './prepare.js';

export interface NewPageContentInput {
  projectId: string;
  pageId: string;
  /** One whole index.html: new content, or legacy HTML being converted (migration input). */
  html: string;
  assets?: Record<string, Uint8Array>;
  actor: string;
  origin: PackageOrigin;
  originRef?: string;
  /** Says, in Chinese, what was being done when the gate refused the HTML. */
  rejectedPrefix: string;
  /** Old *.html entry names mapped to view keys (package metadata a copied/imported head carries over). */
  legacyViewFiles?: ReadonlyMap<string, string>;
  /** Per-view title / review-only / default carried over from a copied or imported head; the gate judges them. */
  viewAttributes?: ReadonlyMap<string, ViewAttributes>;
}

/**
 * The only way content enters a page that has no v2 head yet: the HTML goes through the atomic gate and
 * is committed as the page's first head. A refusal throws 422 ATOMIC_GATE_REJECTED with the caller's
 * Chinese prefix and leaves nothing behind (no head, no kit, never a legacy draft as a fallback).
 * Runs inside the caller's transaction when there is one, so the caller's own writes roll back too.
 */
export function commitNewPageContent(db: DatabaseSync, input: NewPageContentInput): CommitAtomicPageResult {
  if (!db.isTransaction) return runTransaction(db, () => commitNewPageContent(db, input));
  const page = db
    .prepare('SELECT e.kind FROM pages p LEFT JOIN endpoints e ON e.id = p.endpoint_id WHERE p.id = ? AND p.project_id = ?')
    .get(input.pageId, input.projectId) as { kind?: string | null } | undefined;
  if (!page) throw new Error(`Page "${input.pageId}" not found in project "${input.projectId}"`);
  const kind = pageEndpointKind(page.kind);
  db.exec('SAVEPOINT new_page_content');
  try {
    // A PC admin page may reference the shared admin kit; publish it first so the gate can see it.
    ensureDesktopAdminKitForPage(db, input.projectId, kind, input.actor);
    const prepared = prepareAtomicPage(db, {
      projectId: input.projectId,
      pageId: input.pageId,
      html: input.html,
      assets: input.assets,
      endpointKind: kind,
      viewAttributes: input.viewAttributes,
    });
    if (!prepared.ok) {
      const error = new GateRejectedError(prepared.report);
      error.message = input.rejectedPrefix + error.message;
      throw error;
    }
    const legacyFiles = input.legacyViewFiles;
    if (legacyFiles?.size) {
      prepared.views = prepared.views.map((v) => (legacyFiles.has(v.viewKey) ? { ...v, legacyFile: legacyFiles.get(v.viewKey) } : v));
    }
    const result = commitAtomicPage(db, prepared, {
      projectId: input.projectId,
      pageId: input.pageId,
      expectedRevision: 0,
      actor: input.actor,
      origin: input.origin,
      originRef: input.originRef,
    });
    db.exec('RELEASE SAVEPOINT new_page_content');
    return result;
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT new_page_content');
    db.exec('RELEASE SAVEPOINT new_page_content');
    throw error;
  }
}

/**
 * Replaces a v2 page's index.html as a new revision, keeping every other file of its current package. The gate
 * decides; a refusal is 422 with the caller's prefix. expectedRevision guards against overwriting a revision the
 * caller did not read. A page without a head has no package to keep: its HTML alone would drop the files and
 * screens of its legacy source, so the caller converts it through readLegacyPageSource + commitNewPageContent.
 */
export function commitPageHtmlEdit(
  db: DatabaseSync,
  input: Omit<NewPageContentInput, 'assets'> & { expectedRevision?: number }
): CommitAtomicPageResult {
  const head = readHead(db, input.pageId);
  if (!head) throw new Error(`Page "${input.pageId}" has no v2 head; convert its legacy source with readLegacyPageSource first`);
  const assets: Record<string, Uint8Array> = Object.create(null);
  const paths = db
    .prepare("SELECT path FROM page_package_files WHERE package_id = ? AND path <> 'index.html' ORDER BY path")
    .all(head.draft_package_id) as Array<{ path: string }>;
  for (const { path } of paths) {
    const file = readPackageFile(db, head.draft_package_id, path);
    if (file) assets[path] = file.bytes;
  }
  const kind = db
    .prepare('SELECT e.kind FROM pages p LEFT JOIN endpoints e ON e.id = p.endpoint_id WHERE p.id = ?')
    .get(input.pageId) as { kind?: string | null } | undefined;
  const prepared = prepareAtomicPage(db, {
    projectId: input.projectId,
    pageId: input.pageId,
    html: input.html,
    assets,
    endpointKind: pageEndpointKind(kind?.kind),
  });
  if (!prepared.ok) {
    const error = new GateRejectedError(prepared.report);
    error.message = input.rejectedPrefix + error.message;
    throw error;
  }
  return commitAtomicPage(db, prepared, {
    projectId: input.projectId,
    pageId: input.pageId,
    expectedRevision: input.expectedRevision ?? head.revision,
    actor: input.actor,
    origin: input.origin,
    originRef: input.originRef,
  });
}
