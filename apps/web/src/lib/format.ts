/**
 * The display rules for times and sizes. Every page formats a moment through one of these:
 *   formatTimestamp     a point in time        "12-02 14:07" (other years: "2025-12-02 14:07")
 *   formatDate          a calendar day         "2026-12-02"
 *   formatPreciseTime   audit and diagnostics  "2026-12-02 14:07:05"
 *   formatRelativeTime  recency in feeds       "刚刚" / "5 分钟前" / "3 天前", then formatTimestamp
 * A missing value formats as `empty` (default ''); an unparseable one is shown as given.
 * Sizes have one rule too: formatBytes  "512 B" / "2.0 KB" / "3.4 MB" / "1.25 GB".
 * The architecture tests reject Date#toLocale*String and private time or size formatters elsewhere.
 */

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** A byte count for display. Missing, negative or non-finite counts show as "0 B". */
export function formatBytes(bytes: number | null | undefined): string {
  const n = typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (n < KB) return `${Math.round(n)} B`;
  if (n < MB) return `${(n / KB).toFixed(1)} KB`;
  if (n < GB) return `${(n / MB).toFixed(1)} MB`;
  return `${(n / GB).toFixed(2)} GB`;
}


type TimeInput = string | number | Date | null | undefined;

const pad = (n: number) => String(n).padStart(2, '0');

function parse(input: TimeInput): Date | string | null {
  if (input === null || input === undefined || input === '') return null;
  // A bare calendar date ("2026-01-01", e.g. a launch day) is a local day, not UTC midnight,
  // which would show as the previous day west of Greenwich. Impossible days stay as given.
  const day = typeof input === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(input) : null;
  if (day) {
    const local = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    return local.getMonth() === Number(day[2]) - 1 && local.getDate() === Number(day[3]) ? local : input as string;
  }
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? String(input) : d;
}

const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function formatTimestamp(input: TimeInput, empty = '', now: Date = new Date()): string {
  const d = parse(input);
  if (d === null) return empty;
  if (typeof d === 'string') return d;
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm(d)}`;
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}-${md}`;
}

export function formatDate(input: TimeInput, empty = ''): string {
  const d = parse(input);
  if (d === null) return empty;
  return typeof d === 'string' ? d : ymd(d);
}

export function formatPreciseTime(input: TimeInput, empty = ''): string {
  const d = parse(input);
  if (d === null) return empty;
  return typeof d === 'string' ? d : `${ymd(d)} ${hm(d)}:${pad(d.getSeconds())}`;
}

export function formatRelativeTime(input: TimeInput, empty = '', now: Date = new Date()): string {
  const d = parse(input);
  if (d === null) return empty;
  if (typeof d === 'string') return d;
  const mins = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} 天前`;
  return formatTimestamp(d, empty, now);
}
