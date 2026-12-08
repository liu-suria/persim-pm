import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { DESKTOP_ADMIN_SHARED_ASSETS, endpointFormFactor } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { sha256 } from '../../utils/ids.js';
import { createSharedAsset, publishSharedAsset, saveSharedDraft } from './shared-assets.js';

// The canonical kit files live in apps/server/assets/desktop-admin (same depth from src and dist).
const KIT_DIR = new URL('../../../assets/desktop-admin/', import.meta.url);

/** Reads one kit file by logical path, e.g. `desktop/admin-core.js`. */
export function readDesktopAdminAsset(logicalPath: string): string {
  return readFileSync(new URL(logicalPath.slice('desktop/'.length), KIT_DIR), 'utf8');
}

function isCanonicalKitNote(note: string | null | undefined): boolean {
  if (!note) return false;
  return note.startsWith('ProTable ') || note.startsWith('Canonical ');
}

/**
 * Gives a project the published ProTable v3.1 kit so a PC admin page built from the starter template
 * passes the shared-reference gate. If an asset already exists and its latest published version was
 * created by the canonical kit (unmodified by the user) with a different SHA-256 than the current
 * on-disk kit file, a new version is automatically published (historical snapshot pins stay intact).
 */
export function ensureDesktopAdminKit(db: DatabaseSync, projectId: string, actor: string): string[] {
  if (!db.isTransaction) return runTransaction(db, () => ensureDesktopAdminKit(db, projectId, actor));
  {
    const synced: string[] = [];
    for (const asset of DESKTOP_ADMIN_SHARED_ASSETS) {
      const existing = db
        .prepare('SELECT id, latest_version, status FROM shared_assets WHERE project_id = ? AND logical_path = ?')
        .get(projectId, asset.logicalPath) as
        | { id: string; latest_version: number; status: string }
        | undefined;
      if (existing) {
        if (existing.status !== 'active' || existing.latest_version < 1) continue;
        const latestVer = db
          .prepare('SELECT blob_hash, note FROM shared_asset_versions WHERE asset_id = ? AND version = ?')
          .get(existing.id, existing.latest_version) as { blob_hash: string; note: string } | undefined;
        if (!latestVer || !isCanonicalKitNote(latestVer.note)) continue;
        const content = readDesktopAdminAsset(asset.logicalPath);
        const contentHash = sha256(new TextEncoder().encode(content));
        if (latestVer.blob_hash === contentHash) continue;
        saveSharedDraft(db, existing.id, content);
        publishSharedAsset(db, existing.id, actor, { note: 'ProTable v3.1 标准资产（自动同步）' });
        synced.push(asset.logicalPath);
        continue;
      }
      const row = createSharedAsset(db, {
        projectId,
        logicalPath: asset.logicalPath,
        endpointKind: 'desktop',
        kind: asset.kind,
        title: asset.title,
        content: readDesktopAdminAsset(asset.logicalPath),
      });
      publishSharedAsset(db, row.id, actor, { note: 'ProTable v3.1 标准资产' });
      synced.push(asset.logicalPath);
    }
    return synced;
  }
}

/** Seeds the kit when an atomic project gains a desktop-form (PC admin) endpoint. */
export function ensureDesktopAdminKitForEndpoint(db: DatabaseSync, projectId: string, kind: string, actor: string): void {
  if (endpointFormFactor(kind) !== 'desktop') return;
  const mode = db.prepare('SELECT prototype_mode FROM projects WHERE id = ?').get(projectId)?.prototype_mode;
  if (mode === 'atomic') ensureDesktopAdminKit(db, projectId, actor);
}

/**
 * Seeds the kit before a PC admin page is saved as v2. The page being v2 is what counts, not the
 * project's mode: a project migrated page by page can hold v2 heads while still marked legacy.
 */
export function ensureDesktopAdminKitForPage(db: DatabaseSync, projectId: string, kind: string, actor: string): void {
  if (endpointFormFactor(kind) === 'desktop') ensureDesktopAdminKit(db, projectId, actor);
}
