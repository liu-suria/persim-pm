import type { DatabaseSync } from 'node:sqlite';
import { pageEndpointKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { commitAtomicPage, GateRejectedError } from './commit.js';
import { readHead } from './heads.js';
import { readPackageFile } from './package-store.js';
import { prepareAtomicPage } from './prepare.js';

/**
 * A revised copy of a v2 page starts from the source's current package (index.html + every
 * package asset), committed as the new page's first atomic head through the write kernel.
 * The legacy draft or disk folder a v2 source may have left behind is stale and never copied.
 * Returns false when the source has no v2 head; the caller keeps its legacy behaviour.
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
  const paths = db
    .prepare("SELECT path FROM page_package_files WHERE package_id = ? AND path <> 'index.html' ORDER BY path")
    .all(head.draft_package_id) as Array<{ path: string }>;
  const assets: Record<string, Uint8Array> = Object.create(null);
  for (const { path } of paths) {
    const file = readPackageFile(db, head.draft_package_id, path);
    if (!file) throw new CommandError('来源页面的原子包文件缺失：' + path, 409, 'ATOMIC_SOURCE_INCOMPLETE');
    assets[path] = file.bytes;
  }
  const kind = db
    .prepare('SELECT e.kind FROM pages p LEFT JOIN endpoints e ON e.id = p.endpoint_id WHERE p.id = ?')
    .get(input.newPageId) as { kind?: string | null } | undefined;
  const prepared = prepareAtomicPage(db, {
    projectId: input.projectId,
    pageId: input.newPageId,
    html: Buffer.from(index.bytes).toString('utf8'),
    assets,
    endpointKind: pageEndpointKind(kind?.kind),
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
