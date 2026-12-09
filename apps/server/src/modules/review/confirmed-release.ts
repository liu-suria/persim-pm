import { sha256 } from '../../utils/ids.js';
import type { DatabaseSync } from 'node:sqlite';
import type { UnconfirmedReleaseItem } from '@persim/shared';
import { pagePackageFingerprint, type SharedPackageFiles } from '../drafts/package-fingerprint.js';
import { readHead } from '../prototype-v2/heads.js';
import { headMatchesFrozenVersion, missingLocalReferences, recordedFrozenPackage } from '../prototype-v2/frozen-identity.js';
import { buildCurrentManifest } from './snapshot-manifest.js';

export interface ReleaseMilestone {
  id: string;
  version: number;
  label: string;
  note: string;
  content_hash: string;
  confirmed_by: string;
  confirmed_at: string;
  entry_file: string | null;
  package_hash: string | null;
  package_id: string | null;
}

/** Resolve exactly one immutable source per item. The draft participates only in the preflight. */
export function selectConfirmedRelease(db: DatabaseSync, projectId: string, assetsRoot: string) {
  const manifest = buildCurrentManifest(db, projectId);
  const unconfirmed: UnconfirmedReleaseItem[] = [];
  const milestones = new Map<string, ReleaseMilestone>();
  const lookup = db.prepare(`SELECT m.id,m.label,m.note,m.version,m.confirmed_at,m.confirmed_by,m.content_hash,m.package_id,
    a.entry_file, CASE WHEN json_valid(m.summary_json) THEN json_extract(m.summary_json,'$.packageHash') END AS package_hash
    FROM milestones m LEFT JOIN milestone_page_packages a ON a.milestone_id=m.id
    WHERE m.project_id=? AND m.entity_type=? AND m.entity_id=? AND (? IS NULL OR m.version=?)
    ORDER BY m.version DESC LIMIT 1`);
  const draft = db.prepare("SELECT content_hash,content FROM working_drafts WHERE entity_type=? AND entity_id=? AND slot='current'");
  const readMilestone = db.prepare('SELECT content FROM milestones WHERE id=?');
  const ownFiles = db.prepare('SELECT path,hash FROM milestone_asset_files WHERE milestone_id=? AND path LIKE ? ORDER BY path');
  const sharedFiles: SharedPackageFiles = new Map();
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
        const current = draft.get(type, item.id) as { content_hash: string; content: string } | undefined;
        const v2Head = page ? readHead(db, item.id) : null;
        if (v2Head) {
          // Same rule as finalizing: the version froze this very package (headMatchesFrozenVersion).
          if (!headMatchesFrozenVersion(db, ms, v2Head.draft_package_id)) reason = 'draft_changed';
        } else if (current && (current.content_hash || sha256(String(current.content))) !== ms.content_hash) {
          reason = 'draft_changed';
        }
        if (page && !v2Head) {
          if (!ms.entry_file) reason = 'package_unavailable';
          else if (!reason) {
            const html = current?.content ?? readMilestone.get(ms.id)!.content;
            try {
              const fingerprint = pagePackageFingerprint(db, assetsRoot, item.id, String(html), sharedFiles);
              // Project-level files are published from disk, so only the page's own folder counts here.
              const prefix = 'pages/' + item.id + '/';
              const confirmedOwn = (ownFiles.all(ms.id, prefix + '%') as Array<{ path: string; hash: string }>)
                .map(f => [String(f.path), String(f.hash)]);
              if (JSON.stringify(fingerprint?.own ?? []) !== JSON.stringify(confirmedOwn) || ('entryFile' in item && item.entryFile !== ms.entry_file)) {
                reason = 'draft_changed';
                if (!current) detail = '磁盘页面资源与已定稿快照不一致';
              }
            } catch (error) {
              if (!(error instanceof Error) || 'errcode' in error) throw error;
              // The working tree can be incomplete during an edit. Its archived package is independent.
              reason = 'draft_unverifiable';
              const msg = error.message.trim();
              if (msg) detail = msg.length > 160 ? `${msg.slice(0, 157)}...` : msg;
            }
          }
        }
        item.contentHash = ms.content_hash;
        item.confirmedVersion = ms.version;
        item.confirmedAt = ms.confirmed_at;
        if (page) {
          // Only the frozen package. Without one the release carries the milestone's frozen legacy files;
          // the current head is a draft and must never stand in for it.
          // A package written onto the version after it was finalized is not what it froze (recordedFrozenPackage).
          const published = recordedFrozenPackage(db, ms);
          (item as { packageId?: string | null }).packageId = published;
          // The package this release publishes links a local file it lacks (frozen before finalizing checked
          // it): it can never be published, whatever the head is now, so this outranks a changed draft. A
          // stand-in references no local file (standsInForUnrecorded), so only a recorded package can.
          const missing = published ? missingLocalReferences(db, published) : [];
          if (missing.length) {
            reason = 'package_unavailable';
            detail = '已定稿页面包引用的本地文件不在包中：' + missing.slice(0, 5).join('、');
          }
        }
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
  const sharedPinRows = db
    .prepare(
      `SELECT sa.logical_path, sa.latest_version, sav.blob_hash
       FROM shared_assets sa
       LEFT JOIN shared_asset_versions sav
         ON sav.asset_id = sa.id AND sav.version = sa.latest_version
       WHERE sa.project_id = ? AND sa.status = 'active' AND sa.latest_version >= 1`
    )
    .all(projectId) as Array<{ logical_path: string; latest_version: number; blob_hash: string | null }>;
  if (sharedPinRows.length > 0) {
    const pins: Record<string, { version: number; hash?: string }> = {};
    for (const r of sharedPinRows) {
      pins[r.logical_path.toLowerCase()] = {
        version: Number(r.latest_version),
        ...(r.blob_hash ? { hash: r.blob_hash } : {}),
      };
    }
    manifest.sharedAssetPins = pins;
  }
  manifest.requirements = manifest.requirements.filter(item => milestones.has(item.id));
  manifest.pages = manifest.pages.filter(item => milestones.has(item.id));
  return {manifest, milestones, unconfirmed};
}
