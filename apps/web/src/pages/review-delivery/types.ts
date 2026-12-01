import { formatMonthDayTime } from '../../lib/format';

export type ReviewTab = 'versions' | 'retro' | 'snapshots' | 'release-logs' | 'manual' | 'guest-links' | 'spec-pack';

export type NotifyFn = (message: string, tone?: 'success' | 'error' | 'info') => void;

export interface ShareDraft {
  versionId: string;
  label: string;
}

export const VERSION_STATUS_OPTIONS: Array<{ value: string; label: string; cls: string }> = [
  { value: 'planning', label: '规划中', cls: 'bg-[#eee5fb] text-[#7048a8] border-[#d3bdf2]' },
  { value: 'dev_ready', label: '可开发', cls: 'bg-[#d9f2f8] text-[#006579] border-[#99dfee]' },
  { value: 'in_progress', label: '开发中', cls: 'bg-[#245bd6] text-white border-[#1d4ed8]' },
  { value: 'ready', label: '待发布', cls: 'bg-[#ffedbd] text-[#814400] border-[#f5d07a]' },
  { value: 'published', label: '已发布', cls: 'bg-[#d7f2df] text-[#146335] border-[#86efac]' },
  { value: 'deprecated', label: '已废弃', cls: 'bg-[#f1f5f9] text-[#64748b] border-[#cbd5e1] line-through' },
];

export function normalizePublicOrigin(publicDomain?: string | null): string | null {
  const raw = (publicDomain ?? '').trim();
  if (!raw) return null;
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withProto.replace(/\/+$/, '');
}

/** Expiry display: no date means the link never expires. */
export function formatDate(iso: string | null | undefined): string {
  return iso ? formatMonthDayTime(iso) : '永久有效';
}

export function isGuestLinkExpired(link: { expiresAt?: string | null }, now: number) {
  return Boolean(link.expiresAt && Date.parse(link.expiresAt) <= now);
}
