import type { DatabaseSync } from 'node:sqlite';
import type { OutcomeMeasurement, OutcomeRollout, OutcomeSample } from '@persim/shared';

export function visibleRollout(rollout: OutcomeRollout | null, allowed: Set<string> | null) {
  return (
    !rollout || !allowed || (rollout.requirementIds.length > 0 && rollout.requirementIds.every((id) => allowed.has(id)))
  );
}

export function rolloutChoices(db: DatabaseSync, project: string, req: string, allowed: Set<string> | null) {
  const rows = db
    .prepare(
      `WITH results AS (
        SELECT revision,round FROM requirement_outcomes WHERE requirement_id=$req AND actual IS NOT NULL
        UNION ALL SELECT revision,round FROM outcome_result_history WHERE requirement_id=$req
      ), measured AS (
        SELECT json_extract(m.evidence_json,'$.rollout.id') AS rollout_id, MAX(results.round) AS round
        FROM outcome_measurements m JOIN results ON results.revision=m.revision
        WHERE m.requirement_id=$req AND ($scope IS NULL OR (
          json_array_length(m.evidence_json,'$.rollout.requirementIds')>0 AND NOT EXISTS (
            SELECT 1 FROM json_each(m.evidence_json,'$.rollout.requirementIds') target
            WHERE target.value NOT IN (SELECT value FROM json_each($scope))
          )
        )) GROUP BY rollout_id
      )
      SELECT v.id,v.released_at AS releasedAt,v.coverage,v.evidence,v.requirements_json AS targets,
        COALESCE(link.rollout_id,measured.rollout_id) AS linked,
        CASE WHEN measured.round IS NULL THEN link.round ELSE MAX(measured.round,COALESCE(link.round,0)) END AS round
      FROM version_rollouts v
      LEFT JOIN rollout_observation_links link ON link.rollout_id=v.id AND link.requirement_id=$req
      LEFT JOIN measured ON measured.rollout_id=v.id
      WHERE v.project_id=$project AND EXISTS (
        SELECT 1 FROM json_each(v.requirements_json) WHERE json_extract(value,'$.id')=$req
      ) ORDER BY v.released_at DESC,v.id`
    )
    .all({ $req: req, $project: project, $scope: allowed ? JSON.stringify([...allowed]) : null });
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
  if (!value.rollout && !value.before && !value.after) return;
  let rollout: OutcomeRollout | null = null;
  if (value.rollout) {
    const { id, releasedAt, coverage, evidence, requirementIds } = value.rollout;
    rollout = { id, releasedAt, coverage, evidence, requirementIds };
  }
  db.prepare('INSERT INTO outcome_measurements VALUES (?,?,?)').run(
    req,
    revision,
    JSON.stringify({ ...value, rollout })
  );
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
