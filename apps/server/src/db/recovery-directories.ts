import { posix } from 'node:path';

export const MAX_RECOVERY_DIRECTORIES = 4000;

export function recoveryDirectories(paths: Iterable<unknown>) {
  const dirs = new Set<string>();
  for (const path of paths) {
    if (dirs.size >= MAX_RECOVERY_DIRECTORIES) throw new Error('灾备目录数量超过上限');
    if (
      typeof path !== 'string' ||
      Buffer.byteLength(path) > 4095 ||
      !/^(assets|assets-private)(\/|$)/.test(path) ||
      path.includes('\\') ||
      path.includes('\0') ||
      path.split('/').some((p) => !p || p === '.' || p === '..') ||
      dirs.has(path)
    )
      throw new Error('灾备目录清单包含重复或无效路径');
    dirs.add(path);
  }
  for (const dir of dirs) {
    if (dir.includes('/') && !dirs.has(posix.dirname(dir))) throw new Error('灾备目录清单缺少父目录');
  }
  return dirs;
}
