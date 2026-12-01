import { readMeasurements, validSavedMeasurement, writeMeasurement } from './outcome-measurements.js';
import type { DatabaseSync } from 'node:sqlite';
import type { PastOutcomeResult, OutcomeOrderSource, OutcomeMeasurement } from '@persim/shared';
import { canonicalTimeZone, localDate } from '../../utils/time-zone.js';
import { validImportedOutcome } from './outcome-validation.js';
import { visibleOutcomeFollowUps } from './outcome-follow-ups.js';

export type RoundMetadata = { measurements?: Array<{ revision:number; value:OutcomeMeasurement }>; revision?: number; round?: number; recordedAt?: string; recordedBy?: string; history?: PastOutcomeResult[]; sources?: OutcomeOrderSource[] };

export function exportRounds(db: DatabaseSync, project: string, req: string): RoundMetadata {
  const current = db.prepare('SELECT revision,round,updated_at,updated_by FROM requirement_outcomes WHERE requirement_id=?').get(req)!;
  const history = db.prepare(`SELECT revision,round,expectation,observe_on AS observeOn,time_zone AS timeZone,actual,
    evidence_url AS evidenceUrl,decision,recorded_at AS recordedAt,recorded_by AS recordedBy FROM outcome_result_history
    WHERE requirement_id=? ORDER BY revision`).all(req) as unknown as PastOutcomeResult[];
  const sources = db.prepare(`SELECT revision,source_id AS sourceId,title,status FROM imported_outcome_sources
    WHERE requirement_id=?`).all(req) as unknown as OutcomeOrderSource[];
  for (const order of visibleOutcomeFollowUps(db, project, req, null)) {
    if (sources.some(s => s.sourceId === order.workOrderId && s.revision === order.revision)) continue;
    const row = db.prepare('SELECT status FROM work_orders WHERE id=? AND requirement_id=?').get(order.workOrderId, req);
    sources.push({ revision: order.revision, sourceId: order.workOrderId, title: order.title, status: row ? String(row.status) : 'rebound' });
  }
  const provenance = { recordedAt: String(current.updated_at), recordedBy: String(current.updated_by) };
  const included = new Set([Number(current.revision), ...history.map(item => item.revision)]);
  const measurements = [...readMeasurements(db,req)].filter(([revision]) => included.has(revision)).map(([revision,value])=>({revision,value}));
  return history.length || sources.length || measurements.length ? { ...provenance, ...(measurements.length ? {measurements} : {}), revision: Number(current.revision), round: Number(current.round), history, sources } : provenance;
}

export function validRoundMetadata(row: RoundMetadata, now: string, req:string, hasResult:boolean) {
  const { revision = 1, round = 1, history = [], sources = [] } = row;
  if ((row.recordedAt !== undefined || row.recordedBy !== undefined) &&
      (typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt)) || typeof row.recordedBy !== 'string' || !row.recordedBy)) return false;
  if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(round) || round < 1 || round > revision ||
      !Array.isArray(history) || !Array.isArray(sources)) return false;
  const versions = new Set<number>();
  const rounds = new Set<number>();
  for (const h of history) {
    if (!h || !Number.isSafeInteger(h.revision) || h.revision < 1 || h.revision >= revision || versions.has(h.revision) ||
        !Number.isSafeInteger(h.round) || h.round < 1 || h.round > round || !canonicalTimeZone(h.timeZone) ||
        !h.decision || !validImportedOutcome(h, localDate(h.timeZone, now)) || typeof h.recordedBy !== 'string' ||
        !h.recordedBy || typeof h.recordedAt !== 'string' || !Number.isFinite(Date.parse(h.recordedAt))) return false;
    versions.add(h.revision);
    rounds.add(h.round);
  }
  const measures=row.measurements ?? [];
  if (!Array.isArray(measures) || !measures.every(m=>m && (versions.has(m.revision) || (m.revision===revision && (hasResult || (m.value?.rollout && m.value.before === null && m.value.after === null)))) &&
    validSavedMeasurement(m.value,req,now)) || new Set(measures.map(m=>m.revision)).size!==measures.length) return false;
  rounds.add(round);
  if (rounds.size !== round) return false;
  return new Set(sources.map(s => JSON.stringify([s?.revision,s?.sourceId]))).size === sources.length && sources.every(s => s &&
    Number.isSafeInteger(s.revision) && s.revision >= 1 && s.revision <= revision &&
    [s.sourceId, s.title, s.status].every(v => typeof v === 'string' && v.trim()));
}

export function importRounds(db: DatabaseSync, req: string, row: RoundMetadata, reqMap:Map<string,string>) {
  for (const m of row.measurements ?? []) {
    const r=m.value.rollout;
    writeMeasurement(db,req,m.revision,{...m.value,rollout:r && {...r,requirementIds:r.requirementIds.map(id=>reqMap.get(id) ?? (id.startsWith('unavailable:') ? id : 'unavailable:'+id))}});
  }
  for (const h of row.history ?? []) db.prepare(`INSERT INTO outcome_result_history(requirement_id,revision,round,
    expectation,observe_on,time_zone,actual,evidence_url,decision,recorded_at,recorded_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req,h.revision,h.round,h.expectation,h.observeOn,h.timeZone,h.actual,h.evidenceUrl,h.decision,h.recordedAt,h.recordedBy);
  for (const s of row.sources ?? []) db.prepare(`INSERT INTO imported_outcome_sources(requirement_id,revision,source_id,
    title,status) VALUES (?,?,?,?,?)`).run(req,s.revision,s.sourceId,s.title,s.status);
}
