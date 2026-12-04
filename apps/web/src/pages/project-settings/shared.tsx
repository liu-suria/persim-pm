import type { MemberRoleKey } from '@persim/shared';
import { memberRoleLabel } from '../../lib/labels';
import { X } from 'lucide-react';
import { type EndpointItem } from '@persim/shared';
import { type DevTokenTrack } from '../../lib/api';
import { devTrackLabel } from '../../lib/labels';
import { Button } from '../../components/ui/Button';
import { Overlay } from '../../components/ui/Overlay';

export type SpecSubTab = "glossary" | "persona" | "field_constraint" | "reference_material";

export const PRESET_COLORS = [
  '#D95D39',
  '#059669',
  '#D97706',
  '#E11D48',
  '#0284C7',
  '#7C3AED',
  '#0F766E',
  '#1C1917',
];

export const ROLE_LABELS: Record<MemberRoleKey, { label: string; cls: string; hint: string }> = {
  admin: {
    label: memberRoleLabel('admin'),
    cls: 'bg-brand-soft text-brand-ink border-brand-border',
    hint: '全部状态 + 契约 + 开发提示词 + 全量协作',
  },
  pm: {
    label: memberRoleLabel('pm'),
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
    hint: '可改待梳理/梳理中/设计中/可开发/待验收/已完成/已废弃',
  },
  designer: {
    label: memberRoleLabel('designer'),
    cls: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200',
    hint: '可改设计中/可开发；不展示契约与开发提示词',
  },
  fullstack: {
    label: memberRoleLabel('fullstack'),
    cls: 'bg-sky-50 text-sky-800 border-sky-200',
    hint: '可改开发中/待测试/待回归 + 全栈开发提示词 + 契约',
  },
  frontend: {
    label: memberRoleLabel('frontend'),
    cls: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    hint: '可改开发中/待测试/待回归 + 前端开发提示词 + 契约',
  },
  backend: {
    label: memberRoleLabel('backend'),
    cls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    hint: '可改开发中/待测试/待回归 + 后端开发提示词 + 契约',
  },
  qa: {
    label: memberRoleLabel('qa'),
    cls: 'bg-violet-50 text-violet-800 border-violet-200',
    hint: '可改测试中/有缺陷/回归中/待验收 + 测试提示词 + 契约',
  },
  customer: {
    label: memberRoleLabel('customer'),
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    hint: '只读看原型与评论；不展示状态与变更记录',
  },
  dev: {
    label: memberRoleLabel('dev'),
    cls: 'bg-sky-50 text-sky-800 border-sky-200',
    hint: '兼容旧研发角色，等同全栈研发',
  },
};

export const ROLE_SELECT_OPTIONS: Array<{ value: MemberRoleKey; label: string }> =
  (['customer', 'pm', 'designer', 'fullstack', 'frontend', 'backend', 'qa', 'admin'] as const)
    .map(value => ({ value, label: memberRoleLabel(value) }));

export const ENDPOINT_KIND_META: Record<EndpointItem['kind'], { label: string; cls: string }> = {
  miniprogram: { label: '小程序', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  mobile: { label: '移动端 App', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  h5: { label: 'H5 移动网页', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  desktop: { label: '桌面端 Web', cls: 'bg-stone-100 text-stone-700 border-stone-200' },
  tablet: { label: '平板端', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
};

export const TRACK_META: Record<DevTokenTrack, { label: string; cls: string }> = {
  frontend: { label: devTrackLabel('frontend'), cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  backend: { label: devTrackLabel('backend'), cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  fullstack: { label: devTrackLabel('fullstack'), cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  product: { label: devTrackLabel('product'), cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

export const SPEC_SUBTABS: { id: SpecSubTab; label: string; placeholderKey: string; placeholderLabel: string }[] = [
  { id: 'glossary', label: '业务术语表', placeholderKey: '例如：spu_code', placeholderLabel: '例如：标准产品单元（SPU）' },
  { id: 'persona', label: '产品角色矩阵', placeholderKey: '例如：store_manager', placeholderLabel: '例如：门店店长' },
  { id: 'field_constraint', label: '共享字段约束', placeholderKey: '例如：money_cents', placeholderLabel: '例如：金额字段统一按「分」存储' },
  { id: 'reference_material', label: '原始资料与纪要', placeholderKey: '例如：meeting_20261122', placeholderLabel: '例如：11月售后退款业务评审会议纪要' },
];


export function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Overlay onDismiss={onClose}>
      <div className="relative flex max-h-[calc(100dvh-2rem)] flex-col w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
          <h3 className="text-sm font-bold text-stone-900">{title}</h3>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>
        <div className="min-h-0 overflow-y-auto p-5">{children}</div>
      </div>
    </Overlay>
  );
}
