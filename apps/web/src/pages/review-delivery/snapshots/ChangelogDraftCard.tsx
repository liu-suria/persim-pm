import { Check, ClipboardPaste, Copy, FileDiff } from 'lucide-react';
import type { ChangelogSuggestionResult } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';

interface ChangelogDraftCardProps {
  changelogDraft: ChangelogSuggestionResult;
  copiedChangelog: boolean;
  onFillSnapshotNote: () => void;
  onCopyChangelog: () => void;
}

export function ChangelogDraftCard({
  changelogDraft,
  copiedChangelog,
  onFillSnapshotNote,
  onCopyChangelog,
}: ChangelogDraftCardProps) {
  return (
    <div className="rounded-2xl border border-brand-border bg-brand-soft/50 p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileDiff className="w-4 h-4 text-brand shrink-0" />
          <span className="text-xs font-bold text-stone-900 truncate">
            {changelogDraft.draftTitle || '自动生成的更新日志草稿'}
          </span>
          {changelogDraft.fromVersionLabel && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-stone-200 text-stone-600 shrink-0">
              基线 {changelogDraft.fromVersionLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button variant="soft" size="xs" icon={ClipboardPaste} onClick={onFillSnapshotNote}>
            <span>填入快照备注</span>
          </Button>
          <Button size="xs" onClick={onCopyChangelog}>
            {copiedChangelog ? (
              <>
                <Check className="ui-check w-3 h-3 text-emerald-600" />
                <span className="text-emerald-700">已复制</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>一键复制</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {(typeof changelogDraft.addedCount === 'number' ||
        typeof changelogDraft.changedCount === 'number' ||
        typeof changelogDraft.removedCount === 'number') && (
        <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-mono">
          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
            +{changelogDraft.addedCount ?? 0} 新增
          </span>
          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
            ~{changelogDraft.changedCount ?? 0} 变更
          </span>
          <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
            -{changelogDraft.removedCount ?? 0} 移除
          </span>
        </div>
      )}

      <pre className="rounded-xl border border-stone-200/80 bg-white p-3 text-[11px] font-mono text-stone-800 whitespace-pre-wrap break-words max-h-60 overflow-y-auto leading-relaxed">
        {changelogDraft.draftMarkdown || changelogDraft.summary || '暂无差异内容'}
      </pre>
    </div>
  );
}
