import type { DatabaseSync } from 'node:sqlite';
import type { DraftEntityType, AcceptanceDecision } from '@persim/shared';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import { sha256 } from '../../utils/ids.js';
import { readCurrentDraft } from './service.js';
import { readHead } from '../prototype-v2/heads.js';
import { headMatchesFrozenVersion } from '../prototype-v2/frozen-identity.js';
import { pagePackageFingerprint, type SharedPackageFiles } from './package-fingerprint.js';

function finalizationBasis(
  db: DatabaseSync,
  type: DraftEntityType,
  id: string,
  draft: ReturnType<typeof readCurrentDraft>,
  assetsRoot?: string,
  sharedFiles?: SharedPackageFiles
) {
  const bundle =
    type === 'page_html'
      ? pagePackageFingerprint(db, assetsRoot ?? resolveAssetsRootDir(db.location()), id, draft?.content, sharedFiles)
      : null;
  const entryFile =
    type === 'page_html'
      ? String(db.prepare('SELECT entry_file FROM pages WHERE id=?').get(id)?.entry_file || 'index.html')
      : null;
  const packageHash = bundle?.hash ?? null;
  const revision =
    draft && entryFile
      ? 'pkg:' + sha256(JSON.stringify([draft.revision, draft.content_hash, packageHash, entryFile]))
      : (draft?.revision ?? null);
  return {
    revision,
    packageHash,
    entryFile,
    files: bundle?.files,
    warning: bundle?.dynamic ? '含动态加载的资源，无法自动核对' : undefined
  };
}

function milestoneDecision(
  draftHash: string | null,
  latest: { content_hash: string; version: number; package_hash: string | null; frozen_entry: string | null } | undefined,
  currentVersion: number,
  packageHash: string | null,
  entryFile: string | null,
  v2FrozenIsHead: boolean | null
): AcceptanceDecision {
  if (draftHash === null) {
    return currentVersion
      ? { action: 'keep', resultVersion: currentVersion, actionLabel: '保持版本' }
      : { action: 'no_draft', resultVersion: 0, actionLabel: '无草稿' };
  }
  const same =
    v2FrozenIsHead !== false &&
    latest?.content_hash === draftHash &&
    (latest.package_hash ?? null) === packageHash &&
    (!latest.frozen_entry || latest.frozen_entry === entryFile);
  if (latest && same) {
    return { action: 'reuse', resultVersion: latest.version, actionLabel: `复用 v${latest.version}` };
  }
  const version = (latest?.version ?? 0) + 1;
  return { action: 'new', resultVersion: version, actionLabel: `新建 v${version}` };
}

// Read the same head and page-package revision for previews and writes. Keep the
// large HTML/PRD content out of the head query; only reuse needs the full record.
export function inspectMilestone(
  db: DatabaseSync,
  type: DraftEntityType,
  id: string,
  currentVersion: number,
  draft: ReturnType<typeof readCurrentDraft>,
  assetsRoot?: string,
  sharedFiles?: SharedPackageFiles
) {
  const basis = finalizationBasis(db, type, id, draft, assetsRoot, sharedFiles);
  const latest = db
    .prepare(
      `SELECT id,version,content_hash,package_id,confirmed_at,
    CASE WHEN json_valid(summary_json) THEN json_extract(summary_json,'$.packageHash') END AS package_hash,
    CASE WHEN json_valid(summary_json) THEN json_extract(summary_json,'$.entryFile') END AS frozen_entry
    FROM milestones WHERE entity_type=? AND entity_id=? ORDER BY version DESC LIMIT 1`
    )
    .get(type, id) as
    | {
        id: string;
        version: number;
        content_hash: string;
        package_id: string | null;
        confirmed_at: string | null;
        package_hash: string | null;
        frozen_entry: string | null;
      }
    | undefined;
  if (latest && !latest.content_hash) {
    const frozen = db.prepare('SELECT content FROM milestones WHERE id=?').get(latest.id)!;
    latest.content_hash = sha256(String(frozen.content));
  }
  // A v2 page is frozen as a whole sealed package: the HTML hash and the disk fingerprint cannot see a change
  // to a package asset, so the version is reused only if it froze this very package (see
  // headMatchesFrozenVersion for versions finalized before packages were recorded), on top of the HTML and
  // page-folder checks.
  const head = type === 'page_html' ? readHead(db, id) : null;
  const decision = milestoneDecision(
    draft?.content_hash ?? null,
    latest,
    currentVersion,
    basis.packageHash,
    basis.entryFile,
    head && (latest ? headMatchesFrozenVersion(db, latest, head.draft_package_id) : false)
  );
  return { basis, latest, decision, v2PackageId: head?.draft_package_id ?? null };
}

export function previewMilestone(
  db: DatabaseSync,
  type: DraftEntityType,
  id: string,
  currentVersion: number,
  assetsRoot?: string,
  sharedFiles?: SharedPackageFiles
) {
  const draft = readCurrentDraft(db, type, id, assetsRoot);
  const { basis, decision } = inspectMilestone(db, type, id, currentVersion, draft, assetsRoot, sharedFiles);
  return {
    ...decision,
    ...(basis.warning ? { resourceWarning: basis.warning } : {}),
    draftRevision: basis.revision,
    draftHash: draft?.content_hash ?? null
  };
}
