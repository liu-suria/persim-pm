/**
 * Page sources the graph scans for links beyond the saved `page_links`:
 *  - a page package's scripts (assets/*.js) (the head for draft readers, the finalized or frozen package otherwise);
 *  - the finalized document of a page, or the frozen page document for a published version.
 *
 * Extracted links are cached by package id, milestone id or snapshot id (all immutable).
 * Only extraction is cached — targets are still resolved against the current page list on every read.
 */
import { BoundedCache } from '../../utils/bounded-cache.js';
import type { DatabaseSync } from 'node:sqlite';
import { readHead } from '../prototype-v2/heads.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { type Snapshot } from '../review/snapshot-content.js';
import { snapshotFile } from '../review-access/snapshot-store.js';
import { extractHtmlPageLinks } from './link-scan.js';
import type { ExtractedLink, PageDbRow } from './page-graph-types.js';

export interface PageEntryLinks {
  links: ExtractedLink[];
  /** Timestamp the synthetic links carry (the milestone's or the page's). */
  updatedAt: string;
}

export interface PageSourceReader {
  /**
   * The reader serves someone who may only see confirmed content (customers / guests, as on the page
   * itself): no heads — only the latest milestone of each page.
   */
  readonly confirmedOnly?: boolean;
  /** Links in the page's app.js (empty when there is none). */
  scriptLinks(page: PageDbRow): ExtractedLink[];
  /** Links in the page's entry markup, for pages with no working draft; undefined when there is no such markup. */
  entryLinks(page: PageDbRow): PageEntryLinks | undefined;
}

const cache = new BoundedCache<string, ExtractedLink[]>({ maxEntries: 5000 });

function cached(key: string, stamp: string, load: () => string | undefined): ExtractedLink[] {
  return cache.getOrLoad(key, stamp, () => {
    const text = load();
    return text ? extractHtmlPageLinks(text) : [];
  });
}

/** Test hook: entries currently cached. */
export function pageSourceCacheSize(): number {
  return cache.size;
}

export function pageSourceReader(
  db: DatabaseSync,
  project: { id: string },
  snapshot?: Snapshot,
  options: { confirmedOnly?: boolean } = {}
): PageSourceReader {
  // A package never changes once sealed, so its id is the cache stamp.
  const packageScripts = db.prepare("SELECT path FROM page_package_files WHERE package_id = ? AND path LIKE 'assets/%.js' ORDER BY path");
  const packageScript = (packageId: string | null | undefined): ExtractedLink[] => {
    if (!packageId) return [];
    // Every script the package carries (its local assets/*.js), scanned as one text.
    return cached('pkg:' + packageId + ':js', packageId, () => {
      const paths = packageScripts.all(packageId) as Array<{ path: string }>;
      const texts = paths.flatMap(({ path }) => {
        const file = readPackageFile(db, packageId, path);
        return file ? [Buffer.from(file.bytes).toString('utf8')] : [];
      });
      return texts.length ? texts.join('\n') : undefined;
    });
  };

  if (snapshot) {
    // Snapshots without a frozen catalog only kept content hashes; their documents are not scanned.
    const hasDocuments = Boolean(snapshot.manifest.catalog);
    const packages = new Map(snapshot.manifest.pages.map(page => [page.id, page.packageId ?? null]));
    return {
      scriptLinks: page => packageScript(packages.get(page.id)),
      entryLinks: page => {
        if (!hasDocuments) return undefined;
        const links = cached(`snap:${snapshot.id}:doc:${page.id}`, 'frozen', () =>
          snapshotFile(db, snapshot.id, `documents/pages/${page.id}`)?.toString('utf8'));
        return { links, updatedAt: page.updated_at };
      }
    };
  }

  const latestMilestone = db.prepare(
    `SELECT id, confirmed_at, package_id FROM milestones
     WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? ORDER BY version DESC LIMIT 1`
  );
  const milestoneContent = db.prepare('SELECT content FROM milestones WHERE id = ?');
  const latest = (pageId: string) =>
    latestMilestone.get(project.id, pageId) as { id: string; confirmed_at: string; package_id: string | null } | undefined;

  const confirmedOnly = Boolean(options.confirmedOnly);
  return {
    confirmedOnly,
    // Draft readers see the head's script; confirmed-only readers the latest finalized package's.
    scriptLinks: page => packageScript(confirmedOnly ? latest(page.id)?.package_id : readHead(db, page.id)?.draft_package_id),
    // Pages with a head are scanned from the head by the caller; this covers the finalized document.
    entryLinks: page => {
      const milestone = latest(page.id);
      if (!milestone) return undefined;
      const links = cached(`ms:${project.id}:${page.id}`, milestone.id, () =>
        (milestoneContent.get(milestone.id) as { content?: string } | undefined)?.content);
      return { links, updatedAt: milestone.confirmed_at };
    }
  };
}
