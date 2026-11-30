import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The caller supplies a trusted storage root and an untrusted relative file name. */
function withRootFile<T>(root: string, relative: string, read: (fd: number) => T): T | undefined {
  const parts = relative.split('/');
  if (/[\\\0]/.test(relative) || parts.some(p => !p || p === '.' || p === '..')) throw new Error('无效文件路径');
  try {
    if (!lstatSync(root).isDirectory()) throw new Error('无效存储目录');
    const canonical = realpathSync(root);
    let dir = canonical;
    for (const part of parts.slice(0,-1)) {
      dir = join(dir,part);
      if (!lstatSync(dir).isDirectory()) throw new Error('文件目录不能重定向');
    }
    const path = resolve(canonical,relative);
    const stat = lstatSync(path);
    if (!stat.isFile() || realpathSync(path) !== path) throw new Error('只能读取根目录内的普通文件');
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || realpathSync(path) !== path)
        throw new Error('读取期间文件发生变化');
      return read(fd);
    } finally { closeSync(fd); }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

export function readRootFile(root: string, relative: string): Buffer | undefined {
  return withRootFile(root, relative, fd => readFileSync(fd));
}

export function hashRootFile(root: string, relative: string) {
  return withRootFile(root, relative, fd => {
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let size = 0;
    for (let count; (count = readSync(fd, buffer)) > 0; ) {
      hash.update(buffer.subarray(0, count));
      size += count;
    }
    return {hash:hash.digest('hex'), size};
  });
}

export function readPageFile(root: string, slug: string, page: string, file: string) {
  if (![slug,page].every(s => /^[\w-]+$/.test(s))) throw new Error('无效页面目录');
  return readRootFile(root, slug + '/pages/' + page + '/' + file);
}
