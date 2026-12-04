import { nowIso } from '../../utils/ids.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { compareAndSetSystemSetting, getRawSystemSetting } from '../../utils/system-settings.js';

export type StoredPushReceipt = {
  attemptId: string;
  attemptedAt: string;
  status: 'pending' | 'accepted' | 'failed';
};

export function readPushReceipt(value: unknown): StoredPushReceipt | undefined {
  if (!value || typeof value !== 'object') return;
  const { attemptId, attemptedAt, status } = value as Partial<StoredPushReceipt>;
  if (typeof attemptId !== 'string' || !attemptId || typeof attemptedAt !== 'string' ||
      !Number.isFinite(Date.parse(attemptedAt))) return;
  if (status !== 'pending' && status !== 'accepted' && status !== 'failed') return;
  return { attemptId, attemptedAt, status };
}

// Keep the receipt inside its existing owner-scoped configuration. Replacements, disablement,
// and deletion invalidate pending callbacks without keeping a second copy of any credentials.
export function startPushAttempt(db: DatabaseSync, project: string | null, owner: string, raw: string) {
  const receipt: StoredPushReceipt = { attemptId: randomUUID(), attemptedAt: nowIso(), status: 'pending' };
  const pending = JSON.stringify({ ...JSON.parse(raw), businessReceipt: receipt });
  const systemKey = 'push_channel:' + owner;
  const reserved = project
    ? db.prepare(`UPDATE project_standard_overrides SET value_json=?
        WHERE project_id=? AND kind='member_push_channel' AND key=? AND value_json=?`).run(pending, project, owner, raw).changes
    : compareAndSetSystemSetting(db, systemKey, raw, pending);
  if (!reserved) return;

  return (accepted: boolean) => {
    const status = accepted ? 'accepted' : 'failed';
    if (project) {
      db.prepare(`UPDATE project_standard_overrides SET value_json=json_set(value_json,'$.businessReceipt.status',?)
        WHERE project_id=? AND kind='member_push_channel' AND key=? AND json_extract(value_json,'$.businessReceipt.attemptId')=?`)
        .run(status, project, owner, receipt.attemptId);
      return;
    }

    // An equivalent save can update unrelated metadata and keep this attempt.
    const current = getRawSystemSetting(db, systemKey);
    if (!current) return;
    const config = JSON.parse(current);
    if (config.businessReceipt?.attemptId !== receipt.attemptId) return;
    const updated = JSON.stringify({ ...config, businessReceipt: { ...receipt, status } });
    compareAndSetSystemSetting(db, systemKey, current, updated);
  };
}
