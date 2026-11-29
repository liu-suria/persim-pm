import type { DatabaseSync } from 'node:sqlite';
import type { OutcomeMeasurement, OutcomeRollout, OutcomeSample } from '@persim/shared';

export function visibleRollout(rollout: OutcomeRollout | null, allowed: Set<string> | null) {
  return (
    !rollout || !allowed || (rollout.requirementIds.length > 0 && rollout.requirementIds.every((id) => allowed.has(id)))
  );
}

export function rolloutChoices(
  db: DatabaseSync,
  project: string,
  req: string,
  allowed: Set<string> | null
) {
  const rows = db
    .prepare(
      `SELECT id,released_at AS releasedAt,coverage,evidence,requirements_json AS targets,link.rollout_id AS linked,link.round
    FROM version_rollouts LEFT JOIN rollout_observation_links link ON link.rollout_id=id AND link.requirement_id=? WHERE project_id=? AND EXISTS (
      SELECT 1 FROM json_each(requirements_json) WHERE json_extract(value,'$.id')=?
    ) ORDER BY released_at DESC,id`
    )
    .all(req, project, req);
  return rows
    .map((r) => ({
      ...(r.linked ? { observationRound: r.round === null ? null : Number(r.round) } : {}),
      id: String(r.id),
      releasedAt: String(r.releasedAt),
      coverage: String(r.coverage),
      evidence: String(r.evidence),
      requirementIds: (JSON.parse(String(r.targets)) as { id: string }[]).map((v) => v.id)
    }))
    .filter((r) => visibleRollout(r, allowed));
}

export function validSample(v: unknown): v is OutcomeSample | null {
  if (v === null) return true;
  if (!v || typeof v !== 'object' || !('total' in v) || !('events' in v)) return false;
  return (
    typeof v.total === 'number' &&
    Number.isSafeInteger(v.total) &&
    v.total > 0 &&
    typeof v.events === 'number' &&
    Number.isSafeInteger(v.events) &&
    v.events >= 0 &&
    v.events <= v.total
  );
}

export function readMeasurements(db: DatabaseSync, req: string) {
  const rows = db.prepare('SELECT revision,evidence_json FROM outcome_measurements WHERE requirement_id=?').all(req);
  return new Map(
    rows.map((row) => [Number(row.revision), JSON.parse(String(row.evidence_json)) as OutcomeMeasurement])
  );
}

export function writeMeasurement(db: DatabaseSync, req: string, revision: number, value: OutcomeMeasurement) {
  if (value.rollout || value.before || value.after)
    db.prepare('INSERT INTO outcome_measurements VALUES (?,?,?)').run(req, revision, JSON.stringify(value));
}

export function validSavedMeasurement(value: OutcomeMeasurement, req: string, now: string) {
  if (!value || !validSample(value.before) || !validSample(value.after)) return false;
  const r = value.rollout;
  if (r === null) return Boolean(value.before || value.after);
  return (
    r &&
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    r.id.length <= 150 &&
    typeof r.releasedAt === 'string' &&
    Number.isFinite(Date.parse(r.releasedAt)) &&
    new Date(r.releasedAt).toISOString() === r.releasedAt &&
    r.releasedAt <= now &&
    typeof r.coverage === 'string' &&
    r.coverage.trim().length > 0 &&
    r.coverage.length <= 500 &&
    typeof r.evidence === 'string' &&
    r.evidence.trim().length > 0 &&
    r.evidence.length <= 2000 &&
    Array.isArray(r.requirementIds) &&
    r.requirementIds.includes(req) &&
    r.requirementIds.every((id) => typeof id === 'string' && id.length > 0)
  );
}
