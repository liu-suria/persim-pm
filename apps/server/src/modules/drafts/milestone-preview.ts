import type { DatabaseSync } from 'node:sqlite';
import type { DraftEntityType, AcceptanceDecision } from '@persim/shared';
import { sha256 } from '../../utils/ids.js';
import { readCurrentDraft } from './service.js';
import { readHead } from '../prototype-v2/heads.js';

export interface LatestMilestone {
  id: string;
  version: number;
  content_hash: string;
  package_id: string | null;
  confirmed_at: string | null;
}

/**
 * What finalizing would do. A page version is its sealed package: it is reused only when the latest
 * version froze this very head package. A PRD version is its text.
 */
export function inspectMilestone(
  db: DatabaseSync,
  type: DraftEntityType,
  id: string,
  currentVersion: number,
  draft: ReturnType<typeof readCurrentDraft>
) {
  const latest = db
    .prepare(
      `SELECT id, version, content_hash, package_id, confirmed_at
       FROM milestones WHERE entity_type=? AND entity_id=? ORDER BY version DESC LIMIT 1`
    )
    .get(type, id) as LatestMilestone | undefined;
  if (latest && !latest.content_hash) {
    latest.content_hash = sha256(String(db.prepare('SELECT content FROM milestones WHERE id=?').get(latest.id)!.content));
  }
  const head = type === 'page_html' ? readHead(db, id) : null;
  const packageId = head?.draft_package_id ?? null;
  let decision: AcceptanceDecision;
  if (!draft) {
    decision = currentVersion
      ? { action: 'keep', resultVersion: currentVersion, actionLabel: '保持版本' }
      : { action: 'no_draft', resultVersion: 0, actionLabel: '无草稿' };
  } else if (latest && (type === 'page_html' ? latest.package_id === packageId : latest.content_hash === draft.content_hash)) {
    decision = { action: 'reuse', resultVersion: latest.version, actionLabel: `复用 v${latest.version}` };
  } else {
    const version = (latest?.version ?? 0) + 1;
    decision = { action: 'new', resultVersion: version, actionLabel: `新建 v${version}` };
  }
  return { revision: draft?.revision ?? null, latest, decision, v2PackageId: packageId };
}

export function previewMilestone(db: DatabaseSync, type: DraftEntityType, id: string, currentVersion: number) {
  const draft = readCurrentDraft(db, type, id);
  const { revision, decision } = inspectMilestone(db, type, id, currentVersion, draft);
  return { ...decision, draftRevision: revision, draftHash: draft?.content_hash ?? null };
}
