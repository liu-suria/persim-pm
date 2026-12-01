import { statSync } from 'node:fs';
import { join } from 'node:path';
import { BoundedCache } from './bounded-cache.js';
import { readPageFile } from './safe-file.js';

/**
 * A page bundle's entries manifest (`pages/<id>/entries.json`): the named screens inside one
 * page. Storage-level, so identity checks, requirement views and review rendering share it.
 */
export type PageEntryItem = { code: string; title: string; file: string; mirrorsMain?: boolean };
const pageEntriesCache = new BoundedCache<string, PageEntryItem[]>({ maxEntries: 512 });

export function loadPageEntries(
  assetsRootDir: string,
  projectSlug: string,
  pageId: string
): PageEntryItem[] {
  if (!/^[\w-]+$/.test(projectSlug) || !/^[\w-]+$/.test(pageId)) return [];
  const fullPath = join(assetsRootDir, projectSlug, 'pages', pageId, 'entries.json');
  try {
    let mtimeMs: number;
    try {
      mtimeMs = statSync(fullPath).mtimeMs;
    } catch {
      pageEntriesCache.delete(fullPath);
      return [];
    }
    const cached = pageEntriesCache.get(fullPath, mtimeMs);
    if (cached) return cached;
    const manifest = readPageFile(assetsRootDir, projectSlug, pageId, 'entries.json');
    if (!manifest) return [];
    const parsed = JSON.parse(manifest.toString('utf8'));
    return pageEntriesCache.set(fullPath, Array.isArray(parsed) ? parsed : [], mtimeMs);
  } catch {
    return [];
  }
}
