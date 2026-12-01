// UTC preserves the observation dates used before projects had an explicit zone.
export const DEFAULT_PROJECT_TIME_ZONE = 'UTC';

export function canonicalTimeZone(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || /^[+-]/.test(value.trim())) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function dateFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, calendar: 'iso8601', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
  });
}

export function localDate(timeZone: string, now: string) {
  return dateFormatter(timeZone).format(new Date(now));
}

export function observationCalendar(timeZone: string, now: string) {
  const formatter = dateFormatter(timeZone);
  let low = Date.parse(now);
  const today = formatter.format(low);
  // Find the first instant of the next local date, including skipped or repeated midnight.
  let high = low + 48 * 60 * 60 * 1000;
  while (high - low > 1) {
    const middle = low + Math.floor((high - low) / 2);
    if (formatter.format(middle) === today) low = middle;
    else high = middle;
  }
  return { timeZone, today, nextDayAt: new Date(high).toISOString() };
}
