import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  errorText,
  type ArchitectureFinding,
  type RequirementItem,
  type ReviewSnapshotRecord,
  type UnconfirmedReleaseItem,
} from '@persim/shared';
import { api, type ChangelogSuggestionResult, type ProjectVersionItem } from '../../lib/api';
import { type NotifyFn } from './types';
import { Button } from '../../components/ui/Button';
import { useSnapshotPublication } from './use-snapshot-publication';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';
import { useMountedRef } from '../../hooks/useMountedRef';
import { CreateSnapshotForm } from './snapshots/CreateSnapshotForm';
import { ChangelogDraftCard } from './snapshots/ChangelogDraftCard';
import { SnapshotListCard } from './snapshots/SnapshotListCard';

interface SnapshotsTabProps {
  currentUserId: string;
  onChanged: () => Promise<void>;
  projectId: string;
  requirements?: RequirementItem[];
  versions?: ProjectVersionItem[];
  onNavigateRequirement?: (requirementId: string, pageId?: string) => void;
  onNotify: NotifyFn;
}

export function SnapshotsTab({
  projectId,
  currentUserId,
  onChanged,
  onNotify,
}: SnapshotsTabProps) {
  const [snapshots, setSnapshots] = useState<ReviewSnapshotRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create snapshot form
  const [versionLabel, setVersionLabel] = useState('');
  const [note, setNote] = useState('');
  const [activateNow, setActivateNow] = useState(true);
  // v2.14.x: publish the release notes to 更新日志 in the same step (written when the version goes live).
  const [syncChangelog, setSyncChangelog] = useState(true);
  const [notifyMembers, setNotifyMembers] = useState(false);
  const [creating, setCreating] = useState(false);
  // Releases freeze confirmed content only; this is what the next release would leave out.
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedReleaseItem[] | null>(null);
  const [architectureFindings, setArchitectureFindings] = useState<ArchitectureFinding[]>([]);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [showUnconfirmed, setShowUnconfirmed] = useState(false);
  const [refreezing, setRefreezing] = useState(false);
  const [confirmingScope, setConfirmingScope] = useState<string | null>(null);

  // Action busy states
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Auto-drafted changelog suggestion
  const [loadingChangelog, setLoadingChangelog] = useState(false);
  const [changelogDraft, setChangelogDraft] = useState<ChangelogSuggestionResult | null>(null);
  const [copiedChangelog, flashCopiedChangelog] = useFlash(false);
  const mounted = useMountedRef();

  const loadPreflight = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const preflight = await api.getReleasePreflight(projectId);
      if (mounted.current) {
        setUnconfirmed(preflight ? preflight.unconfirmed : null);
        setArchitectureFindings(preflight?.architectureFindings ?? []);
      }
    } catch {
      if (mounted.current) {
        setUnconfirmed(null);
        setArchitectureFindings([]);
      }
    } finally {
      if (mounted.current) setPreflightLoading(false);
    }
  }, [projectId, mounted]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    void loadPreflight();
    try {
      const snaps = await api.listReviewSnapshots(projectId);
      if (mounted.current) setSnapshots(snaps);
    } catch (err) {
      const msg = errorText(err, '加载正式发布记录失败');
      if (mounted.current) setLoadError(msg);
      onNotify(msg, 'error');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [projectId, onNotify, loadPreflight, mounted]);

  const publication = useSnapshotPublication(projectId, currentUserId, () => {
    void loadData();
    void onChanged().catch(() => onNotify('快照已生成，目录暂未刷新，请重新读取。', 'info'));
  });
  const preflighting = useRef(false);
  useEffect(() => { void loadData(); }, [loadData]);

  const handleCreateSnapshot = async (e: FormEvent) => {
    e.preventDefault();
    if (preflighting.current || publication.receipt || publication.checking) return;
    preflighting.current = true;
    setCreating(true);
    try {
      if (await publication.recover()) return;
      if (!versionLabel.trim()) {
        onNotify('请填写快照版本标签（例如 v2.1.0-rc1）', 'error');
        return;
      }
      // Reuse fresh zero-unconfirmed preflight to avoid a redundant scan; server still enforces preflight on publish.
      const preflight =
        unconfirmed !== null && unconfirmed.length === 0 && !preflightLoading
          ? { unconfirmed, architectureFindings }
          : await api.getReleasePreflight(projectId);
      if (!mounted.current) return;
      setUnconfirmed(preflight.unconfirmed);
      setArchitectureFindings(preflight.architectureFindings ?? []);
      const blocking = preflight.unconfirmed.filter(i => i.reason === 'milestone_missing' || i.reason === 'package_unavailable');
      if (blocking.length) {
        setShowUnconfirmed(true);
        onNotify(`有 ${blocking.length} 项定稿内容无法还原，请先重新定稿后再发布`, 'error');
        return;
      }
      if (preflight.unconfirmed.length) {
        setShowUnconfirmed(true);
        const ok = await confirmMessage(
          `有 ${preflight.unconfirmed.length} 项需求或页面还没定稿或定稿后又改过，不会进入本次发布；客户只会看到已定稿的内容。确定只发布已定稿内容吗？`,
          { confirmLabel: '只发布已定稿内容' }
        );
        if (!ok) return;
      }
      if (!mounted.current) return;
      await publication.start({
        versionLabel: versionLabel.trim(),
        note: note.trim(),
        activate: activateNow,
        acknowledgeUnconfirmed: preflight.unconfirmed.length > 0,
        ...(syncChangelog && note.trim()
          ? { publishChangelog: { title: versionLabel.trim(), notes: note.trim(), notifyMembers } }
          : {}),
      });
    } catch (err) {
      onNotify(errorText(err, '无法记录此次发布请求'), 'error');
    } finally {
      preflighting.current = false;
      if (mounted.current) setCreating(false);
    }
  };

  const handleActivateSnapshot = async (snap: ReviewSnapshotRecord) => {
    const actionLabel = snap.status === 'archived' ? '一键回滚' : '设为正式对外版';
    // A candidate holds only what was confirmed when it was frozen; newer unconfirmed work stays out.
    let pending: UnconfirmedReleaseItem[] = [];
    if (snap.status === 'candidate') {
      try {
        const preflight = await api.getReleasePreflight(projectId);
        pending = preflight.unconfirmed;
        setUnconfirmed(pending);
        setArchitectureFindings(preflight.architectureFindings ?? []);
      } catch (err) {
        onNotify(errorText(err, '检查未定稿内容失败'), 'error');
        return;
      }
    }
    const extra = pending.length
      ? `项目里还有 ${pending.length} 项未定稿或定稿后改过的内容，它们不在这个快照里，客户看不到。`
      : '';
    if (!(await confirmMessage(`确认将快照「${snap.versionLabel}」${actionLabel}？评审站将立即切换到该版本。${extra}`))) {
      return;
    }
    setActivatingId(snap.id);
    try {
      await api.activateReviewSnapshot(projectId, snap.id, { acknowledgeUnconfirmed: pending.length > 0 });
      onNotify(`已将 ${snap.versionLabel} 切换为正式对外版`, 'success');
      await Promise.all([loadData(), onChanged()]);
    } catch (err) {
      onNotify(errorText(err, '切换正式版失败'), 'error');
    } finally {
      setActivatingId(null);
    }
  };

  const handleRefreezeChanged = async () => {
    if (refreezing) return;
    setRefreezing(true);
    try {
      const result = await api.refreezeChangedSnapshots(projectId);
      setUnconfirmed(result.remainingUnconfirmed);
      if (result.refrozenCount > 0) {
        onNotify(`已同步并重新定稿冻结 ${result.refrozenCount} 项变更内容`, 'success');
        void onChanged().catch(() => {});
      } else {
        onNotify('没有需要同步重冻的变更项', 'info');
      }
    } catch (err) {
      onNotify(errorText(err, '同步重冻变更项失败'), 'error');
    } finally {
      setRefreezing(false);
    }
  };

  const handleConfirmPending = async (
    scope: 'all' | 'requirement',
    count: number,
    requirementId?: string,
    label?: string
  ) => {
    if (confirmingScope || refreezing || creating || count <= 0) return;
    const prompt =
      scope === 'requirement'
        ? `确认将需求「${label || requirementId}」下的 ${count} 项未定稿/已修改内容一次性全部定稿冻结吗？定稿后这些内容将纳入本次发布。`
        : `确认将项目当前全部 ${count} 项未定稿/已修改内容一次性定稿冻结吗？定稿后这些内容将全部纳入本次发布。`;
    if (!(await confirmMessage(prompt, { confirmLabel: scope === 'requirement' ? '一键定稿本需求' : '一键全部定稿' }))) {
      return;
    }
    const busyKey = scope === 'requirement' ? (requirementId || 'req') : 'all';
    setConfirmingScope(busyKey);
    try {
      const result = await api.confirmPendingRelease(projectId, {
        scope,
        ...(requirementId ? { requirementId } : {}),
      });
      setUnconfirmed(result.remainingUnconfirmed);
      if (result.confirmedCount > 0) {
        const skipMsg = result.skippedCount > 0 ? `（另有 ${result.skippedCount} 项因缺少草稿/资源无法自动定稿）` : '';
        onNotify(`已成功定稿冻结 ${result.confirmedCount} 项内容${skipMsg}`, 'success');
        void onChanged().catch(() => {});
      } else {
        onNotify('没有可定稿的项', 'info');
      }
    } catch (err) {
      onNotify(errorText(err, '批量定稿失败'), 'error');
    } finally {
      setConfirmingScope(null);
    }
  };

  const handleDeleteSnapshot = async (snap: ReviewSnapshotRecord) => {
    if (snap.status === 'active') return;
    if (!(await confirmMessage(`确认删除非正式快照「${snap.versionLabel}」？此操作不可恢复。`))) {
      return;
    }
    setDeletingId(snap.id);
    try {
      await api.deleteReviewSnapshot(projectId, snap.id);
      setSnapshots((prev) => prev.filter((item) => item.id !== snap.id));
      onNotify(`已删除快照 ${snap.versionLabel}`, 'info');
    } catch (err) {
      onNotify(errorText(err, '删除快照失败'), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleGenerateChangelog = async () => {
    setLoadingChangelog(true);
    try {
      const result = await api.getChangelogSuggestions(projectId);
      setChangelogDraft(result);
      onNotify('已对比上一版快照生成更新日志草稿', 'success');
    } catch (err) {
      onNotify(errorText(err, '生成日志草稿失败'), 'error');
    } finally {
      setLoadingChangelog(false);
    }
  };

  const handleCopyChangelog = async () => {
    const text = changelogDraft?.draftMarkdown || changelogDraft?.summary || '';
    if (!text) return;
    try {
      if (!(await copyText(text))) throw new Error('复制失败');
      flashCopiedChangelog(true);
      onNotify('已复制更新日志草稿到剪贴板', 'success');
    } catch {
      onNotify('复制失败，请手动选中复制', 'error');
    }
  };

  const handleFillSnapshotNote = () => {
    const text = changelogDraft?.draftMarkdown || changelogDraft?.summary || '';
    if (!text) return;
    setNote(text);
    onNotify('已填入左侧快照备注说明', 'success');
  };

  return (
    <div className="space-y-5">
      {publication.storageError && (
        <p role="alert" className="text-sm text-rose-700">
          {publication.storageError}{' '}
          {!publication.receipt && (
            <Button onClick={() => void publication.recover()}>重新读取发布回执</Button>
          )}
        </p>
      )}
      {publication.receipt && (
        <section aria-label="本次发布结果" className="rounded-xl border border-brand-border bg-brand-soft/60 p-4 text-sm space-y-2">
          <p role="status">
            <strong>{publication.receipt.input.versionLabel}</strong> ·{' '}
            {publication.problem ||
              (publication.job?.status === 'succeeded'
                ? '快照已生成：' + (publication.job.result?.snapshot?.id ?? '')
                : publication.job?.status === 'failed' || publication.job?.status === 'cancelled'
                  ? publication.job.errorText || '发布未完成'
                  : publication.job
                    ? publication.job.stageLabel + ' ' + publication.job.progressPct + '%'
                    : '正在查询发布请求…')}
          </p>
          {publication.problem && !publication.terminal && (
            <Button onClick={publication.recheck}>
              {publication.missing ? '按原确认重新提交' : '重新查询此次发布'}
            </Button>
          )}
          {publication.terminal && (
            <Button
              onClick={() => {
                const previous = publication.receipt!.input;
                if (!versionLabel.trim()) {
                  setVersionLabel(previous.versionLabel);
                  setNote(previous.note ?? '');
                  setActivateNow(previous.activate === true);
                  setSyncChangelog(Boolean(previous.publishChangelog));
                  setNotifyMembers(Boolean(previous.publishChangelog?.notifyMembers));
                }
                void publication.next();
              }}
            >
              发起下一次发布
            </Button>
          )}
        </section>
      )}
      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <Button variant="danger" size="xs" icon={RefreshCw} onClick={() => void loadData()}>
            <span>重试</span>
          </Button>
        </div>
      )}

      {/* Top Row: Freeze Snapshot Form + Snapshots List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-4">
          <CreateSnapshotForm
            hidden={Boolean(publication.receipt)}
            versionLabel={versionLabel}
            note={note}
            activateNow={activateNow}
            syncChangelog={syncChangelog}
            notifyMembers={notifyMembers}
            creating={creating}
            submitDisabled={creating || publication.checking || Boolean(publication.storageError)}
            loadingChangelog={loadingChangelog}
            unconfirmed={unconfirmed}
            architectureFindings={architectureFindings}
            preflightLoading={preflightLoading}
            showUnconfirmed={showUnconfirmed}
            confirmingScope={confirmingScope}
            refreezing={refreezing}
            onVersionLabelChange={setVersionLabel}
            onNoteChange={setNote}
            onActivateNowChange={setActivateNow}
            onSyncChangelogChange={setSyncChangelog}
            onNotifyMembersChange={setNotifyMembers}
            onToggleShowUnconfirmed={() => setShowUnconfirmed(v => !v)}
            onConfirmPending={(scope, count, reqId, label) =>
              void handleConfirmPending(scope, count, reqId, label)
            }
            onRefreezeChanged={() => void handleRefreezeChanged()}
            onSubmit={handleCreateSnapshot}
            onGenerateChangelog={() => void handleGenerateChangelog()}
          />

          {changelogDraft && (
            <ChangelogDraftCard
              changelogDraft={changelogDraft}
              copiedChangelog={copiedChangelog}
              onFillSnapshotNote={handleFillSnapshotNote}
              onCopyChangelog={() => void handleCopyChangelog()}
            />
          )}
        </div>

        <SnapshotListCard
          projectId={projectId}
          snapshots={snapshots}
          loading={loading}
          activatingId={activatingId}
          deletingId={deletingId}
          onRefresh={() => void Promise.all([loadData(), onChanged()])}
          onActivate={(snap) => void handleActivateSnapshot(snap)}
          onDelete={(snap) => void handleDeleteSnapshot(snap)}
        />
      </div>
    </div>
  );
}
