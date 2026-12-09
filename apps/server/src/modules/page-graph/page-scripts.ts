/**
 * Page sources the graph scans for links beyond the saved `page_links`: the finalized document of a page, or
 * the frozen page document for a published version. (A v2 package carries no scripts: only index.html and
 * media assets.)
 *
 * Extracted links are cached by milestone id or snapshot id (both immutable).
 * Only extraction is cached — targets are still resolved against the current page list on every read.
 */
import { BoundedCache } from '../../utils/bounded-cache.js';
import type { DatabaseSync } from 'node:sqlite';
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
  if (snapshot) {
    // Snapshots without a frozen catalog only kept content hashes; their documents are not scanned.
    const hasDocuments = Boolean(snapshot.manifest.catalog);
    return {
      entryLinks: page => {
        if (!hasDocuments) return undefined;
        const links = cached(`snap:${snapshot.id}:doc:${page.id}`, 'frozen', () =>
          snapshotFile(db, snapshot.id, `documents/pages/${page.id}`)?.toString('utf8'));
        return { links, updatedAt: page.updated_at };
      }
    };
  }

  const latestMilestone = db.prepare(
    `SELECT id, confirmed_at FROM milestones
     WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? ORDER BY version DESC LIMIT 1`
  );
  const milestoneContent = db.prepare('SELECT content FROM milestones WHERE id = ?');
  const latest = (pageId: string) =>
    latestMilestone.get(project.id, pageId) as { id: string; confirmed_at: string } | undefined;

  const confirmedOnly = Boolean(options.confirmedOnly);
  return {
    confirmedOnly,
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
