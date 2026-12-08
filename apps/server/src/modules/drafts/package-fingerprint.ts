import { sha256 } from '../../utils/ids.js';
import { readProjectAsset } from '../../utils/project-assets.js';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { pageResourceValidator } from './page-resources.js';

export type SharedPackageFiles = Map<string, Map<string, { hash: string; bytes: Buffer | undefined }>>;

type FingerprintResult = { hash: string; files: string[]; dynamic: boolean; own: Array<[string, string]> } | null;

interface CachedFingerprintDep {
  abs: string;
  missing: boolean;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

interface CachedFingerprintEntry {
  result: FingerprintResult;
  deps: CachedFingerprintDep[];
}

const MAX_FP_CACHE = 1024;
const pageFingerprintCache = new Map<string, CachedFingerprintEntry>();

function statOwnDir(root: string, prefix: string): { sig: string; exists: boolean } {
  const start = join(root, prefix);
  if (!lstatSync(start, { throwIfNoEntry: false })) return { sig: '', exists: false };
  const realRoot = realpathSync(root);
  const parts: string[] = [];
  const walkStat = (dir: string) => {
    const location = join(root, dir);
    if (realpathSync(location) !== resolve(realRoot, dir)) throw new Error('页面资源目录不能重定向');
    for (const file of readdirSync(location, { withFileTypes: true })) {
      const path = dir + file.name;
      if (file.isDirectory()) walkStat(path + '/');
      else {
        const st = lstatSync(join(root, path));
        if (st.isSymbolicLink()) throw new Error('页面资源目录不能重定向');
        parts.push(`${path}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
      }
    }
  };
  walkStat(prefix);
  parts.sort();
  return { sig: parts.join('|'), exists: true };
}

function depsUnchanged(deps: CachedFingerprintDep[]): boolean {
  for (const dep of deps) {
    const st = lstatSync(dep.abs, { throwIfNoEntry: false });
    if (dep.missing) {
      if (st) return false;
      continue;
    }
    if (!st || st.isSymbolicLink() || st.size !== dep.size || st.mtimeMs !== dep.mtimeMs || st.ctimeMs !== dep.ctimeMs) {
      return false;
    }
  }
  return true;
}

export function pagePackageFingerprint(db: DatabaseSync, assetsRoot: string, id: string, html?: string, sharedFiles?: SharedPackageFiles): FingerprintResult {
  const row = db.prepare('SELECT j.slug,p.entry_file FROM pages p JOIN projects j ON j.id=p.project_id WHERE p.id=?').get(id);
  if (!row) return null;
  const slug = String(row.slug);
  if (![slug, id].every(s => /^[\w-]+$/.test(s))) throw new Error('无效页面目录');
  const root = join(assetsRoot, slug), prefix = 'pages/' + id + '/';
  if ([assetsRoot, root].some(dir => lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())) throw new Error('项目资源目录不能重定向');
  const entry = String(row.entry_file || 'index.html');
  const htmlHash = html ? sha256(html) : '';
  const ownStat = statOwnDir(root, prefix);
  const cacheKey = `${root}\0${id}\0${entry}\0${htmlHash}\0${ownStat.sig}`;
  const cachedEntry = pageFingerprintCache.get(cacheKey);
  if (cachedEntry && depsUnchanged(cachedEntry.deps)) {
    return cachedEntry.result;
  }

  const hashes = new Map<string, string>();
  const dataRoots = ['data/', 'shared/data/', 'shared-data/', 'project-assets/data/'];
  const existingShared = sharedFiles?.get(root);
  const shared = existingShared ?? new Map<string, { hash: string; bytes: Buffer | undefined }>();
  const touchedNonOwn = new Set<string>();
  const read = (path: string) => {
    if (!path.startsWith(prefix)) touchedNonOwn.add(path);
    const cached = shared.get(path);
    if (cached !== undefined) {
      hashes.set(path, cached.hash);
      return cached.bytes;
    }
    const bytes = readProjectAsset(root, path);
    const hash = bytes ? sha256(bytes) : 'missing';
    hashes.set(path,hash);
    if (sharedFiles && !path.startsWith('pages/')) shared.set(path,{ hash, bytes });
    return bytes;
  };
  let dynamic = false;
  const validate = pageResourceValidator(slug, id, read, {
    allowMissingAssets: true, assetsOnly: true, onDynamic: () => { dynamic = true; }
  });
  let validatedEntryHash: string | null = null;
  let realRoot: string | null = null;
  const walk = (dir: string) => {
    const location = join(root, dir);
    realRoot ??= realpathSync(root);
    if (realpathSync(location) !== resolve(realRoot, dir)) throw new Error('页面资源目录不能重定向');
    for (const file of readdirSync(location, { withFileTypes: true })) {
      const path = dir + file.name;
      if (file.isDirectory()) walk(path + '/');
      else {
        const bytes = read(path);
        if (dir.startsWith(prefix) && bytes && /\.(?:html?|svg|css|[cm]?js)$/i.test(path)) {
          const rel = path.slice(prefix.length);
          validate(rel, bytes.toString(), /\.css$/i.test(path) ? 'css' : /\.[cm]?js$/i.test(path) ? 'js' : 'html');
          if (rel === entry) validatedEntryHash = hashes.get(path) ?? null;
        }
      }
    }
  };
  if (ownStat.exists) walk(prefix);
  if (!existingShared) {
    for (const dataDir of dataRoots) {
      if (lstatSync(join(root,dataDir), { throwIfNoEntry: false })) walk(dataDir);
    }
    sharedFiles?.set(root, shared);
  } else {
    for (const [path, file] of shared) {
      if (file.bytes && dataRoots.some(dir => path.startsWith(dir))) {
        hashes.set(path, file.hash);
        touchedNonOwn.add(path);
      }
    }
  }
  if (html && htmlHash !== validatedEntryHash) validate(entry, html);
  const result: FingerprintResult = !hashes.size && !dynamic
    ? null
    : (() => {
        const files = [...hashes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        const own = files.filter(([path, hash]) => path.startsWith(prefix) && hash !== 'missing');
        return { hash: sha256(JSON.stringify([entry, files])), files: files.map(([path]) => path), dynamic, own };
      })();

  const deps: CachedFingerprintDep[] = [];
  for (const rel of touchedNonOwn) {
    const abs = join(root, rel);
    const st = lstatSync(abs, { throwIfNoEntry: false });
    deps.push(
      st
        ? { abs, missing: false, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs }
        : { abs, missing: true, size: 0, mtimeMs: 0, ctimeMs: 0 }
    );
  }
  if (pageFingerprintCache.size >= MAX_FP_CACHE) pageFingerprintCache.clear();
  pageFingerprintCache.set(cacheKey, { result, deps });
  return result;
}
