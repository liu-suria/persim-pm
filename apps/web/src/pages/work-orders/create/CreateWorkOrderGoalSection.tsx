import { Loader2, RotateCcw, Sparkles, Wand2 } from 'lucide-react';
import { DraftAttachmentsZone } from '../DraftAttachmentsZone';
import type { useDraftAttachments } from '../useDraftAttachments';
import type { CollabScene } from '../work-order-references';
import type { ExistingModifyMode } from './CreateWorkOrderTargetSection';

type DraftAttachmentsState = ReturnType<typeof useDraftAttachments>;

const EXAMPLE_IDEAS = [
  '做一个扫码点餐与后厨分单提醒，减少高峰期漏单',
  '给优惠券功能增加「订单退款自动退回未过期券」和「指定门店可用」限制',
  '做一个企业采购申请与预算超支预警审批台',
];

interface CreateWorkOrderGoalSectionProps {
  scene: CollabScene;
  existingMode: ExistingModifyMode;
  goal: string;
  onEditGoal: (next: string) => void;
  polishing: boolean;
  polishElapsedSec: number;
  polishedModel: string | null;
  polishError: string | null;
  onPolish: () => Promise<void>;
  onUndoPolish: () => Promise<void>;
  files: DraftAttachmentsState;
}

export function CreateWorkOrderGoalSection({
  scene,
  existingMode,
  goal,
  onEditGoal,
  polishing,
  polishElapsedSec,
  polishedModel,
  polishError,
  onPolish,
  onUndoPolish,
  files,
}: CreateWorkOrderGoalSectionProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-stone-800">
          2.{' '}
          {scene === 'existing'
            ? existingMode === 'quick_fix'
              ? '描述要极速修补的具体改动点 *'
              : '描述需求重构方向或扩展点 *'
            : scene === 'project_tidy'
              ? '补充本次项目整理的重点说明（可选）'
              : '用几句话说出你的想法（支持直接粘贴截图）*'}
        </label>
        <button
          type="button"
          disabled={polishing || files.filesBusy}
          onClick={() => void onPolish()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:border-indigo-400 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
          title="调用工作台配置的内置 AI，结合当前项目基础资料与上传附件帮你扩写完善提示词"
        >
          {polishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
          <span className="ui-num">
            {polishing
              ? `内置 AI 完善中…${polishElapsedSec > 0 ? ` ${polishElapsedSec}s` : ''}`
              : '✨ 内置 AI 完善'}
          </span>
        </button>
      </div>

      {polishError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 leading-relaxed">
          {polishError}
        </div>
      )}

      {polishedModel && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-[11px] text-emerald-800">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
            <span>已由内置 AI（{polishedModel}）结合项目资料完善，可继续手动微调</span>
          </span>
          <button
            type="button"
            onClick={() => void onUndoPolish()}
            className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-950 underline underline-offset-2 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>还原原话</span>
          </button>
        </div>
      )}

      <textarea
        rows={polishedModel ? 10 : 5}
        autoFocus
        value={goal}
        onChange={e => onEditGoal(e.target.value)}
        onPaste={files.handlePasteInTextarea}
        placeholder={
          scene === 'existing'
            ? '例如：在订单列表页增加「异常退款」筛选条件，并在详情抽屉补充退款凭证查看入口...'
            : scene === 'project_tidy'
              ? '例如：把最近的品牌定位更新下，顺便检查 C 端下单到支付的跳转关系有没有漏掉外部入口...'
              : '例如：我想做一个客户扫码提交售后工单的页面，师傅手机接单拍照完工，老板能看到进度...（可直接 ⌘V 粘贴截图）'
        }
        className={`w-full rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed text-stone-900 placeholder:text-stone-400 focus:border-brand focus:bg-white focus:outline-none transition ${
          polishedModel
            ? 'border-emerald-300 bg-white ring-1 ring-emerald-200/70'
            : 'border-line bg-canvas/70'
        }`}
      />

      <DraftAttachmentsZone files={files} />

      {scene === 'new' && (
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLE_IDEAS.map(sample => (
            <button
              key={sample}
              type="button"
              onClick={() => onEditGoal(sample)}
              className="text-left text-[11px] rounded-lg border border-line bg-white hover:border-brand-border hover:bg-brand-soft/60 px-2.5 py-1 text-stone-600 transition"
            >
              {sample}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
