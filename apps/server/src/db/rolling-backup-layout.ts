import { dirname, join, resolve } from 'node:path';

export const AUTO_BACKUP_FILE_RE = /^suria-v2-auto-(\d{8}-\d{6})(?:-(\d+))?\.sqlite$/;

export function rollingBackupFilename(stamp: string, sequence: number): string {
  const suffix = sequence ? '-' + String(sequence).padStart(2, '0') : '';
  return `suria-v2-auto-${stamp}${suffix}.sqlite`;
}

export function rollingBackupsDirectory(dbPath: string): string {
  return join(dirname(resolve(dbPath)), 'backups');
}

export function companionDirectory(backupFile: string): string {
  return backupFile + '.files';
}
