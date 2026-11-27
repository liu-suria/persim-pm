import { chmodSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export function privateDirectory(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error('Storage directory cannot be a symbolic link');
  const path = realpathSync(dir);
  // A standalone database can also be opened directly in an existing shared system directory.
  if ([dirname(path), realpathSync(tmpdir()), realpathSync(process.cwd()), resolve(homedir()), '/private/tmp'].includes(path)) return;
  tighten(() => chmodSync(dir, 0o700));
}

/**
 * Tightening permissions is best effort: a file or directory created by another account (for example a
 * root-run VACUUM INTO backup) cannot be chmod-ed by the service user, and that must never stop startup.
 */
function tighten(fn: () => void) {
  try { fn(); } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EACCES') throw err;
  }
}

export function privateFile(path: string, create = false, exclusive = false) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK |
    (create ? constants.O_CREAT : 0) | (exclusive ? constants.O_EXCL : 0);
  const fd = openSync(path, flags, 0o600);
  try {
    if (!fstatSync(fd).isFile()) throw new Error('Storage requires a regular file');
    tighten(() => fchmodSync(fd, 0o600));
  } finally { closeSync(fd); }
}

export const AUTO_BACKUP_FILE_RE = /^suria-v2-auto-(\d{8}-\d{6})(?:-(\d+))?\.sqlite$/;

export function protectBackupDirectory(dir: string) {
  // Backups are protected opportunistically; anything another account owns or locks is left as it is.
  tighten(() => {
    if (!lstatSync(dir, { throwIfNoEntry: false })) return;
    privateDirectory(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && AUTO_BACKUP_FILE_RE.test(entry.name)) tighten(() => privateFile(join(dir, entry.name)));
    }
  });
}
