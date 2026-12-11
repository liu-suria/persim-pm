import { Camera, Loader2, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import type { ReviewSnapshotRecord } from '@persim/shared';
import { api, type ReviewSnapshotDiffSummary, type ReviewSnapshotStatus } from '../../../lib/api';
import { formatTimestamp } from '../../../lib/format';
import { Button } from '../../../components/ui/Button';
import { ObjectAudit } from '../../system/ObjectAudit';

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

interface SnapshotListCardProps {
  projectId: string;
  snapshots: ReviewSnapshotRecord[];
  loading: boolean;
  activatingId: string | null;
  deletingId: string | null;
  onRefresh: () => void;
  onActivate: (snap: ReviewSnapshotRecord) => void;
  onDelete: (snap: ReviewSnapshotRecord) => void;
}

export function SnapshotListCard({
  projectId,
  snapshots,
  loading,
  activatingId,
  deletingId,
  onRefresh,
  onActivate,
  onDelete,
}: SnapshotListCardProps) {
  return (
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
        <Button onClick={onRefresh} disabled={loading}>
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
                  <ObjectAudit projectId={projectId} entityType="review_snapshot" entityId={snap.id} />
                  {snap.status !== 'candidate' && (
                    <a
                      className="text-xs text-brand-ink underline"
                      download
                      href={api.specPackUrl(projectId, true) + '&archivedSnapshot=' + encodeURIComponent(snap.id)}
                      aria-label={`下载 ${snap.versionLabel} 的规格包`}
                    >
                      下载此版规格包
                    </a>
                  )}
                  {!isActive && (
                    <Button
                      variant="soft"
                      icon={RotateCcw}
                      loading={activatingId === snap.id}
                      onClick={() => onActivate(snap)}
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
                      onClick={() => onDelete(snap)}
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
  );
}
