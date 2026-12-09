import { sha256 } from '../../utils/ids.js';
import type { DatabaseSync } from 'node:sqlite';
import type { UnconfirmedReleaseItem } from '@persim/shared';
import { readHead } from '../prototype-v2/heads.js';
import { isPagePackage, missingLocalReferences } from '../prototype-v2/page-source.js';
import { buildCurrentManifest, type SnapshotPageItem } from './snapshot-manifest.js';

export interface ReleaseMilestone {
  id: string;
  version: number;
  label: string;
  note: string;
  content_hash: string;
  confirmed_by: string;
  confirmed_at: string;
  package_id: string | null;
}

/**
 * Resolve exactly one immutable source per item: a PRD's confirmed version, a page's latest finalized
 * package. The draft (a PRD's working draft, a page's head) only takes part in the preflight.
 */
export function selectConfirmedRelease(db: DatabaseSync, projectId: string) {
  const manifest = buildCurrentManifest(db, projectId);
  const unconfirmed: UnconfirmedReleaseItem[] = [];
  const milestones = new Map<string, ReleaseMilestone>();
  const lookup = db.prepare(`SELECT id,label,note,version,confirmed_at,confirmed_by,content_hash,package_id
    FROM milestones WHERE project_id=? AND entity_type=? AND entity_id=? AND (? IS NULL OR version=?)
    ORDER BY version DESC LIMIT 1`);
  const prdDraft = db.prepare("SELECT content_hash,content FROM working_drafts WHERE entity_type='requirement_prd' AND entity_id=? AND slot='current'");
  const readMilestone = db.prepare('SELECT content FROM milestones WHERE id=?');
  const reqMap = new Map(manifest.requirements.map(r => [r.id, { code: r.code, title: r.title }]));
  for (const kind of ['requirements', 'pages'] as const) {
    const page = kind === 'pages';
    const type = page ? 'page_html' : 'requirement_prd';
    for (const item of manifest[kind]) {
      const version = page ? null : item.confirmedVersion;
      const ms = lookup.get(projectId, type, item.id, version, version) as unknown as ReleaseMilestone | undefined;
      let reason: UnconfirmedReleaseItem['reason'] | undefined;
      let detail: string | undefined;
      if (!ms) {
        reason = item.confirmedVersion ? 'milestone_missing' : 'never_confirmed';
      } else {
        ms.content_hash ||= sha256(String(readMilestone.get(ms.id)!.content));
        milestones.set(item.id, ms);
        if (page) {
          // A page publishes the package its latest version froze; one finalized before pages were packaged
          // has none and must be finalized again.
          if (!ms.package_id || !isPagePackage(db, ms.package_id, projectId, item.id)) {
            reason = 'package_unavailable';
            detail = '已定稿版本是旧格式，请重新定稿';
          } else {
            const missing = missingLocalReferences(db, ms.package_id);
            if (missing.length) {
              reason = 'package_unavailable';
              detail = '已定稿页面包引用的本地文件不在包中：' + missing.slice(0, 5).join('、');
            } else if (readHead(db, item.id)?.draft_package_id !== ms.package_id) {
              reason = 'draft_changed';
            }
          }
          (item as SnapshotPageItem).packageId = ms.package_id;
        } else {
          const current = prdDraft.get(item.id) as { content_hash: string; content: string } | undefined;
          if (current && (current.content_hash || sha256(String(current.content))) !== ms.content_hash) reason = 'draft_changed';
        }
        item.contentHash = ms.content_hash;
        item.confirmedVersion = ms.version;
        item.confirmedAt = ms.confirmed_at;
      }
      if (reason) {
        const reqId = page ? ('requirementId' in item && item.requirementId ? String(item.requirementId) : undefined) : item.id;
        const reqMeta = reqId ? reqMap.get(reqId) : undefined;
        unconfirmed.push({
          id: item.id,
          code: item.code,
          title: item.title,
          type: page ? 'page' : 'requirement',
          reason,
          ...(detail ? { detail } : {}),
          ...(reqId ? { requirementId: reqId } : {}),
          ...(reqMeta ? { requirementCode: reqMeta.code, requirementTitle: reqMeta.title } : {}),
        });
      }
    }
  }
  manifest.sharedAssetPins = publishedSharedAssetPins(db, projectId);
  manifest.sharedAssetHash = sha256(JSON.stringify(Object.entries(manifest.sharedAssetPins).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
  manifest.requirements = manifest.requirements.filter(item => milestones.has(item.id));
  manifest.pages = manifest.pages.filter(item => milestones.has(item.id));
  return { manifest, milestones, unconfirmed };
}

/** Every active shared asset's latest published version: what a release renders with, frozen. */
export function publishedSharedAssetPins(db: DatabaseSync, projectId: string) {
  const rows = db
    .prepare(
      `SELECT sa.logical_path, sa.latest_version, sav.blob_hash
       FROM shared_assets sa
       LEFT JOIN shared_asset_versions sav ON sav.asset_id = sa.id AND sav.version = sa.latest_version
       WHERE sa.project_id = ? AND sa.status = 'active' AND sa.latest_version >= 1`
    )
    .all(projectId) as Array<{ logical_path: string; latest_version: number; blob_hash: string | null }>;
  const pins: Record<string, { version: number; hash?: string }> = {};
  for (const r of rows) {
    pins[r.logical_path.toLowerCase()] = { version: Number(r.latest_version), ...(r.blob_hash ? { hash: r.blob_hash } : {}) };
  }
  return pins;
}
