import { readRootFile } from '../../utils/safe-file.js';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isReviewAssetPath } from '../../utils/assets-root.js';
import { pageResourceValidator } from './page-resources.js';

export function readProjectAsset(root: string, relative: string) {
  if (!isReviewAssetPath(relative) || relative.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('无效资源路径');
  return readRootFile(root, relative);
}

export type SharedPackageFiles = Map<string, Map<string, { hash: string; bytes: Buffer }>>;

export function pagePackageFingerprint(db: DatabaseSync, assetsRoot: string, id: string, html?: string, sharedFiles?: SharedPackageFiles) {
  const row = db.prepare('SELECT j.slug,p.entry_file FROM pages p JOIN projects j ON j.id=p.project_id WHERE p.id=?').get(id);
  if (!row) return null;
  const slug = String(row.slug);
  if (![slug, id].every(s => /^[\w-]+$/.test(s))) throw new Error('无效页面目录');
  const root = join(assetsRoot, slug), prefix = 'pages/' + id + '/';
  if ([assetsRoot, root].some(dir => lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())) throw new Error('项目资源目录不能重定向');
  const hashes = new Map<string, string>();
  const dataRoots = ['data/', 'shared/data/', 'shared-data/', 'project-assets/data/'];
  const existingShared = sharedFiles?.get(root);
  const shared = existingShared ?? new Map<string, { hash: string; bytes: Buffer }>();
  const read = (path: string) => {
    const cached = shared.get(path);
    if (cached) {
      hashes.set(path, cached.hash);
      return cached.bytes;
    }
    const bytes = readProjectAsset(root, path);
    const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : 'missing';
    hashes.set(path,hash);
    if (sharedFiles && bytes && !path.startsWith('pages/')) shared.set(path,{ hash, bytes });
    return bytes;
  };
  let dynamic = false;
  const validate = pageResourceValidator(slug, id, read, {
    allowMissingAssets: true, assetsOnly: true, onDynamic: () => { dynamic = true; }
  });
  const walk = (dir: string) => {
    const location = join(root, dir);
    if (realpathSync(location) !== resolve(realpathSync(root), dir)) throw new Error('页面资源目录不能重定向');
    for (const file of readdirSync(location, { withFileTypes: true })) {
      const path = dir + file.name;
      if (file.isDirectory()) walk(path + '/');
      else {
        const bytes = read(path);
        if (dir.startsWith(prefix) && bytes && /\.(?:html?|svg|css|[cm]?js)$/i.test(path)) {
          validate(path.slice(prefix.length), bytes.toString(), /\.css$/i.test(path) ? 'css' : /\.[cm]?js$/i.test(path) ? 'js' : 'html');
        }
      }
    }
  };
  if (lstatSync(join(root, prefix), { throwIfNoEntry: false })) walk(prefix);
  if (!existingShared) {
    for (const dataDir of dataRoots) {
      if (lstatSync(join(root,dataDir), { throwIfNoEntry: false })) walk(dataDir);
    }
    sharedFiles?.set(root, shared);
  } else {
    for (const [path, file] of shared) {
      if (dataRoots.some(dir => path.startsWith(dir))) hashes.set(path, file.hash);
    }
  }
  const entry = String(row.entry_file || 'index.html');
  if (html) validate(entry, html);
  if (!hashes.size && !dynamic) return null;
  const files = [...hashes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  // The page's own folder, as it was read for this fingerprint.
  const own = files.filter(([path, hash]) => path.startsWith(prefix) && hash !== 'missing');
  return { hash: createHash('sha256').update(JSON.stringify([entry, files])).digest('hex'), files: files.map(([path]) => path), dynamic, own };
}
