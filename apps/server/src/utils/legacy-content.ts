import { createHash } from 'node:crypto';

// Old page packages used both a bare digest filename and the synthetic
// __project-assets__ directory for immutable project-owned media.
export function legacyContentPath(relative: string): string | undefined {
  const parts = relative.split('/');
  if (parts.some((part) => part === '..' || part.includes('\\'))) return undefined;
  const match = /^([a-f\d]{64}\.[a-z\d]+)$/i.exec(parts.at(-1) ?? '');
  return match ? 'project-assets/content/' + match[1] : undefined;
}

export function verifiedLegacyContent(path: string, bytes: Buffer | undefined): Buffer | undefined {
  const name = path.split('/').at(-1) ?? '';
  if (!bytes || createHash('sha256').update(bytes).digest('hex') !== name.split('.')[0].toLowerCase())
    return undefined;
  return bytes;
}
