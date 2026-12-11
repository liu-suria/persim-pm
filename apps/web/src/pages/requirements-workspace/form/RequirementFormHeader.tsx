import { Pencil, Plus, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import type { RequirementFieldKey } from '../requirement-ai-merge';

interface RequirementFormHeaderProps {
  isEdit: boolean;
  requirementCode?: string;
  hasPrdContent: boolean;
  prdBadgeText?: string;
  filledCount: number;
  busy: boolean;
  onClose: () => void;
}

export function RequirementFormHeader({
  isEdit,
  requirementCode,
  hasPrdContent,
  prdBadgeText,
  filledCount,
  busy,
  onClose,
}: RequirementFormHeaderProps) {
  const pct = Math.round((filledCount / 8) * 100);
  const allFilled = filledCount === 8;

  return (
    <>
      <div className="h-1 w-full shrink-0 bg-gradient-to-r from-[#d95d39] via-amber-500 to-indigo-500" />
      <div className="px-5 py-3.5 border-b border-line/80 bg-gradient-to-r from-[#fffaf7] via-white to-indigo-50/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#d95d39] to-[#c24b29] text-white flex items-center justify-center shadow-xs shrink-0">
            {isEdit ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-stone-900">
                {isEdit ? '编辑需求定义' : '新建需求'}
              </h3>
              {isEdit && requirementCode && (
                <span className="rounded-md border border-brand-border bg-brand-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-ink">
                  {requirementCode}
                </span>
              )}
              {isEdit && hasPrdContent && (
                <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                  {prdBadgeText || '已有 PRD 文档'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-stone-500 truncate mt-0.5">
              {isEdit
                ? '完善结构化定义，或调用内置 AI 补全空白、去 AI 味润色及从 PRD 反推'
                : '输入标题或几句想法，可直接调用内置 AI 结合项目规范生成完整需求定义'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:block rounded-xl border border-line bg-canvas px-3 py-1.5">
            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-stone-500 font-medium">定义完整度</span>
              <span className={`font-mono font-bold ${allFilled ? 'text-emerald-600' : 'text-brand-ink'}`}>
                {filledCount}/8
              </span>
            </div>
            <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-stone-200/80">
              <div
                className={`h-full rounded-full ui-meter ${
                  allFilled
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                    : 'bg-gradient-to-r from-[#d95d39] to-amber-500'
                }`}
                style={{ transform: `scaleX(${pct / 100})` }}
              />
            </div>
          </div>
          <Button
            variant="ghost"
            size="xs"
            icon={X}
            iconOnly
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          />
        </div>
      </div>
    </>
  );
}

export function RequirementFormFooter({
  isEdit,
  busy,
  openWorkOrderAfterCreate,
  onToggleOpenWorkOrder,
  onClose,
}: {
  isEdit: boolean;
  busy: boolean;
  openWorkOrderAfterCreate: boolean;
  onToggleOpenWorkOrder: (checked: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div className="px-5 py-3.5 border-t border-line/80 bg-canvas flex flex-wrap items-center justify-between gap-3 shrink-0">
      <div className="text-xs text-stone-600">
        {!isEdit ? (
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium">
            <input
              type="checkbox"
              checked={openWorkOrderAfterCreate}
              onChange={e => onToggleOpenWorkOrder(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#d95d39]"
            />
            <span>创建后立即发起协作工单</span>
          </label>
        ) : (
          <span className="text-stone-500">保存后将同步更新需求概览页与 AI 协作上下文</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button variant="primary" loading={busy} type="submit" disabled={busy}>
          <span>{isEdit ? '保存修改' : '创建需求'}</span>
        </Button>
      </div>
    </div>
  );
}

export function RequirementAiFieldBadge({
  changed,
  fieldKey,
  onUndo,
}: {
  changed: Set<RequirementFieldKey>;
  fieldKey: RequirementFieldKey;
  onUndo: (key: RequirementFieldKey) => void;
}) {
  if (!changed.has(fieldKey)) return null;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="rounded-full bg-indigo-100 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
        ✨ AI 已补全
      </span>
      <button
        type="button"
        onClick={() => onUndo(fieldKey)}
        className="text-[10.5px] text-stone-400 hover:text-stone-700 underline underline-offset-2 cursor-pointer"
      >
        撤销
      </button>
    </span>
  );
}
