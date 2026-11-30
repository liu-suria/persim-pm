import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

export const PROJECT_ISOLATED_SUBDIRS = ['pages', 'blobs', 'materials', 'shared'] as const;

const HOISTABLE_EXTENSIONS = new Set([
  '.css',
  '.js',
  '.mjs',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.woff',
  '.woff2',
  '.ttf'
]);

export function sanitizeProjectSlug(slug: string): string {
  const safe = slug.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('Invalid project slug');
  return safe;
}

/**
 * Eagerly initializes the isolated per-project directory skeleton on disk:
 *   <assetsRootDir>/<slug>/
 *     ├── pages/      # per-page-version isolated HTML folders
 *     ├── blobs/      # immutable content-addressed shared static assets
 *     ├── materials/  # project-specific reference materials
 *     └── shared/     # project-specific shared scripts/themes/data
 */
export function ensureProjectDirectories(assetsRootDir: string, projectSlug: string): string {
  const slug = sanitizeProjectSlug(projectSlug);
  const projectRoot = join(assetsRootDir, slug);
  mkdirSync(projectRoot, { recursive: true, mode: 0o755 });
  for (const sub of PROJECT_ISOLATED_SUBDIRS) {
    mkdirSync(join(projectRoot, sub), { recursive: true, mode: 0o755 });
  }
  return projectRoot;
}

export interface BlobWriteResult {
  fileName: string;
  relativePath: string;
  publicUrl: string;
  hash: string;
  created: boolean;
}

/**
 * Stores a static asset in `<projectRoot>/blobs/<stem>-<sha256_24>.<ext>`.
 * Immutable by design: if a blob with the same content hash already exists,
 * it is reused without overwriting, guaranteeing historical version isolation.
 */
export function writeContentAddressedBlob(
  projectRoot: string,
  projectSlug: string,
  originalFileName: string,
  content: Buffer | string
): BlobWriteResult {
  const slug = sanitizeProjectSlug(projectSlug);
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 24);
  const ext = extname(originalFileName).toLowerCase() || '.bin';
  const rawStem = basename(originalFileName, extname(originalFileName))
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const stem = rawStem || 'asset';
  const fileName = `${stem}-${hash}${ext}`;
  const blobsDir = join(projectRoot, 'blobs');
  mkdirSync(blobsDir, { recursive: true, mode: 0o755 });
  const targetPath = join(blobsDir, fileName);
  let created = false;
  if (!existsSync(targetPath)) {
    try {
      writeFileSync(targetPath, buf, { flag: 'wx', mode: 0o644 });
      created = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  return {
    fileName,
    relativePath: `blobs/${fileName}`,
    publicUrl: `/project-assets/${encodeURIComponent(slug)}/blobs/${fileName}`,
    hash,
    created
  };
}

export function isHoistableStaticAsset(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return HOISTABLE_EXTENSIONS.has(ext);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrites local relative references to hoisted files inside HTML/CSS content
 * into their immutable `/project-assets/<slug>/blobs/<file>` URLs.
 */
export function rewriteAssetReferencesToBlobs(
  content: string,
  replacements: Map<string, string>
): string {
  if (replacements.size === 0) return content;
  let result = content;
  for (const [localName, publicUrl] of replacements) {
    const clean = localName.replace(/^\.\//, '');
    const pattern = new RegExp(
      `((?:href|src)=["']|url\\(\\s*["']?|@import\\s+["'])(?:\\.\\/)?${escapeRegExp(clean)}(?:[?#][^"'\\)\\s]*)?(["'\\)])`,
      'gi'
    );
    result = result.replace(pattern, `$1${publicUrl}$2`);
  }
  return result;
}

/**
 * Hoists hoistable static assets from a page package file map into the project's
 * immutable `blobs/` pool and rewrites references in HTML/CSS files.
 * Returns the remaining page-local files (typically only HTML + manifests) and stats.
 */
export function hoistPackageStaticAssets(
  projectRoot: string,
  projectSlug: string,
  files: Map<string, Buffer | string>
): {
  pageLocalFiles: Map<string, Buffer | string>;
  hoisted: Array<{ originalPath: string; publicUrl: string; created: boolean }>;
} {
  const hoisted: Array<{ originalPath: string; publicUrl: string; created: boolean }> = [];
  const replacements = new Map<string, string>();
  const cssPending = new Map<string, string>();
  const pageLocalFiles = new Map<string, Buffer | string>();

  // First pass: hoist non-CSS binary/JS assets so CSS url() references can also be rewritten.
  for (const [filePath, data] of files) {
    const ext = extname(filePath).toLowerCase();
    if (!isHoistableStaticAsset(filePath)) {
      pageLocalFiles.set(filePath, data);
      continue;
    }
    if (ext === '.css') {
      cssPending.set(filePath, typeof data === 'string' ? data : data.toString('utf8'));
      continue;
    }
    const res = writeContentAddressedBlob(projectRoot, projectSlug, filePath, data);
    replacements.set(filePath.replace(/^\.\//, ''), res.publicUrl);
    hoisted.push({ originalPath: filePath, publicUrl: res.publicUrl, created: res.created });
  }

  // Second pass: rewrite CSS url()/@import and hoist CSS files themselves.
  for (const [cssPath, cssText] of cssPending) {
    const rewrittenCss = rewriteAssetReferencesToBlobs(cssText, replacements);
    const res = writeContentAddressedBlob(projectRoot, projectSlug, cssPath, rewrittenCss);
    replacements.set(cssPath.replace(/^\.\//, ''), res.publicUrl);
    hoisted.push({ originalPath: cssPath, publicUrl: res.publicUrl, created: res.created });
  }

  // Third pass: rewrite HTML files remaining in pageLocalFiles.
  for (const [filePath, data] of pageLocalFiles) {
    if (/\.html?$/i.test(filePath)) {
      const htmlText = typeof data === 'string' ? data : data.toString('utf8');
      pageLocalFiles.set(filePath, rewriteAssetReferencesToBlobs(htmlText, replacements));
    }
  }

  return { pageLocalFiles, hoisted };
}

function walkTextFiles(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTextFiles(full, out);
    } else if (entry.isFile() && /\.(?:html?|css|m?js|json)$/i.test(entry.name)) {
      out.push(full);
    }
  }
}

/**
 * Scans `pages/`, `shared/`, and `blobs/*.css` under a project root to find
 * unreferenced orphan blobs. When `dryRun` is false, deletes the orphan files.
 */
export function gcUnreferencedProjectBlobs(
  projectRoot: string,
  options: { dryRun?: boolean } = {}
): { totalBlobs: number; referencedCount: number; orphanFiles: string[]; reclaimedBytes: number } {
  const blobsDir = join(projectRoot, 'blobs');
  if (!existsSync(blobsDir)) {
    return { totalBlobs: 0, referencedCount: 0, orphanFiles: [], reclaimedBytes: 0 };
  }
  const blobNames = readdirSync(blobsDir).filter(name => !name.startsWith('.'));
  const textFiles: string[] = [];
  walkTextFiles(join(projectRoot, 'pages'), textFiles);
  walkTextFiles(join(projectRoot, 'shared'), textFiles);
  for (const name of blobNames) {
    if (/\.css$/i.test(name)) textFiles.push(join(blobsDir, name));
  }

  const referenced = new Set<string>();
  const blobRefRegex = /\/blobs\/([a-zA-Z0-9._-]+)/g;
  for (const file of textFiles) {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(blobRefRegex)) {
      if (match[1]) referenced.add(match[1]);
    }
  }

  const orphanFiles: string[] = [];
  let reclaimedBytes = 0;
  for (const name of blobNames) {
    if (referenced.has(name)) continue;
    const full = join(blobsDir, name);
    try {
      const st = statSync(full);
      if (!st.isFile()) continue;
      orphanFiles.push(name);
      reclaimedBytes += st.size;
      if (!options.dryRun) {
        rmSync(full, { force: true });
      }
    } catch {
      // ignore race
    }
  }

  return {
    totalBlobs: blobNames.length,
    referencedCount: blobNames.length - orphanFiles.length,
    orphanFiles,
    reclaimedBytes
  };
}
