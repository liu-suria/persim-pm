import type { FormEvent } from 'react';
import { Camera, Loader2, Sparkles } from 'lucide-react';
import type { ArchitectureFinding, UnconfirmedReleaseItem } from '@persim/shared';
import { Button } from '../../../components/ui/Button';
import { ArchitectureFindingsAlert } from '../../../components/architecture/ArchitectureFindingsAlert';
import { UnconfirmedPreflightPanel } from './UnconfirmedPreflightPanel';

interface CreateSnapshotFormProps {
  hidden: boolean;
  versionLabel: string;
  note: string;
  activateNow: boolean;
  syncChangelog: boolean;
  notifyMembers: boolean;
  creating: boolean;
  submitDisabled: boolean;
  loadingChangelog: boolean;
  unconfirmed: UnconfirmedReleaseItem[] | null;
  architectureFindings: ArchitectureFinding[];
  preflightLoading: boolean;
  showUnconfirmed: boolean;
  confirmingScope: string | null;
  refreezing: boolean;
  onVersionLabelChange: (val: string) => void;
  onNoteChange: (val: string) => void;
  onActivateNowChange: (val: boolean) => void;
  onSyncChangelogChange: (val: boolean) => void;
  onNotifyMembersChange: (val: boolean) => void;
  onToggleShowUnconfirmed: () => void;
  onConfirmPending: (
    scope: 'all' | 'requirement',
    count: number,
    requirementId?: string,
    label?: string
  ) => void;
  onRefreezeChanged: () => void;
  onSubmit: (e: FormEvent) => void;
  onGenerateChangelog: () => void;
}

export function CreateSnapshotForm({
  hidden,
  versionLabel,
  note,
  activateNow,
  syncChangelog,
  notifyMembers,
  creating,
  submitDisabled,
  loadingChangelog,
  unconfirmed,
  architectureFindings,
  preflightLoading,
  showUnconfirmed,
  confirmingScope,
  refreezing,
  onVersionLabelChange,
  onNoteChange,
  onActivateNowChange,
  onSyncChangelogChange,
  onNotifyMembersChange,
  onToggleShowUnconfirmed,
  onConfirmPending,
  onRefreezeChanged,
  onSubmit,
  onGenerateChangelog,
}: CreateSnapshotFormProps) {
  return (
    <form
      hidden={hidden}
      onSubmit={onSubmit}
      className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-bold text-stone-900">发布正式版</h2>
          </div>
          <p className="text-[11px] text-stone-500 mt-0.5">
            将当前全部已定稿的原型与 PRD 冻结为不可变正式发布版本，支持随时一键回滚。项目共享的脚本、样式和数据以发布时为准。
          </p>
        </div>
      </div>

      <div>
        <label className="block text-xs font-semibold text-stone-700 mb-1">
          版本标签 *
        </label>
        <input
          type="text"
          value={versionLabel}
          onChange={(e) => onVersionLabelChange(e.target.value)}
          placeholder="例如：v2.1.0-评审定稿"
          className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-stone-700 mb-1">
          备注说明
        </label>
        <textarea
          rows={3}
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder="记录本轮冻结的核心变更、评审范围或发版说明..."
          className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
        />
      </div>

      <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={activateNow}
          onChange={(e) => onActivateNowChange(e.target.checked)}
          className="rounded border-stone-300 text-brand focus:ring-brand"
        />
        <span className="font-medium">立即设为正式发布版</span>
      </label>

      <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={syncChangelog}
          onChange={(e) => onSyncChangelogChange(e.target.checked)}
          className="rounded border-stone-300 text-brand focus:ring-brand"
        />
        <span>
          把备注同步为对外更新日志
          <span className="ml-1 text-stone-400">
            {activateNow ? '（发布即可见）' : '（设为正式版时才对外可见）'}
          </span>
        </span>
      </label>
      {syncChangelog && (
        <label className="ml-5 flex items-center gap-2 text-xs text-stone-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={notifyMembers}
            onChange={(e) => onNotifyMembersChange(e.target.checked)}
            className="rounded border-stone-300 text-brand focus:ring-brand"
          />
          <span>同时通知有权限的项目成员</span>
        </label>
      )}
      {syncChangelog && !note.trim() && (
        <p className="ml-5 text-[11px] text-stone-400">备注为空时不会生成更新日志，可先点「对比上一版生成日志草稿」。</p>
      )}

      <UnconfirmedPreflightPanel
        unconfirmed={unconfirmed}
        preflightLoading={preflightLoading}
        showUnconfirmed={showUnconfirmed}
        onToggleShowUnconfirmed={onToggleShowUnconfirmed}
        confirmingScope={confirmingScope}
        refreezing={refreezing}
        creating={creating}
        onConfirmPending={onConfirmPending}
        onRefreezeChanged={onRefreezeChanged}
      />

      <ArchitectureFindingsAlert findings={architectureFindings} title="发布前架构合规预检" compact />

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button variant="primary" icon={Camera} loading={creating} type="submit" disabled={submitDisabled}>
          {/* v2.13: the label says what will actually happen for the current checkbox state. */}
          <span>{activateNow ? '发布已定稿内容并设为正式版' : '仅生成已定稿快照'}</span>
        </Button>

        <Button onClick={onGenerateChangelog} disabled={loadingChangelog}>
          {loadingChangelog ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-brand" />
          )}
          <span>对比上一版生成日志草稿</span>
        </Button>
      </div>
    </form>
  );
}
