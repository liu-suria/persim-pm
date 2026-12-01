/** v2.7.12 shared display formatters. */

/** "11/24 14:07" style; returns the input unchanged when it is not a valid date. */
export function formatMonthDayTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/** Short timestamp used by workbench tables and metadata; an em dash when there is none. */
export function formatShortTimestamp(iso?: string | null): string {
  return iso ? formatMonthDayTime(iso) : '—';
}

/** "2026-12-02 14:07" in local time; returns the input unchanged when it is not a valid date. */
export function formatDateMinute(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
