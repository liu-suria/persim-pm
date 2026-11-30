import type { FlowNodeRole as PageChangeRole } from '@persim/shared';
export type { FlowNodeRole as PageChangeRole } from '@persim/shared';

export const CHANGE_ROLE_META = {
  new: {
    label: '本次新增',
    shortLabel: '新增',
    badgeClass: 'border border-emerald-300 bg-emerald-50 text-emerald-700',
  },
  modified: {
    label: '部分改动',
    shortLabel: '改动',
    badgeClass: 'border border-dashed border-amber-400 bg-amber-50 text-amber-800',
  },
  reused: {
    label: '存量复用',
    shortLabel: '复用',
    badgeClass: 'border border-slate-300 bg-slate-100 text-slate-600',
  },
} satisfies Record<PageChangeRole, { label: string; shortLabel: string; badgeClass: string }>;
