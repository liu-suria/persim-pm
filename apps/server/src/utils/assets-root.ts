import type { DatabaseSync } from 'node:sqlite';
import { readRootFile } from './safe-file.js';
import { registerManualCleanup } from '../db/manual-cleanup.js';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';

// In-memory databases (tests / ephemeral runs) must never write prototype assets
// into the repository working tree, so they share one per-process temp folder.
const MEMORY_ASSETS_ROOT = join(tmpdir(), `suria-v2-mem-assets-${process.pid}`);

/** Single source of truth for where a database's prototype assets live. */
export function resolveAssetsRootDir(dbPath: string | undefined | null): string {
  if (!dbPath || dbPath === ':memory:') return MEMORY_ASSETS_ROOT;
  return join(dirname(resolve(dbPath)), 'assets');
}

/** Legacy uploads shared the prototype asset root. Reserve that directory on every asset reader. */
export function isReviewAssetPath(relative: string): boolean {
  const parts = posix.normalize(relative).split('/');
  return !relative.includes('\\') && !parts.includes('..') &&
    !(parts[0]?.toLowerCase() === 'blobs' && parts[1]?.toLowerCase() === '.cas') &&
    !parts.some(part => part.toLowerCase() === 'work-order-attachments');
}

/** Keep suspect files available for manual inspection without serving their contents. */
export function readReviewAsset(db: DatabaseSync, root: string, slug: string, relative: string, sourceId: string) {
  if (![slug, sourceId].every(id => /^[\w-]+$/.test(id)) || !isReviewAssetPath(relative) ||
      relative.split('/').some(part => !part || part === '.' || part === '..')) return undefined;
  const path = slug + '/' + relative;
  try {
    return readRootFile(root, path);
  } catch {
    registerManualCleanup(db, 'review_asset', 'assets', path, sourceId, '无法核实资源真实路径或文件类型');
    return undefined;
  }
}
