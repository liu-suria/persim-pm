import { ObjectAudit } from '../system/ObjectAudit';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FileDiff,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ArchitectureFinding, RequirementItem, ReviewSnapshotRecord, UnconfirmedReleaseItem } from '@persim/shared';
import { api, type ChangelogSuggestionResult, type ProjectVersionItem, type ReviewSnapshotDiffSummary, type ReviewSnapshotStatus } from '../../lib/api';
import { type NotifyFn } from './types';
import { formatTimestamp } from '../../lib/format';
import { Button } from '../../components/ui/Button';

import { useSnapshotPublication } from './use-snapshot-publication';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';
import { errorText } from '@persim/shared';
import { useMountedRef } from '../../hooks/useMountedRef';
import { ArchitectureFindingsAlert } from '../../components/architecture/ArchitectureFindingsAlert';

interface SnapshotsTabProps {
  currentUserId: string;
  onChanged: () => Promise<void>;
  projectId: string;
  requirements?: RequirementItem[];
  versions?: ProjectVersionItem[];
  onNavigateRequirement?: (requirementId: string, pageId?: string) => void;
  onNotify: NotifyFn;
}

const SNAPSHOT_STATUS_META: Record<ReviewSnapshotStatus, { label: string; cls: string }> = {
  active: {
    label: '正式对外版',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  candidate: {
    label: '候选版',
    cls: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  archived: {
    label: '历史版',
    cls: 'bg-stone-100 text-stone-600 border-stone-200',
  },
};

function extractDiffCounts(diff?: ReviewSnapshotDiffSummary): {
  added: number;
  changed: number;
  removed: number;
  hasData: boolean;
} {
  if (!diff || typeof diff !== 'object') {
    return { added: 0, changed: 0, removed: 0, hasData: false };
  }
  const lenOrNum = (v: unknown): number | null => {
    if (Array.isArray(v)) return v.length;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    return null;
  };
  const sumBucket = (reqVal: unknown, pageVal: unknown, totalVal: unknown): number | null => {
    const r = lenOrNum(reqVal);
    const p = lenOrNum(pageVal);
    if (r !== null || p !== null) return (r ?? 0) + (p ?? 0);
    return lenOrNum(totalVal);
  };
  const added = sumBucket(diff.addedRequirements, diff.addedPages, diff.added);
  const changed = sumBucket(diff.changedRequirements, diff.changedPages, diff.changed);
  const removed = sumBucket(diff.removedRequirements, diff.removedPages, diff.removed);
  const hasData = added !== null || changed !== null || removed !== null;
  return {
    added: added ?? 0,
    changed: changed ?? 0,
    removed: removed ?? 0,
    hasData,
  };
}

export function SnapshotsTab({
  projectId, currentUserId, onChanged,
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
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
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

  const publication = useSnapshotPublication(projectId,currentUserId,() => {
    void loadData();
    void onChanged().catch(() => onNotify('快照已生成，目录暂未刷新，请重新读取。','info'));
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

  const draftChangedCount = useMemo(
    () => (unconfirmed ?? []).filter(item => item.reason === 'draft_changed').length,
    [unconfirmed]
  );

  const confirmableTotal = useMemo(
    () => (unconfirmed ?? []).filter(item => item.reason !== 'draft_unverifiable').length,
    [unconfirmed]
  );

  const unconfirmedGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        requirementId: string | null;
        code: string;
        title: string;
        items: UnconfirmedReleaseItem[];
        confirmableCount: number;
      }
    >();
    for (const item of unconfirmed ?? []) {
      const reqId = item.requirementId || (item.type === 'requirement' ? item.id : null);
      const key = reqId || '__unassigned__';
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          requirementId: reqId,
          code: item.requirementCode || (item.type === 'requirement' ? item.code : ''),
          title: item.requirementTitle || (item.type === 'requirement' ? item.title : '未归属需求页面'),
          items: [],
          confirmableCount: 0,
        };
        map.set(key, group);
      }
      group.items.push(item);
      if (item.reason !== 'draft_unverifiable') {
        group.confirmableCount += 1;
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (!a.requirementId && b.requirementId) return 1;
      if (a.requirementId && !b.requirementId) return -1;
      return b.code.localeCompare(a.code, 'zh-CN', { numeric: true });
    });
  }, [unconfirmed]);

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
      {publication.storageError && <p role="alert" className="text-sm text-rose-700">{publication.storageError}{' '}
        {!publication.receipt && <Button onClick={() => void publication.recover()}>重新读取发布回执</Button>}</p>}
      {publication.receipt && (
        <section aria-label="本次发布结果" className="rounded-xl border border-brand-border bg-brand-soft/60 p-4 text-sm space-y-2">
          <p role="status"><strong>{publication.receipt.input.versionLabel}</strong> · {publication.problem ||
            (publication.job?.status === 'succeeded' ? '快照已生成：' + (publication.job.result?.snapshot?.id ?? '') :
             publication.job?.status === 'failed' || publication.job?.status === 'cancelled' ? publication.job.errorText || '发布未完成' :
             publication.job ? publication.job.stageLabel + ' ' + publication.job.progressPct + '%' : '正在查询发布请求…')}</p>
          {publication.problem && !publication.terminal && <Button onClick={publication.recheck}>{publication.missing ? '按原确认重新提交' : '重新查询此次发布'}</Button>}
          {publication.terminal && <Button onClick={() => {
            const previous = publication.receipt!.input;
            if (!versionLabel.trim()) {
              setVersionLabel(previous.versionLabel);
              setNote(previous.note ?? '');
              setActivateNow(previous.activate === true);
              setSyncChangelog(Boolean(previous.publishChangelog));
              setNotifyMembers(Boolean(previous.publishChangelog?.notifyMembers));
            }
            void publication.next();
          }}>发起下一次发布</Button>}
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
        {/* Left: Freeze Snapshot Form & Changelog Draft */}
        <div className="lg:col-span-5 space-y-4">
          <form hidden={Boolean(publication.receipt)}
            onSubmit={handleCreateSnapshot}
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
                onChange={(e) => setVersionLabel(e.target.value)}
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
                onChange={(e) => setNote(e.target.value)}
                placeholder="记录本轮冻结的核心变更、评审范围或发版说明..."
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 leading-relaxed focus:border-brand focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activateNow}
                onChange={(e) => setActivateNow(e.target.checked)}
                className="rounded border-stone-300 text-brand focus:ring-brand"
              />
              <span className="font-medium">立即设为正式发布版</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={syncChangelog}
                onChange={(e) => setSyncChangelog(e.target.checked)}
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
                  onChange={(e) => setNotifyMembers(e.target.checked)}
                  className="rounded border-stone-300 text-brand focus:ring-brand"
                />
                <span>同时通知有权限的项目成员</span>
              </label>
            )}
            {syncChangelog && !note.trim() && (
              <p className="ml-5 text-[11px] text-stone-400">备注为空时不会生成更新日志，可先点「对比上一版生成日志草稿」。</p>
            )}

            {preflightLoading && !unconfirmed && (
              <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs text-stone-500 flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-400" />
                <span>正在后台检查未定稿内容…</span>
              </div>
            )}

            {unconfirmed && unconfirmed.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    有 <b>{unconfirmed.length}</b> 项还没定稿或定稿后又改过（涉及 <b>{unconfirmedGroups.length}</b> 个需求），不会进入本次发布。客户只看到已定稿的内容。
                  </span>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {confirmableTotal > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        icon={CheckCheck}
                        loading={confirmingScope === 'all'}
                        disabled={Boolean(confirmingScope) || refreezing || creating}
                        onClick={() => void handleConfirmPending('all', confirmableTotal)}
                      >
                        <span>一键全部定稿（{confirmableTotal}）</span>
                      </Button>
                    )}
                    {draftChangedCount > 0 && draftChangedCount < confirmableTotal && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        icon={RefreshCw}
                        loading={refreezing}
                        disabled={Boolean(confirmingScope) || refreezing || creating}
                        onClick={() => void handleRefreezeChanged()}
                      >
                        <span>仅重冻变更项（{draftChangedCount}）</span>
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowUnconfirmed(v => !v)}
                      className="font-semibold underline underline-offset-2 hover:text-amber-950"
                    >
                      {showUnconfirmed ? '收起按需求清单' : '按需求查看与定稿'}
                    </button>
                  </div>
                </div>
                {showUnconfirmed && (
                  <div className="max-h-72 overflow-y-auto space-y-1.5 pt-1">
                    {unconfirmedGroups.map(group => {
                      const isExpanded = Boolean(expandedGroups[group.key]);
                      const groupLabel = group.code ? `${group.code} ${group.title}` : group.title;
                      return (
                        <div key={group.key} className="rounded-lg border border-amber-200/80 bg-white/80 px-2.5 py-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedGroups(prev => ({ ...prev, [group.key]: !prev[group.key] }))}
                              className="flex items-center gap-1.5 text-left text-xs font-medium text-amber-950 hover:text-brand min-w-0"
                            >
                              {isExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-700" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-amber-700" />}
                              {group.code && <span className="font-mono text-[11px] font-semibold text-amber-800">{group.code}</span>}
                              <span className="truncate">{group.title}</span>
                              <span className="text-[11px] text-amber-700 shrink-0">（{group.items.length} 项）</span>
                            </button>
                            {group.requirementId && group.confirmableCount > 0 && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="xs"
                                icon={Check}
                                loading={confirmingScope === group.requirementId}
                                disabled={Boolean(confirmingScope) || refreezing || creating}
                                onClick={() => void handleConfirmPending('requirement', group.confirmableCount, group.requirementId!, groupLabel)}
                              >
                                <span>定稿本需求（{group.confirmableCount}）</span>
                              </Button>
                            )}
                          </div>
                          {isExpanded && (
                            <ul className="mt-1.5 pl-5 space-y-1 border-t border-amber-100 pt-1.5">
                              {group.items.map(item => (
                                <li key={`${item.type}:${item.id}`} className="flex flex-wrap items-center gap-x-2">
                                  <span className="font-mono text-[11px] text-amber-800">{item.code}</span>
                                  <span className="text-amber-950">{item.title}</span>
                                  <span className="text-[11px] text-amber-700">
                                    {item.type === 'page' ? '页面' : '需求'} ·{' '}
                                    {item.reason === 'never_confirmed'
                                      ? '从未定稿'
                                      : item.reason === 'draft_changed' || item.reason === 'draft_unverifiable'
                                        ? '定稿后又有修改'
                                        : '定稿版本无法还原，需重新定稿'}
                                    {item.detail ? (
                                      <span className="ml-1 text-amber-600/90">（{item.detail}）</span>
                                    ) : null}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="text-[11px] text-amber-700">可点击「按需求查看与定稿」逐个需求整包定稿，或直接「一键全部定稿」将历史与本次内容一并定稿。</p>
              </div>
            )}

            <ArchitectureFindingsAlert findings={architectureFindings} title="发布前架构合规预检" compact />

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="primary" icon={Camera} loading={creating} type="submit" disabled={creating || publication.checking || Boolean(publication.storageError)}>
                {/* v2.13: the label says what will actually happen for the current checkbox state. */}
                <span>{activateNow ? '发布已定稿内容并设为正式版' : '仅生成已定稿快照'}</span>
              </Button>

              <Button onClick={handleGenerateChangelog} disabled={loadingChangelog}>
                {loadingChangelog ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-brand" />
                )}
                <span>对比上一版生成日志草稿</span>
              </Button>
            </div>
          </form>

          {/* Auto-drafted Changelog Preview */}
          {changelogDraft && (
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
                  <Button variant="soft" size="xs" icon={ClipboardPaste} onClick={handleFillSnapshotNote}>
                    <span>填入快照备注</span>
                  </Button>
                  <Button size="xs" onClick={handleCopyChangelog}>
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
          )}
        </div>

        {/* Right: Snapshots List */}
        <div className="lg:col-span-7 rounded-2xl border border-stone-200 bg-white overflow-hidden">
          <div className="px-5 py-3.5 border-b border-stone-100 bg-canvas/70 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                历史快照列表（{snapshots.length}）
              </h3>
              <p className="text-[11px] text-stone-500 mt-0.5">
                正式版直接对客户的评审站生效；历史版本可以一键回滚。
              </p>
            </div>
            <Button onClick={() => void Promise.all([loadData(), onChanged()])} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </Button>
          </div>

          {loading ? (
            <div className="p-10 flex items-center justify-center text-xs text-stone-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand" />
              <span>正在加载发布记录…</span>
            </div>
          ) : snapshots.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Camera className="w-8 h-8 text-stone-300 mx-auto" />
              <p className="text-xs font-semibold text-stone-700">暂无冻结的正式发布版本</p>
              <p className="text-[11px] text-stone-500">
                在左侧填写版本标签即可冻结首个正式或候选正式发布版本。
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-100">
              {snapshots.map((snap) => {
                const statusMeta = SNAPSHOT_STATUS_META[snap.status] ?? SNAPSHOT_STATUS_META.candidate;
                const diffCounts = extractDiffCounts(snap.diffSummary);
                const isActive = snap.status === 'active';
                return (
                  <div
                    key={snap.id}
                    className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                      isActive ? 'bg-emerald-50/25' : 'hover:bg-stone-50/70'
                    }`}
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-stone-900 font-mono">
                          {snap.versionLabel}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.cls}`}
                        >
                          {statusMeta.label}
                        </span>
                        {/* v2.14.1: older releases have no diff summary — say nothing rather than "+0 ~0 -0". */}
                        {diffCounts.hasData && (
                        <div className="inline-flex items-center gap-1 text-[10px] font-mono">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                            +{diffCounts.added} 新增
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold">
                            ~{diffCounts.changed} 变更
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold">
                            -{diffCounts.removed} 移除
                          </span>
                        </div>
                        )}
                      </div>

                      {snap.note && (
                        <p className="text-xs text-stone-600 leading-relaxed">{snap.note}</p>
                      )}

                      <div className="flex items-center gap-3 flex-wrap text-[11px] text-stone-400">
                        <span>创建人：{snap.createdBy}</span>
                        <span>冻结于：{formatTimestamp(snap.createdAt)}</span>
                        {snap.activatedAt && (
                          <span className="text-emerald-600">
                            启用时间：{formatTimestamp(snap.activatedAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <ObjectAudit projectId={projectId} entityType="review_snapshot" entityId={snap.id}/>
                      {snap.status !== 'candidate' && <a className="text-xs text-brand-ink underline" download
                        href={api.specPackUrl(projectId, true) + '&archivedSnapshot=' + encodeURIComponent(snap.id)}
                        aria-label={`下载 ${snap.versionLabel} 的规格包`}>下载此版规格包</a>}
                      {!isActive && (
                        <Button
                          variant="soft"
                          icon={RotateCcw}
                          loading={activatingId === snap.id}
                          onClick={() => void handleActivateSnapshot(snap)}
                          disabled={activatingId === snap.id}
                        >
                          <span>{snap.status === 'archived' ? '一键回滚' : '设为正式版'}</span>
                        </Button>
                      )}

                      {!isActive && (
                        <Button
                          variant="danger"
                          icon={Trash2}
                          loading={deletingId === snap.id}
                          iconOnly
                          onClick={() => void handleDeleteSnapshot(snap)}
                          disabled={deletingId === snap.id}
                          title="删除非正式快照"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
