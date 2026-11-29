import type { OutcomeDecision, RequirementOutcome } from '@persim/shared';

export function validDate(date: unknown): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function validExpectation(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.trim().length <= 500;
}

export function validResult(actual: unknown, evidence: unknown, decision: unknown) {
  if (typeof actual !== 'string' || !actual.trim() || actual.trim().length > 3000 ||
    typeof evidence !== 'string' || evidence.length > 2048 || !['continue','adjust','stop'].includes(decision as OutcomeDecision)) return false;
  try {
    const url = new URL(evidence);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validImportedOutcome(raw: unknown, today: string): raw is Omit<RequirementOutcome, 'revision'> {
  if (!raw || typeof raw !== 'object') return false;
  const row = raw as Partial<RequirementOutcome>;
  return validExpectation(row.expectation) && validDate(row.observeOn) &&
    ((row.actual === null && row.decision === null && row.evidenceUrl === null) || (row.observeOn <= today && validResult(row.actual, row.evidenceUrl, row.decision)));
}
