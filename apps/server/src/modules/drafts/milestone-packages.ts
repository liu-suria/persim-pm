import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runTransaction } from '../../db/connection.js';
import { isReviewAssetPath, resolveAssetsRootDir } from '../../utils/assets-root.js';
import { sha256 } from '../../utils/ids.js';
import { readRootFile } from '../../utils/safe-file.js';
import { readProjectAsset } from '../../utils/project-assets.js';
import { CommandError } from '../../utils/command.js';

/** The file references share the milestone transaction and are collected on milestone deletion. */
function ensureMilestonePackageSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS milestone_page_packages (
      milestone_id TEXT PRIMARY KEY REFERENCES milestones(id) ON DELETE CASCADE, entry_file TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS milestone_asset_blobs (hash TEXT PRIMARY KEY, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS milestone_asset_files (
      milestone_id TEXT NOT NULL REFERENCES milestone_page_packages(milestone_id) ON DELETE CASCADE,
      path TEXT NOT NULL, hash TEXT NOT NULL REFERENCES milestone_asset_blobs(hash), PRIMARY KEY(milestone_id,path));
    CREATE INDEX IF NOT EXISTS idx_milestone_asset_hash ON milestone_asset_files(hash);
    CREATE TRIGGER IF NOT EXISTS cleanup_milestone_asset AFTER DELETE ON milestone_asset_files BEGIN
      DELETE FROM milestone_asset_blobs WHERE hash=OLD.hash AND NOT EXISTS
        (SELECT 1 FROM milestone_asset_files WHERE hash=OLD.hash);
    END`);
}

export function initializeMilestonePackages(db: DatabaseSync, assetsRoot: string) {
  ensureMilestonePackageSchema(db);
  // Capture recoverable packages before the first post-upgrade draft save. Older snapshots stay immutable.
  const legacy = db
    .prepare(
      `SELECT m.id,m.entity_id,m.project_id,m.summary_json,m.version,p.entry_file,j.slug FROM pages p
    JOIN projects j ON j.id=p.project_id JOIN milestones m ON m.entity_type='page_html'
    AND m.entity_id=p.id AND m.project_id=p.project_id WHERE m.version=(
      SELECT MAX(version) FROM milestones WHERE entity_type='page_html' AND entity_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM milestone_page_packages a WHERE a.milestone_id=m.id)`
    )
    .all();
  const releases = db.prepare(`SELECT s.id,json_extract(page.value,'$.entryFile') AS entry_file
    FROM review_snapshots s,json_each(CASE WHEN json_valid(s.manifest_json) THEN s.manifest_json END,'$.pages') page
    WHERE s.project_id=? AND json_valid(s.manifest_json) AND json_extract(page.value,'$.id')=?
      AND json_extract(page.value,'$.confirmedVersion')=? ORDER BY s.created_at DESC`);
  const file = db.prepare(`SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash
    WHERE f.snapshot_id=? AND f.path=?`);
  // Unrecorded milestones: what customers actually saw — the active release first, then the most recently
  // activated one, whatever version number it used. Candidates were never shown and are skipped.
  const anyRelease = db.prepare(`SELECT s.id,json_extract(page.value,'$.entryFile') AS entry_file
    FROM review_snapshots s,json_each(CASE WHEN json_valid(s.manifest_json) THEN s.manifest_json END,'$.pages') page
    WHERE s.project_id=? AND json_valid(s.manifest_json) AND json_extract(page.value,'$.id')=?
      AND s.status IN ('active','archived') AND s.activated_at IS NOT NULL
    ORDER BY (s.status='active') DESC, s.activated_at DESC, s.created_at DESC LIMIT 1`);
  const releaseFiles = db.prepare(
    `SELECT path FROM review_snapshot_files WHERE snapshot_id=? AND substr(path,1,?)=? ORDER BY path`
  );
  const tryRestore = (
    id: string,
    entry: string,
    paths: string[],
    expectedHash: string | null,
    read: (path: string) => Buffer | undefined
  ) => {
    try {
      runTransaction(db, () => storePagePackage(db, id, entry, paths, expectedHash, read));
      return true;
    } catch (error) {
      if (error instanceof CommandError) return false;
      throw error;
    }
  };
  /**
   * Milestones confirmed before packages were recorded carry no file list. Releases then published the
   * page folder as it was on disk, so recover the folder from the newest release of this confirmed
   * version, or else from disk — exactly what the release before this upgrade would have published.
   */
  const restoreUnrecordedPackage = (row: Record<string, SQLOutputValue>) => {
    const pageId = String(row.entity_id),
      prefix = 'pages/' + pageId + '/';
    // Only the release customers saw last counts; an older one may hold screens that were retired since.
    const release = anyRelease.get(String(row.project_id), pageId);
    if (release) {
      const assetPrefix = 'assets/' + prefix;
      const paths = (releaseFiles.all(String(release.id), assetPrefix.length, assetPrefix) as Array<{ path: string }>)
        .map((f) => String(f.path).slice('assets/'.length))
        .filter(
          (path) => isReviewAssetPath(path) && path.split('/').every((part) => part && part !== '.' && part !== '..')
        );
      // A manifest-only release (no files kept) is no evidence of the folder; fall through to disk.
      if (
        paths.length &&
        tryRestore(
          String(row.id),
          String(release.entry_file || row.entry_file || 'index.html'),
          paths,
          null,
          (path) => {
            const found = file.get(String(release.id), 'assets/' + path);
            return found && Buffer.from(found.bytes as Uint8Array);
          }
        )
      )
        return;
    }
    const slug = String(row.slug);
    if (!/^[\w-]+$/.test(slug) || !/^[\w-]+$/.test(pageId)) return;
    // Without the asset root itself (an unmounted volume, say) record nothing: the next start retries.
    // A project without its own folder holds database-only pages, recorded as packages with no files.
    try {
      if (!lstatSync(assetsRoot, { throwIfNoEntry: false })?.isDirectory()) return;
      lstatSync(join(assetsRoot, slug), { throwIfNoEntry: false });
    } catch {
      return;
    }
    const paths: string[] = [];
    const walk = (dir: string) => {
      const entries = (() => {
        try {
          return readdirSync(join(assetsRoot, slug, dir), { withFileTypes: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
          throw error;
        }
      })();
      for (const entry of entries) {
        const path = dir + entry.name;
        if (!isReviewAssetPath(path)) continue;
        if (entry.isDirectory()) walk(path + '/');
        else if (entry.isFile()) paths.push(path);
      }
    };
    try {
      walk(prefix);
    } catch {
      // An unreadable folder leaves this one page unrecovered ("需重新定稿"); it never stops startup.
      return;
    }
    tryRestore(String(row.id), String(row.entry_file || 'index.html'), paths.sort(), null, (path) => {
      try {
        return readRootFile(assetsRoot, slug + '/' + path);
      } catch {
        throw new CommandError('当前磁盘资源不可验证', 409);
      }
    });
  };
  for (const row of legacy) {
    let summary;
    try {
      summary = JSON.parse(String(row.summary_json));
    } catch {
      continue;
    }
    if (summary && !Object.hasOwn(summary, 'packageHash') && !Object.hasOwn(summary, 'packageFiles')) {
      restoreUnrecordedPackage(row);
      continue;
    }
    if (!summary || !Object.hasOwn(summary, 'packageHash') || !Array.isArray(summary.packageFiles)) continue;
    if (summary.packageHash === null ? summary.packageFiles.length !== 0 : !/^[a-f0-9]{64}$/.test(summary.packageHash))
      continue;
    const paths = summary.packageFiles as string[];
    if (
      !paths.every(
        (path) =>
          typeof path === 'string' &&
          isReviewAssetPath(path) &&
          path.split('/').every((part) => part && part !== '.' && part !== '..')
      )
    )
      continue;
    const entry = String(row.entry_file || 'index.html');
    // Read only the original paths. Added files and later draft references cannot enter this package.
    if (
      /^[\w-]+$/.test(String(row.slug)) &&
      tryRestore(String(row.id), entry, paths, summary.packageHash, (path) => {
        try {
          return readRootFile(assetsRoot, row.slug + '/' + path);
        } catch {
          throw new CommandError('当前磁盘资源不可验证', 409);
        }
      })
    )
      continue;
    for (const release of releases.all(row.project_id, row.entity_id, row.version)) {
      if (
        tryRestore(String(row.id), String(release.entry_file || 'index.html'), paths, summary.packageHash, (path) => {
          const found = file.get(release.id, 'assets/' + path);
          return found && Buffer.from(found.bytes as Uint8Array);
        })
      )
        break;
    }
  }
}

function storePagePackage(
  db: DatabaseSync,
  milestoneId: string,
  entry: string,
  paths: string[],
  expectedHash: string | null,
  read: (path: string) => Buffer | undefined
) {
  db.prepare('INSERT INTO milestone_page_packages(milestone_id,entry_file) VALUES(?,?)').run(milestoneId, entry);
  const blob = db.prepare('INSERT OR IGNORE INTO milestone_asset_blobs(hash,bytes) VALUES(?,?)');
  const link = db.prepare('INSERT INTO milestone_asset_files(milestone_id,path,hash) VALUES(?,?,?)');
  const hashes = paths.map((path) => {
    const bytes = read(path);
    const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : 'missing';
    if (bytes) {
      blob.run(hash, bytes);
      link.run(milestoneId, path, hash);
    }
    return [path, hash];
  });
  if (expectedHash !== null && sha256(JSON.stringify([entry, hashes])) !== expectedHash) {
    throw new CommandError('页面包在定稿期间发生变化，请重新核对', 409);
  }
}

export function freezeMilestonePackage(
  db: DatabaseSync,
  projectId: string,
  milestoneId: string,
  assetsRoot: string | undefined,
  basis: { entryFile: string | null; files?: string[]; packageHash: string | null }
) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='milestone_page_packages'").get())
    ensureMilestonePackageSchema(db);
  if (db.prepare('SELECT 1 FROM milestone_page_packages WHERE milestone_id=?').get(milestoneId)) return;
  const project = db.prepare('SELECT slug FROM projects WHERE id=?').get(projectId)!;
  const root = join(assetsRoot ?? resolveAssetsRootDir(db.location()), String(project.slug));
  storePagePackage(db, milestoneId, basis.entryFile!, basis.files ?? [], basis.packageHash, (path) =>
    readProjectAsset(root, path)
  );
}
