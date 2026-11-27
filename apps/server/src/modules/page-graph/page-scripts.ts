/**
 * Page sources the graph scans for links beyond the saved `page_links`:
 *  - a page's local app.js (v2.15);
 *  - v2.17: the entry markup of a page that has no working draft — the entry HTML on disk, else its latest
 *    milestone, for the live graph; the frozen page document for a published version (never live content).
 *
 * v2.17: extracted links are cached. Live files are keyed by their stat (mtime, size, inode) so an edited
 * file is re-read; milestones by content hash; published versions are immutable and keyed by snapshot id.
 * Only extraction is cached — targets are still resolved against the current page list on every read.
 */
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { readProjectAsset } from '../drafts/package-fingerprint.js';
import { snapshotFile, type Snapshot } from '../review/snapshot-content.js';
import { extractHtmlPageLinks } from './link-scan.js';
import type { ExtractedLink, PageDbRow } from './page-graph-types.js';

export interface PageEntryLinks {
  links: ExtractedLink[];
  /** Timestamp the synthetic links carry (the milestone's or the page's). */
  updatedAt: string;
}

export interface PageSourceReader {
  /**
   * v2.17: the reader serves someone who may only see confirmed content (customers / guests, as on the page
   * itself): no page files on disk and no working drafts — only the latest milestone of each page.
   */
  readonly confirmedOnly?: boolean;
  /** Links in the page's app.js (empty when there is none). */
  scriptLinks(page: PageDbRow): ExtractedLink[];
  /** Links in the page's entry markup, for pages with no working draft; undefined when there is no such markup. */
  entryLinks(page: PageDbRow): PageEntryLinks | undefined;
}

const CACHE_LIMIT = 5000;
const cache = new Map<string, { stamp: string; links: ExtractedLink[] }>();

/** A failed read (as opposed to a missing file) is not cached, so it is retried on the next request. */
class ReadFailed extends Error {}

function cached(key: string, stamp: string, load: () => string | undefined): ExtractedLink[] {
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp) {
    // Refresh recency (Map keeps insertion order; the oldest entry is evicted first).
    cache.delete(key);
    cache.set(key, hit);
    return hit.links;
  }
  const text = load();
  const links = text ? extractHtmlPageLinks(text) : [];
  cache.delete(key);
  cache.set(key, { stamp, links });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return links;
}

/** Test hook: entries currently cached. */
export function pageSourceCacheSize(): number {
  return cache.size;
}

export function pageSourceReader(
  db: DatabaseSync,
  assetsRootDir: string,
  project: { id: string; slug: string },
  snapshot?: Snapshot,
  options: { confirmedOnly?: boolean } = {}
): PageSourceReader {
  if (snapshot) {
    const frozen = (page: PageDbRow, kind: string, path: string) =>
      cached(`snap:${snapshot.id}:${kind}:${page.id}`, 'frozen', () => snapshotFile(db, snapshot.id, path)?.toString('utf8'));
    // Snapshots without a frozen catalog only kept content hashes; their documents are not scanned.
    const hasDocuments = Boolean(snapshot.manifest.catalog);
    return {
      scriptLinks: page => frozen(page, 'js', `assets/pages/${page.id}/app.js`),
      entryLinks: page => {
        if (!hasDocuments) return undefined;
        const links = frozen(page, 'doc', `documents/pages/${page.id}`);
        return { links, updatedAt: page.updated_at };
      }
    };
  }

  // Same guards as every other prototype asset read: plain ids only, no redirected project folder,
  // and the file must really be a regular file inside it (symbolic links are not followed out).
  const safeProject = /^[\w-]+$/.test(project.slug);
  const root = join(assetsRootDir, project.slug);
  // Checked on the first disk read only, so a confirmed-only reader (milestones) never touches the folder.
  let usableRoot: boolean | undefined;
  const rootUsable = () => {
    if (usableRoot === undefined) {
      try {
        usableRoot = safeProject && !lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink();
      } catch {
        usableRoot = false;
      }
    }
    return usableRoot;
  };

  const diskLinks = (page: PageDbRow, file: string): ExtractedLink[] | undefined => {
    if (!/^[\w-]+$/.test(page.id) || !file || !rootUsable()) return undefined;
    const relative = `pages/${page.id}/${file}`;
    let stat;
    try {
      stat = lstatSync(join(root, relative), { throwIfNoEntry: false });
    } catch {
      return undefined;
    }
    if (!stat?.isFile()) return undefined;
    try {
      return cached(`live:${project.slug}:${relative}`, `${stat.mtimeMs}:${stat.size}:${stat.ino}`, () => {
        try {
          return readProjectAsset(root, relative)?.toString('utf8');
        } catch {
          throw new ReadFailed();
        }
      });
    } catch (err) {
      if (err instanceof ReadFailed) return undefined;
      throw err;
    }
  };

  const latestMilestone = db.prepare(
    `SELECT id, confirmed_at FROM milestones
     WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? ORDER BY version DESC LIMIT 1`
  );
  const milestoneContent = db.prepare('SELECT content FROM milestones WHERE id = ?');

  const confirmedOnly = Boolean(options.confirmedOnly);
  return {
    confirmedOnly,
    scriptLinks: page => (confirmedOnly ? [] : diskLinks(page, 'app.js') ?? []),
    entryLinks: page => {
      const onDisk = confirmedOnly ? undefined : diskLinks(page, page.entry_file || 'index.html');
      if (onDisk) return { links: onDisk, updatedAt: page.updated_at };
      // A milestone never changes once written, so its id is the cache stamp.
      const milestone = latestMilestone.get(project.id, page.id) as { id: string; confirmed_at: string } | undefined;
      if (!milestone) return undefined;
      const links = cached(`ms:${project.id}:${page.id}`, milestone.id, () =>
        (milestoneContent.get(milestone.id) as { content?: string } | undefined)?.content);
      return { links, updatedAt: milestone.confirmed_at };
    }
  };
}
