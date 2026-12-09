import type { DatabaseSync } from 'node:sqlite';
import { pageEndpointKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { commitAtomicPage, GateRejectedError } from './commit.js';
import { readHead } from './heads.js';
import { readPackageFile } from './package-store.js';
import { prepareFromPackage } from './package-rebuild.js';

/**
 * A revised copy of a page starts as an atomic v2 head of its own, committed through the write kernel:
 * the source's current package (index.html + every package asset) is copied. A source without a head has
 * no prototype to copy, so the copy starts empty (returns false).
 * Must run inside the caller's transaction so the new page row and its head land together.
 */
export function cloneAtomicPage(
  db: DatabaseSync,
  input: { projectId: string; sourcePageId: string; newPageId: string; actor: string }
): boolean {
  const head = readHead(db, input.sourcePageId);
  if (!head) return false;
  const index = readPackageFile(db, head.draft_package_id, 'index.html');
  if (!index) {
    throw new CommandError('来源页面的原子包缺少 index.html，请修复后再创建改版', 409, 'ATOMIC_SOURCE_INCOMPLETE');
  }
  const kind = db
    .prepare('SELECT e.kind FROM pages p LEFT JOIN endpoints e ON e.id = p.endpoint_id WHERE p.id = ?')
    .get(input.newPageId) as { kind?: string | null } | undefined;
  // Every package file plus the views' metadata the HTML may not express (title, review-only, default), by view key.
  const prepared = prepareFromPackage(db, {
    projectId: input.projectId,
    pageId: input.newPageId,
    html: Buffer.from(index.bytes).toString('utf8'),
    endpointKind: pageEndpointKind(kind?.kind),
    sourcePackageId: head.draft_package_id,
  });
  if (!prepared.ok) {
    const error = new GateRejectedError(prepared.report);
    error.message = '来源页面未通过原子门禁，无法基于它创建改版：' + error.message;
    throw error;
  }
  commitAtomicPage(db, prepared, {
    projectId: input.projectId,
    pageId: input.newPageId,
    expectedRevision: 0,
    actor: input.actor,
    origin: 'clone',
    originRef: input.sourcePageId,
  });
  return true;
}
