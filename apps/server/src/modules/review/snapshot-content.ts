import { sha256 } from '../../utils/ids.js';
import { listProjectFlowBlueprints, listProjectFlows } from '../flows/service.js';
import { projectReviewFlows } from '../flows/review-projection.js';
import { readAcceptanceItems } from '../requirements/acceptance-items.js';
import { reviewFlowRows, reviewLinkRows, reviewNotificationRows } from '../page-graph/review-relations.js';
import { scanPageMarkupEdges } from '../page-graph/link-scan.js';
import type { PageDbRow } from '../page-graph/page-graph-types.js';
import { listPackageSharedRefs, readPackage, readPackageFile } from '../prototype-v2/package-store.js';
import { sharedRefsInHtml } from '../prototype-v2/render.js';
import { missingLocalReferences, packageScreens } from '../prototype-v2/page-source.js';
import type { ReleaseMilestone } from './confirmed-release.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { listProjectVersionsWithBindings } from '../versions/version-query.js';
import { endpointRenderCss, endpointRuntimeJs } from '../ui-library/render.js';
import type { FrozenCatalog, Manifest, RequirementPageRefRow, Row, Snapshot, SnapshotItem } from '../review-access/snapshot-store.js';
import { liveRequirementPageRefs } from '../review-access/snapshot-store.js';
import { CommandError } from '../../utils/command.js';

export type { FrozenCatalog, Manifest, RequirementPageRefRow, Row, Snapshot, SnapshotItem };

function reviewEndpointStyles(db: DatabaseSync, projectId: string, endpoints: Row[]) {
  const themes: Record<string, string> = {};
  for (const ep of endpoints)
    themes[String(ep.id)] = endpointRenderCss(db, projectId, String(ep.id)) ?? '';
  const runtimes: Record<string, string> = {};
  for (const ep of endpoints) {
    const js = endpointRuntimeJs(db, String(ep.id));
    if (js) runtimes[String(ep.id)] = js;
  }
  return { themes, runtimes };
}

export function prepareReviewContent(
  app: Pick<FastifyInstance, 'db'>,
  project: { id: string; slug: string },
  manifest: Manifest,
  milestones: Map<string, ReleaseMilestone>,
  inserted?: Set<string>,
  collectNewBlobs?: Map<string, Buffer>
) {
  const db = app.db;
  const hasBlob = db.prepare('SELECT 1 FROM review_content_blobs WHERE hash=?');
  const addBlob = collectNewBlobs
    ? null
    : db.prepare('INSERT OR IGNORE INTO review_content_blobs(hash,bytes) VALUES(?,?)');
  const capturedFiles = new Map<string, string>();
  const localBytes = new Map<string, Buffer>();
  function capture(path: string, bytes: Buffer, hash = sha256(bytes)) {
    const prior = capturedFiles.get(path);
    localBytes.set(hash, bytes);
    if (prior && prior !== hash) throw new CommandError('同一资源路径存在不同定稿内容，请统一依赖后重新定稿：' + path, 409);
    if (collectNewBlobs) {
      if (!collectNewBlobs.has(hash) && !hasBlob.get(hash)) {
        collectNewBlobs.set(hash, bytes);
      }
    } else if (inserted && addBlob && !hasBlob.get(hash) && addBlob.run(hash, bytes).changes) {
      inserted.add(hash);
    }
    capturedFiles.set(path, hash);
    return hash;
  }
  const activePageIds = new Set(manifest.pages.map(p => p.id));
  // The candidate owns its criteria from creation, even if activated after another edit.
  for (const requirement of manifest.requirements) {
    const criteria = readAcceptanceItems(db, project.id, requirement.id).map(
      ({ id, title, givenText, whenText, thenText, status }) => ({ id, title, givenText, whenText, thenText, status })
    );
    const bytes = Buffer.from(JSON.stringify(criteria));
    requirement.acceptanceHash = sha256(bytes);
    capture(`documents/acceptance/${requirement.id}`, bytes, requirement.acceptanceHash);
  }
  const reqIds = new Set(manifest.requirements.map(r => r.id));
  const requirements: Row[] = db
    .prepare('SELECT * FROM requirements WHERE project_id=? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC')
    .all(project.id).filter(row => reqIds.has(String(row.id)));
  const pages: Row[] = db
    .prepare('SELECT * FROM pages WHERE project_id=? AND deleted_at IS NULL ORDER BY sort_order,created_at')
    .all(project.id).filter(row => activePageIds.has(String(row.id)));
  const endpoints = db
    .prepare('SELECT * FROM endpoints WHERE project_id=? ORDER BY created_at')
    .all(project.id);
  const { themes, runtimes } = reviewEndpointStyles(db, project.id, endpoints);
  const emptyPageCodes: string[] = [];
  const pageItems = new Map(manifest.pages.map(page => [page.id, page]));
  // Each page publishes the sealed package its latest version froze (selectConfirmedRelease checked it):
  // its views are the page's screens, and every shared asset it loads must be pinned by this release.
  const pins = manifest.sharedAssetPins ?? {};
  for (const page of manifest.pages) {
    const packageId = page.packageId;
    const pkg = packageId ? readPackage(db, packageId) : null;
    if (!packageId || !pkg) throw new CommandError('页面的定稿版本是旧格式，请重新定稿：' + page.code, 409);
    const missing = missingLocalReferences(db, packageId);
    if (missing.length) throw new CommandError('页面引用的本地文件不在定稿包里，请重新定稿：' + page.code + ' → ' + missing.slice(0, 5).join('、'), 409);
    // Every text file the page can render (index.html, and SVG/CSS/JSON the renderer may inline) is scanned.
    const textPaths = (db.prepare(
      "SELECT path FROM page_package_files WHERE package_id = ? AND (path = 'index.html' OR lower(path) GLOB '*.svg' OR lower(path) GLOB '*.css' OR lower(path) GLOB '*.json')"
    ).all(packageId) as Array<{ path: string }>).map(row => row.path);
    const refs = new Set([...listPackageSharedRefs(db, packageId).map(r => r.logical_path.toLowerCase()),
      ...textPaths.flatMap(path => {
        const file = readPackageFile(db, packageId, path);
        return file ? sharedRefsInHtml(Buffer.from(file.bytes).toString('utf8')) : [];
      })]);
    const unpinned = [...refs].filter(path => !pins[path]);
    if (unpinned.length) throw new CommandError('页面引用的共享资源尚未发布：' + page.code + ' → ' + unpinned.slice(0, 5).join('、'), 409);
    page.bundleHash = pkg.package_hash;
    page.entries = packageScreens(db, packageId);
  }
  const readContent = db.prepare('SELECT content FROM milestones WHERE id=?');
  for (const kind of ['requirements', 'pages'] as const) {
    for (const row of kind === 'pages' ? pages : requirements) {
      const id = String(row.id);
      const ms = milestones.get(id)!;
      const bytes = Buffer.from(String(readContent.get(ms.id)!.content));
      row.confirmed_version = ms.version;
      row.confirmed_at = ms.confirmed_at;
      row.releaseMilestone = {id:ms.id, version:ms.version, label:ms.label, note:ms.note,
        confirmed_by:ms.confirmed_by, confirmed_at:ms.confirmed_at, content_hash:ms.content_hash};
      capture(`documents/${kind}/${id}`, bytes);
      if (kind === 'requirements') {
        capture('documents/requirements-confirmed/' + id, bytes);
        continue;
      }
      const item = pageItems.get(id)!;
      row.packageId = item.packageId;
      row.entries = item.entries;
      if (!bytes.toString().trim()) emptyPageCodes.push(String(row.code));
    }
  }
  const pageLinks = reviewLinkRows(db, project.id).filter(link => link.origin !== 'auto_scan' &&
    activePageIds.has(link.source_page_id) && (!link.target_page_id || activePageIds.has(link.target_page_id)));
  const graphPages = pages as unknown as PageDbRow[];
  const catalog: FrozenCatalog = {
    storyboard: projectReviewFlows({
      requirementFlows: listProjectFlows(db, project.id),
      projectFlows: listProjectFlowBlueprints(db, project.id)
    }, new Set([...reqIds, ...pages.map(p => String(p.requirement_id))]), activePageIds),
    requirementPageRefs: liveRequirementPageRefs(db, project.id).filter(ref => reqIds.has(ref.requirement_id) && activePageIds.has(ref.page_id)),
    flowRules: reviewFlowRows(db, project.id).filter(rule =>
      (!rule.requirement_id || reqIds.has(rule.requirement_id)) &&
      [rule.page_id, rule.source_page_id, rule.target_page_id].every(id => !id || activePageIds.has(id))),
    pageNotifications: reviewNotificationRows(db, project.id).filter(note => activePageIds.has(String(note.page_id))),
    pageLinks,
    fallbackLinks: graphPages.flatMap(page => scanPageMarkupEdges(project.id, page,
      String(readContent.get(milestones.get(page.id)!.id)!.content), graphPages, 'auto_' + page.id + '_', page.updated_at)),
    requirements,
    pages,
    endpoints,
    themes,
    runtimes,
    projectName: String((db.prepare('SELECT name FROM projects WHERE id = ?').get(project.id) as { name?: string } | undefined)?.name ?? ''),
    // A version keeps requirements whose PRD or at least one prototype is in the release.
    versions: listProjectVersionsWithBindings(app.db, project.id).map(v => ({ ...v, requirementIds: v.requirementIds.filter(id =>
      reqIds.has(id) || pages.some(page => String(page.requirement_id) === id)) }))
  };
  return { catalog, files: capturedFiles, emptyPageCodes };
}

