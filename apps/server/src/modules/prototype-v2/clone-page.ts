import type { DatabaseSync } from 'node:sqlite';
import { pageEndpointKind } from '@persim/shared';
import { CommandError } from '../../utils/command.js';
import { commitAtomicPage, GateRejectedError } from './commit.js';
import { readHead } from './heads.js';
import { listPackageViews, readPackageFile } from './package-store.js';
import { prepareAtomicPage } from './prepare.js';
import { commitNewPageContent } from './new-page-content.js';

/**
 * A revised copy of a page always starts as an atomic v2 head of its own, committed through the
 * write kernel. A v2 source is copied from its current package (index.html + every package asset);
 * the legacy draft or disk folder it may have left behind is stale and never copied.
 * A source without a head is old legacy content: the caller reads it before writing anything (its entry
 * HTML plus every page file it loads, already rewritten to package assets; multi-screen sources are refused
 * there) and passes it as `legacySource`; it is converted through the gate into the new page's first head,
 * or the copy is refused (422) when it does not pass. The source itself is never touched.
 * Returns false only when a headless source has no content at all (the copy starts empty).
 * Must run inside the caller's transaction so the new page row and its head land together.
 */
export function cloneAtomicPage(
  db: DatabaseSync,
  input: { projectId: string; sourcePageId: string; newPageId: string; actor: string; legacySource?: { html: string; assets: Record<string, Uint8Array> } }
): boolean {
  const head = readHead(db, input.sourcePageId);
  if (!head) {
    const legacy = input.legacySource;
    if (!legacy?.html.trim()) return false;
    commitNewPageContent(db, {
      projectId: input.projectId,
      pageId: input.newPageId,
      html: legacy.html,
      assets: legacy.assets,
      actor: input.actor,
      origin: 'clone',
      originRef: input.sourcePageId,
      rejectedPrefix: '来源页面是旧版原型，转换为原子原型 v2 时未通过门禁，无法基于它创建改版：',
    });
    return true;
  }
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
  // Old *.html entry names a migrated source mapped to its views are package metadata, not HTML; carry them
  // over by view key so a flow node or link naming that file still opens the same screen on the copy.
  const legacyFiles = new Map(
    listPackageViews(db, head.draft_package_id)
      .filter((v) => v.legacy_file)
      .map((v) => [v.view_key, v.legacy_file])
  );
  if (legacyFiles.size) {
    prepared.views = prepared.views.map((v) =>
      legacyFiles.has(v.viewKey) ? { ...v, legacyFile: legacyFiles.get(v.viewKey) } : v
    );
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
