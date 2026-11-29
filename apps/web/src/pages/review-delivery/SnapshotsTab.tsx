import { ObjectAudit } from '../system/ObjectAudit';
import { confirmMessage } from '../../components/ui/feedback';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  FileDiff,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { RequirementItem, UnconfirmedReleaseItem } from '@persim/shared';
import {
  api,
  type ChangelogSuggestionResult,
  type ProjectVersionItem,
  type ReviewSnapshotDiffSummary,
  type ReviewSnapshotItem,
  type ReviewSnapshotStatus,
} from '../../lib/api';
import { formatDate, type NotifyFn } from './types';
import { Button } from '../../components/ui/Button';

interface SnapshotsTabProps {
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
  projectId, onChanged,
  onNotify,
}: SnapshotsTabProps) {
  const [snapshots, setSnapshots] = useState<ReviewSnapshotItem[]>([]);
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
  const [publishJob, setPublishJob] = useState<{
    id: string;
    status: string;
    progressPct: number;
    stageLabel: string;
    collapsed?: boolean;
  } | null>(null);
  // Releases freeze confirmed content only; this is what the next release would leave out.
  const [unconfirmed, setUnconfirmed] = useState<UnconfirmedReleaseItem[] | null>(null);
  const [showUnconfirmed, setShowUnconfirmed] = useState(false);

  // Action busy states
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Auto-drafted changelog suggestion
  const [loadingChangelog, setLoadingChangelog] = useState(false);
  const [changelogDraft, setChangelogDraft] = useState<ChangelogSuggestionResult | null>(null);
  const [copiedChangelog, setCopiedChangelog] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [snaps, preflight] = await Promise.all([
        api.listReviewSnapshots(projectId),
        api.getReleasePreflight(projectId).catch(() => null),
      ]);
      setSnapshots(snaps);
      setUnconfirmed(preflight ? preflight.unconfirmed : null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加载正式发布记录失败';
      setLoadError(msg);
      onNotify(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  const mountedRef = useRef(true);
  const projectRef = useRef(projectId);
  projectRef.current = projectId;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setPublishJob(null);
    void loadData();
  }, [loadData, projectId]);

  const handleCreateSnapshot = async (e: FormEvent) => {
    e.preventDefault();
    if (!versionLabel.trim()) {
      onNotify('请填写快照版本标签（例如 v2.1.0-rc1）', 'error');
      return;
    }
    setCreating(true);
    try {
      // Check again right before publishing: someone may have edited since the page loaded.
      const preflight = await api.getReleasePreflight(projectId);
      setUnconfirmed(preflight.unconfirmed);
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
      const { job, reused } = await api.createReviewSnapshotAsync(projectId, {
        versionLabel: versionLabel.trim(),
        note: note.trim(),
        activate: activateNow,
        acknowledgeUnconfirmed: preflight.unconfirmed.length > 0,
        ...(syncChangelog && note.trim()
          ? { publishChangelog: { title: versionLabel.trim(), notes: note.trim(), notifyMembers } }
          : {}),
      });
      if (!mountedRef.current || projectRef.current !== projectId) return;
      setPublishJob({
        id: job.id,
        status: job.status,
        progressPct: job.progressPct,
        stageLabel: job.stageLabel || '后台打包中',
      });
      let current = job;
      let pollFailures = 0;
      let pollLost = false;
      while (current.status === 'queued' || current.status === 'running') {
        const delayMs = pollFailures > 0 ? Math.min(3000, 500 * pollFailures) : 350;
        await new Promise((r) => setTimeout(r, delayMs));
        if (!mountedRef.current || projectRef.current !== projectId) return;
        try {
          current = await api.getProjectAsyncJob(projectId, job.id);
          pollFailures = 0;
        } catch (pollErr) {
          pollFailures += 1;
          if (pollFailures >= 6) {
            pollLost = true;
            setPublishJob((prev) =>
              prev
                ? {
                    ...prev,
                    stageLabel: `网络波动，后台任务 ${job.id} 仍在执行，请稍后刷新查看结果`,
                  }
                : null
            );
            onNotify(
              pollErr instanceof Error
                ? `状态轮询中断（后台任务 ${job.id} 仍在执行）：${pollErr.message}`
                : `状态轮询中断，后台任务 ${job.id} 仍在执行`,
              'info'
            );
            return;
          }
          continue;
        }
        if (!mountedRef.current || projectRef.current !== projectId) return;
        setPublishJob((prev) =>
          prev
            ? {
                ...prev,
                status: current.status,
                progressPct: current.progressPct,
                stageLabel: current.stageLabel || '后台打包中',
              }
            : null
        );
      }
      if (pollLost || !mountedRef.current || projectRef.current !== projectId) return;
      if (current.status !== 'succeeded' || !current.result?.snapshot) {
        throw new Error(current.errorText || '冻结快照失败');
      }
      const created = current.result.snapshot;
      setPublishJob(null);
      if (!reused) {
        setVersionLabel('');
        setNote('');
      }
      onNotify(
        created.status === 'active'
          ? `已发布 ${created.versionLabel}，并设为当前对外正式版${syncChangelog && note.trim() ? '；更新日志已同步' : ''}`
          : `已冻结候选快照 ${created.versionLabel}`,
        'success'
      );
      await Promise.all([loadData(), onChanged()]);
    } catch (err) {
      setPublishJob(null);
      onNotify(err instanceof Error ? err.message : '冻结快照失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleActivateSnapshot = async (snap: ReviewSnapshotItem) => {
    const actionLabel = snap.status === 'archived' ? '一键回滚' : '设为正式对外版';
    // A candidate holds only what was confirmed when it was frozen; newer unconfirmed work stays out.
    let pending: UnconfirmedReleaseItem[] = [];
    if (snap.status === 'candidate') {
      try {
        pending = (await api.getReleasePreflight(projectId)).unconfirmed;
        setUnconfirmed(pending);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '检查未定稿内容失败', 'error');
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
      onNotify(err instanceof Error ? err.message : '切换正式版失败', 'error');
    } finally {
      setActivatingId(null);
    }
  };

  const handleDeleteSnapshot = async (snap: ReviewSnapshotItem) => {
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
      onNotify(err instanceof Error ? err.message : '删除快照失败', 'error');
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
      onNotify(err instanceof Error ? err.message : '生成日志草稿失败', 'error');
    } finally {
      setLoadingChangelog(false);
    }
  };

  const handleCopyChangelog = async () => {
    const text = changelogDraft?.draftMarkdown || changelogDraft?.summary || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedChangelog(true);
      onNotify('已复制更新日志草稿到剪贴板', 'success');
      setTimeout(() => setCopiedChangelog(false), 1800);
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
      {publishJob && (
        <div className="rounded-xl border border-brand-border bg-brand-soft/60 px-4 py-3 text-xs text-stone-800 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-block w-2 h-2 rounded-full bg-brand shrink-0" />
              <span className="font-semibold text-stone-900 truncate">
                后台打包发布中：{publishJob.stageLabel}
              </span>
              <span className="text-stone-500 ui-num shrink-0">{publishJob.progressPct}%</span>
            </div>
            <button
              type="button"
              onClick={() => setPublishJob((prev) => (prev ? { ...prev, collapsed: !prev.collapsed } : null))}
              className="text-[11px] font-medium text-brand-ink hover:underline cursor-pointer shrink-0"
            >
              {publishJob.collapsed ? '展开进度' : '收起'}
            </button>
          </div>
          {!publishJob.collapsed && (
            <div className="h-1.5 rounded-full bg-white/90 overflow-hidden">
              <div
                className="ui-meter h-full w-full bg-brand"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, publishJob.progressPct / 100))})` }}
              />
            </div>
          )}
        </div>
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
          <form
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

            {unconfirmed && unconfirmed.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    有 <b>{unconfirmed.length}</b> 项还没定稿或定稿后又改过，不会进入本次发布。客户只看到已定稿的内容。
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowUnconfirmed(v => !v)}
                    className="font-semibold underline underline-offset-2 hover:text-amber-950"
                  >
                    {showUnconfirmed ? '收起清单' : '查看清单'}
                  </button>
                </div>
                {showUnconfirmed && (
                  <ul className="max-h-48 overflow-y-auto space-y-1 pt-1">
                    {unconfirmed.map(item => (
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
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-[11px] text-amber-700">要一起发布，请先到「需求与原型」里把它们定稿。</p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="primary" icon={Camera} loading={creating} type="submit" disabled={creating}>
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
                        <span>冻结于：{formatDate(snap.createdAt)}</span>
                        {snap.activatedAt && (
                          <span className="text-emerald-600">
                            启用时间：{formatDate(snap.activatedAt)}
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
