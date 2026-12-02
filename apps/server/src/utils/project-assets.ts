import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { hashRootFile, readRootFile } from './safe-file.js';
import { isReviewAssetPath } from './assets-root.js';
import { errorText } from '@persim/shared';

export const PROJECT_ISOLATED_SUBDIRS = ['pages', 'blobs', 'materials', 'shared'] as const;
const POOL = '.cas';
const FORMAT = 'persim-page-content-cache-v1\n';
const staticExtensions = new Set([
  '.css', '.js', '.cjs', '.mjs', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif',
  '.ico', '.woff', '.woff2', '.ttf', '.otf',
]);

export function isPageStaticAsset(path: string): boolean {
  return staticExtensions.has(extname(path).toLowerCase());
}

function directory(path: string, create = false) {
  if (create && !lstatSync(path, {throwIfNoEntry:false})) mkdirSync(path, {mode:0o700});
  if (!lstatSync(path).isDirectory()) throw new Error('资源目录不能重定向：' + path);
}

export function ensureProjectDirectories(assetsRootDir: string, projectSlug: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(projectSlug)) throw new Error('Invalid project slug');
  mkdirSync(assetsRootDir, {recursive:true, mode:0o700});
  directory(assetsRootDir);
  const projectRoot = join(assetsRootDir, projectSlug);
  directory(projectRoot, true);
  for (const sub of PROJECT_ISOLATED_SUBDIRS) directory(join(projectRoot, sub), true);
  return projectRoot;
}

/** Reserve a fresh workspace exclusively. A failed database commit may remove only the empty
 * directories this call created. A directory retained by an operator is never adopted. */
export function reserveProjectDirectories(assetsRoot: string, slug: string): (() => void) | undefined {
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) throw new Error('Invalid project slug');
  mkdirSync(assetsRoot, { recursive: true, mode: 0o700 });
  directory(assetsRoot);
  const root = join(assetsRoot, slug);
  try {
    mkdirSync(root, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return undefined;
    throw error;
  }
  const identity = (path: string) => {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return stat?.isDirectory() ? stat.dev + ':' + stat.ino : null;
  };
  const rootIdentity = identity(root);
  const created = [{ path:root, id:rootIdentity }];
  const cleanup = () => {
    for (const {path,id} of [...created].reverse()) {
      if (!rootIdentity || identity(root) !== rootIdentity || identity(path) !== id) continue;
      try { rmdirSync(path); }
      catch (error) {
        // Preserve anything written externally after reservation, including a replaced directory.
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      }
    }
  };
  try {
    for (const sub of PROJECT_ISOLATED_SUBDIRS) {
      const path = join(root, sub);
      mkdirSync(path, { mode: 0o700 });
      created.push({ path, id: identity(path) });
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}

function openPool(pool: string, create: boolean) {
  if (create && !lstatSync(pool, {throwIfNoEntry:false})) {
    mkdirSync(pool, {mode:0o700});
    writeFileSync(join(pool, 'format'), FORMAT, {flag:'wx', mode:0o600});
  }
  directory(pool);
  if (readRootFile(pool,'format')?.toString() !== FORMAT) throw new Error('私有资源池缺少可核实的格式标记');
}

function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The SQLite page writer serializes publication and GC. The browser always uses its page-scoped alias. */
export function writePageStaticAsset(projectRoot: string, stagedPath: string, content: string | Buffer, existingAlias = false) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  const hash = digest(bytes);
  const blobs = join(projectRoot, 'blobs');
  const pool = join(blobs, POOL);
  directory(projectRoot);
  directory(blobs, true);
  openPool(pool, true);
  const path = join(pool, hash);
  const existing = readRootFile(pool, hash);
  if (existing) {
    if (!existing.equals(bytes)) throw new Error('资源池内容校验失败：' + hash);
  } else {
    const temporary = join(pool, '.write-' + randomUUID());
    try {
      writeFileSync(temporary, bytes, {flag:'wx', mode:0o600});
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, {force:true});
    }
  }
  // Live page files may be edited in place by external integrations. Never share a writable inode
  // between pages, the pool or a retained version. FICLONE falls back to a byte copy when needed.
  if (!existingAlias) copyFileSync(path, stagedPath, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
}

export function gcUnreferencedProjectBlobs(projectRoot: string, options: {dryRun?:boolean} = {}) {
  const dryRun = options.dryRun !== false;
  const result = {
    totalBlobs:0, referencedCount:0, retainedPublicCount:0, orphanFiles:[] as string[],
    candidateBytes:0, reclaimedBytes:0, blockedReason:'',
    retentionNote:'公开 blobs 可能被动态脚本、草稿或历史版本按 URL 引用，全部保留。仅清理私有池内已核实的中断写入临时文件、与当前页面文件内容均不匹配的对象。页面、历史包与快照各自保存完整内容。',
  };
  const blobs = join(projectRoot, 'blobs');
  const pool = join(blobs, POOL);
  const candidates: Array<{name:string; size:number}> = [];
  try {
    if (!lstatSync(projectRoot,{throwIfNoEntry:false})) return result;
    directory(dirname(projectRoot));
    directory(projectRoot);
    if (!lstatSync(blobs,{throwIfNoEntry:false})) return result;
    directory(blobs);
    result.retainedPublicCount = readdirSync(blobs).filter(name => name !== POOL).length;
    result.totalBlobs = result.retainedPublicCount;
    if (!lstatSync(pool,{throwIfNoEntry:false})) return result;
    openPool(pool,false);
    const objects: Array<{hash:string; size:number}> = [];
    for (const name of readdirSync(pool)) {
      if (name === 'format') continue;
      // GC holds the same SQLite writer lock as all page package writes. Only this exact
      // randomUUID format is produced by the staging writer; never unlink redirected entries.
      if (/^\.write-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(name)) {
        const stat = lstatSync(join(pool,name));
        if (!stat.isFile() || stat.nlink !== 1) throw new Error('私有池临时文件无法核实');
        result.totalBlobs++;
        candidates.push({name,size:stat.size});
        continue;
      }
      if (!/^[a-f0-9]{64}$/.test(name)) throw new Error('私有池包含未知文件');
      const file = hashRootFile(pool,name);
      if (!file || name !== file.hash) throw new Error('私有池对象校验失败');
      objects.push(file);
    }
    result.totalBlobs += objects.length;

    const sizes = new Set(objects.map(file => file.size));
    const retained = new Set<string>();
    const pages = join(projectRoot,'pages');
    function scan(relative: string) {
      directory(join(pages,relative));
      for (const entry of readdirSync(join(pages,relative),{withFileTypes:true})) {
        const file = relative ? relative + '/' + entry.name : entry.name;
        if (entry.isDirectory()) scan(file);
        else if (!entry.isFile()) throw new Error('页面目录包含无法核实的文件');
        else if (isPageStaticAsset(file) && sizes.has(lstatSync(join(pages,file)).size)) {
          const data = hashRootFile(pages,file);
          if (!data) throw new Error('盘点期间页面文件发生变化');
          retained.add(data.hash);
        }
      }
    }
    if (objects.length) scan('');
    for (const object of objects) {
      if (retained.has(object.hash)) result.referencedCount++;
      else candidates.push({name:object.hash,size:object.size});
    }
  } catch (error) {
    result.blockedReason = errorText(error, '无法完整核对资源');
    return result;
  }
  for (const {name,size} of candidates) {
    result.orphanFiles.push(POOL + '/' + name);
    result.candidateBytes += size;
    if (!dryRun) {
      unlinkSync(join(pool,name));
      result.reclaimedBytes += size;
    }
  }
  return result;
}

/** Reads a project asset by its validated review-asset path (no traversal, no empty segments). */
export function readProjectAsset(root: string, relative: string) {
  if (!isReviewAssetPath(relative) || relative.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('无效资源路径');
  return readRootFile(root, relative);
}
