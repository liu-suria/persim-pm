import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// In-memory databases (tests / ephemeral runs) must never write prototype assets
// into the repository working tree, so they share one per-process temp folder.
const MEMORY_ASSETS_ROOT = join(tmpdir(), `suria-v2-mem-assets-${process.pid}`);

/** Single source of truth for where a database's prototype assets live. */
export function resolveAssetsRootDir(dbPath: string | undefined | null): string {
  if (!dbPath || dbPath === ':memory:') return MEMORY_ASSETS_ROOT;
  return join(dirname(resolve(dbPath)), 'assets');
}
