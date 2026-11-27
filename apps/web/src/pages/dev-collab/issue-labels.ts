import type { DevIssueTrack, DevIssueCategory } from '../../lib/api';

export const TRACK_LABELS: Record<DevIssueTrack, string> = {
  product: '产品',
  design: '设计',
  frontend: '前端',
  backend: '后端',
  qa: '测试',
};

export const CATEGORY_META: Record<DevIssueCategory, { label: string; cls: string }> = {
  clarification: { label: '口径澄清', cls: 'bg-brand-soft text-brand-ink' },
  api_gap: { label: '接口缺口', cls: 'bg-amber-50 text-amber-700' },
  ux_change: { label: '交互调整', cls: 'bg-violet-50 text-violet-700' },
  bug: { label: '联调 Bug', cls: 'bg-rose-50 text-rose-700' },
};
