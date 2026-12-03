import { join } from 'node:path';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { sha256 } from '../../utils/ids.js';
import { CommandError } from '../../utils/command.js';

/** The directory is a private, independent staged copy. The source and shared assets stay immutable. */
export function relocatePageCopy(stage: string, slug: string, source: string, target: string, draft?: string) {
  const original = '/project-assets/' + slug + '/pages/' + source + '/';
  const replacement = '/project-assets/' + slug + '/pages/' + target + '/';
  const relocate = (text: string) => text.replaceAll(original, replacement);
  const marker = join(stage, '.suria-index-mirror');
  const index = join(stage, 'index.html');
  const mirrored =
    existsSync(marker) &&
    existsSync(index) &&
    readFileSync(marker, 'utf8').trim() === sha256(readFileSync(index, 'utf8'));
  function visit(dir: string) {
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, file.name);
      if (file.isDirectory()) {
        visit(path);
        continue;
      }
      if (!/\.(?:html?|xhtml|css|[cm]?js|json|svg|webmanifest)$/i.test(file.name)) continue;
      const bytes = readFileSync(path);
      if (!bytes.includes(original)) continue;
      const text = bytes.toString('utf8');
      if (!Buffer.from(text).equals(bytes))
        throw new CommandError('含来源页面地址的文件不是 UTF-8，无法迁移：' + file.name, 409);
      writeFileSync(path, relocate(text));
    }
  }
  visit(stage);
  if (mirrored) writeFileSync(marker, sha256(readFileSync(index, 'utf8')));
  return draft === undefined ? undefined : relocate(draft);
}
