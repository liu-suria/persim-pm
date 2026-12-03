import { indexById } from '../lib/collections';
import { useEscapeKey } from '../hooks/useEscapeKey';

import { useEffect, useMemo, useState } from 'react';

import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Clock,
  FileCode2,
  FileText,
  History,
  Search,
  User,
  X,
} from 'lucide-react';

import { ReviewStatusBadge } from './badges';

import { useReviewStatusConfig } from './statusConfig';
import type {
  MainSelection,
  ReviewMilestone,
  ReviewPage,
  ReviewRequirement,
  ReviewStatusHistoryItem,
  ReviewUpdateRecord,
  ReviewVersion,
} from './types';
import { formatTimestamp } from '../lib/format';
import { memberRoleLabel } from '../lib/labels';

export type ReviewLogsTab = 'updates' | 'status';

interface ReviewLogsModalProps {
  open: boolean;
  variant?: 'modal' | 'popover';
  initialTab?: ReviewLogsTab;
  hideStatusTab?: boolean;
  /** When true, the viewer has restricted scope (guest or scoped member): never synthesize fallback logs from milestones. */
  isRestrictedScope?: boolean;
  onClose: () => void;
  updateRecords?: ReviewUpdateRecord[];
  statusHistory?: ReviewStatusHistoryItem[];
  milestones?: ReviewMilestone[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  versions?: ReviewVersion[];
  onSelect: (target: MainSelection) => void;
}

// Actors that are not people's roles; a role code (pm, qa…) is named by memberRoleLabel.
const ACTOR_LABELS: Record<string, string> = {
  'central-owner': '项目负责人',
  'platform-service': '平台自动同步',
  suriapm: memberRoleLabel('pm'),
};

const ROLE_CODE_ACTORS = new Set(['admin', 'pm', 'dev', 'qa']);

function formatActorLabel(actor: string | undefined | null): string {
  const raw = String(actor ?? '').trim();
  if (!raw) return '系统记录';
  if (ACTOR_LABELS[raw]) return ACTOR_LABELS[raw];
  if (raw.startsWith('dev:')) {
    const parts = raw.split(':');
    return `研发令牌 (${parts[parts.length - 1] || parts[1] || 'Dev'})`;
  }
  // Only a bare role code is named; anything else is a username and stays as written.
  return ROLE_CODE_ACTORS.has(raw) ? memberRoleLabel(raw) : raw;
}

function matchesQuery(query: string, fields: Array<string | undefined | null>): boolean {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return terms.every(t => hay.includes(t));
}

export function ReviewLogsModal({
  open,
  variant = 'modal',
  initialTab = 'updates',
  hideStatusTab = false,
  isRestrictedScope = true,
  onClose,
  updateRecords = [],
  statusHistory = [],
  milestones = [],
  requirements,
  pages,
  versions = [],
  onSelect,
}: ReviewLogsModalProps) {
  const { getStatusDef } = useReviewStatusConfig();
  const [activeTab, setActiveTab] = useState<ReviewLogsTab>(initialTab);
  const [search, setSearch] = useState('');
  const [statusKindFilter, setStatusKindFilter] = useState<'all' | 'requirement' | 'page' | 'version'>('all');
  const [focusedPageId, setFocusedPageId] = useState<string>('');

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEscapeKey(onClose, open);

  const reqById = useMemo(() => indexById(requirements), [requirements]);

  const pageById = useMemo(() => indexById(pages), [pages]);

  const verById = useMemo(() => indexById(versions), [versions]);

  // Synthesize update records from release_log specs; never synthesize fallback records for restricted scopes.
  const effectiveUpdates = useMemo<ReviewUpdateRecord[]>(() => {
    if (updateRecords.length > 0) {
      return updateRecords;
    }
    if (isRestrictedScope) {
      return [];
    }
    // Fallback for project-wide viewers when no explicit release logs exist yet
    const result: ReviewUpdateRecord[] = [];
    for (const ms of milestones.slice(0, 60)) {
      if (ms.entityType === 'requirement_prd') {
        const req = reqById.get(ms.entityId);
        if (!req) continue;
        result.push({
          id: ms.id,
          title: `更新需求 ${req.code} ${req.title}`,
          content: ms.note?.trim() || `${ms.label || `v${ms.version}`} 规格定稿发布`,
          publishedAt: ms.confirmedAt || req.updatedAt || '',
          requirementIds: [req.id],
          pageIds: pages.filter(p => p.requirementId === req.id).map(p => p.id),
        });
      }
    }
    return result;
  }, [isRestrictedScope, milestones, pages, reqById, updateRecords]);

  const filteredUpdates = useMemo(() => {
    return effectiveUpdates.filter(row => {
      const linkedReqs = row.requirementIds
        .map(id => reqById.get(id))
        .filter((r): r is ReviewRequirement => Boolean(r));
      const linkedPages = row.pageIds
        .map(id => pageById.get(id))
        .filter((p): p is ReviewPage => Boolean(p));

      return matchesQuery(search, [
        row.title,
        row.content,
        row.publishedAt,
        ...linkedReqs.flatMap(r => [r.code, r.title]),
        ...linkedPages.flatMap(p => [p.code, p.title]),
      ]);
    });
  }, [effectiveUpdates, pageById, reqById, search]);

  const filteredStatusHistory = useMemo(() => {
    return statusHistory
      .filter(item => {
        if (focusedPageId) {
          return item.kind === 'page' && item.entityId === focusedPageId;
        }
        if (statusKindFilter !== 'all' && item.kind !== statusKindFilter) {
          return false;
        }
        return true;
      })
      .filter(item => {
        const pg = item.kind === 'page' ? pageById.get(item.entityId) : undefined;
        const req =
          item.kind === 'requirement'
            ? reqById.get(item.entityId)
            : pg
              ? reqById.get(pg.requirementId)
              : item.requirementId
                ? reqById.get(item.requirementId)
                : undefined;
        const ver = item.kind === 'version' ? verById.get(item.entityId) : undefined;

        return matchesQuery(search, [
          item.entityCode,
          item.entityTitle,
          pg?.code,
          pg?.title,
          req?.code,
          req?.title,
          ver?.code,
          ver?.title,
          item.actor,
          formatActorLabel(item.actor),
          getStatusDef(item.kind === 'flow' ? 'page' : item.kind, item.beforeStatus).label,
          getStatusDef(item.kind === 'flow' ? 'page' : item.kind, item.afterStatus).label,
          item.createdAt,
        ]);
      });
  }, [focusedPageId, getStatusDef, pageById, reqById, search, statusHistory, statusKindFilter, verById]);

  const focusedPage = focusedPageId ? pageById.get(focusedPageId) : undefined;
  const focusedRequirement = focusedPage ? reqById.get(focusedPage.requirementId) : undefined;

  if (!open) return null;

  const handleNavigate = (target: MainSelection) => {
    onSelect(target);
    onClose();
  };

  const panel = (
      <section
        role="dialog"
        aria-modal={variant === 'modal' ? 'true' : undefined}
        aria-label={activeTab === 'updates' ? '更新日志' : '状态日志'}
        className={
          variant === 'popover'
            ? 'flex max-h-[78vh] w-[min(820px,92vw)] flex-col overflow-hidden rounded-xl border border-[#e3dace] bg-[#fffdfa] text-[#26333d] shadow-[0_20px_56px_rgba(36,24,12,0.22)]'
            : 'relative z-10 flex max-h-[86vh] w-full max-w-[840px] flex-col overflow-hidden rounded-xl border border-[#e3dace] bg-[#fffdfa] text-[#26333d] shadow-[0_18px_48px_rgba(73,50,26,0.18)]'
        }
      >
        {/* Top Header with Segmented Switcher */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eee4da] bg-[#fffdfa] px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="inline-flex rounded-lg border border-[#e1cbb7] bg-[#f8f2eb] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('updates');
                  setFocusedPageId('');
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-bold transition ${
                  activeTab === 'updates'
                    ? 'bg-white text-[#b95400] shadow-xs'
                    : 'text-[#69757e] hover:text-[#26333d]'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>更新日志</span>
                <span className="rounded-full bg-[#f3ece4] px-1.5 py-0.2 font-mono text-[11px] font-semibold text-[#8b6d4e]">
                  {effectiveUpdates.length}
                </span>
              </button>

              {!hideStatusTab && (
                <button
                  type="button"
                  onClick={() => setActiveTab('status')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-bold transition ${
                    activeTab === 'status'
                      ? 'bg-white text-[#b95400] shadow-xs'
                      : 'text-[#69757e] hover:text-[#26333d]'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  <span>状态日志</span>
                  <span className="rounded-full bg-[#f3ece4] px-1.5 py-0.2 font-mono text-[11px] font-semibold text-[#8b6d4e]">
                    {statusHistory.length}
                  </span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭日志窗口"
            className="rounded-lg p-1 text-[#596671] transition hover:bg-[#f3ece4] hover:text-[#26333d]"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Focused Page Banner in Status Log Mode (1.9 .review-log-focus parity) */}
        {activeTab === 'status' && focusedPageId && (
          <div className="flex flex-col gap-1 border-b border-[#f1dfc9] bg-review-50 px-5 py-3">
            <button
              type="button"
              onClick={() => {
                setFocusedPageId('');
                setSearch('');
              }}
              className="inline-flex w-fit items-center gap-1 text-xs font-bold text-[#a55713] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回全部状态操作</span>
            </button>
            <strong className="text-[14px] font-bold text-[#26333d]">
              页面 {focusedPage?.code || focusedPageId} · {focusedPage?.title || '历史记录'}
            </strong>
            <span className="text-xs text-[#69757e]">
              {focusedRequirement
                ? `当前关联需求 ${focusedRequirement.code} · ${focusedRequirement.title}`
                : '当前快照未关联需求'}
            </span>
          </div>
        )}

        {/* Search & Filter Strip */}
        <div className="flex flex-col gap-2.5 border-b border-[#f2ece5] bg-white px-4 py-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94a3b8]" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={
                activeTab === 'updates'
                  ? '搜索需求编号（如 REQ-014）、页面编号或更新内容…'
                  : focusedPageId
                    ? '搜索此页面的操作人或状态流转…'
                    : '搜索需求、页面编号、操作人或状态（如 可开发、开发中、已完成）…'
              }
              className="h-9 w-full rounded-md border border-[#dcd4ca] bg-white pl-9 pr-3 text-[13px] text-[#26333d] focus:border-[var(--review-brand)] focus:outline-none focus:ring-2 focus:ring-[var(--review-brand)]/20"
            />
          </div>

          {activeTab === 'status' && !focusedPageId && (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'requirement', label: '需求状态' },
                  { id: 'page', label: '页面状态' },
                  { id: 'version', label: '版本状态' },
                ] as const
              ).map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusKindFilter(f.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                    statusKindFilter === f.id
                      ? 'bg-[#26313b] text-[#ffda45]'
                      : 'border border-[#e3dace] bg-canvas text-[#69757e] hover:text-[#26333d]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Main Scrollable List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#eee7df]">
          {activeTab === 'updates' ? (
            filteredUpdates.length === 0 ? (
              <div className="py-16 text-center text-xs text-[#8a949d]">
                {search.trim()
                  ? '没有匹配的更新日志'
                  : isRestrictedScope
                    ? '当前受限范围暂无可查看的更新日志'
                    : '尚无更新日志记录'}
              </div>
            ) : (
              filteredUpdates.map(log => {
                const linkedReqs = log.requirementIds
                  .map(id => reqById.get(id))
                  .filter((r): r is ReviewRequirement => Boolean(r));
                const linkedPages = log.pageIds
                  .map(id => pageById.get(id))
                  .filter((p): p is ReviewPage => Boolean(p));

                return (
                  <article
                    key={log.id}
                    className="px-5 py-4 transition hover:bg-[#fffaf4]"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#869099]">
                      <time dateTime={log.publishedAt} className="inline-flex items-center gap-1 font-mono">
                        <Clock className="h-3 w-3 text-[#c97a35]" />
                        {formatTimestamp(log.publishedAt)}
                      </time>
                      {log.id && (
                        <span className="font-mono text-[10.5px] text-[#a69b8f]">{log.id}</span>
                      )}
                    </div>

                    <h3 className="mt-1 text-[14.5px] font-bold leading-snug text-[#26333d]">
                      {log.title}
                    </h3>

                    {/* Linked Requirement Pills */}
                    {linkedReqs.length > 0 && (
                      <div className="mt-2.5 grid gap-1.5">
                        {linkedReqs.map(req => (
                          <button
                            key={req.id}
                            type="button"
                            onClick={() =>
                              handleNavigate({
                                type: 'requirement',
                                id: req.id,
                                tab: 'overview',
                              })
                            }
                            className="group flex w-full items-center justify-between gap-2 rounded-md border border-[#e4e7e9] bg-white px-3 py-2 text-left transition hover:border-[#eeab6f] hover:bg-[#fff8f0]"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <FileText className="h-3.5 w-3.5 shrink-0 text-review-700" />
                              <b className="truncate text-xs font-bold text-[#26333d] group-hover:text-[#b95400]">
                                {req.code} · {req.title}
                              </b>
                            </span>
                            <span className="flex shrink-0 items-center gap-2">
                              <ReviewStatusBadge status={req.status} kind="requirement" compact />
                              <ArrowRight className="h-3 w-3 text-[#94a3b8] group-hover:text-[#b95400]" />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Linked Page Pills */}
                    {linkedPages.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {linkedPages.map(pg => (
                          <button
                            key={pg.id}
                            type="button"
                            onClick={() => handleNavigate({ type: 'page', id: pg.id })}
                            className="inline-flex items-center gap-1.5 rounded border border-[#e4e7e9] bg-white px-2.5 py-1 text-left text-xs transition hover:border-[#eeab6f] hover:bg-[#fff8f0]"
                          >
                            <FileCode2 className="h-3 w-3 text-[#64748b]" />
                            <b className="font-semibold text-[#304350]">
                              {pg.code} · {pg.title}
                            </b>
                            <ReviewStatusBadge status={pg.status} kind="page" compact />
                          </button>
                        ))}
                      </div>
                    )}

                    {log.content && (
                      <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#69757e]">
                        {log.content}
                      </p>
                    )}
                  </article>
                );
              })
            )
          ) : filteredStatusHistory.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#8a949d]">
              {search.trim() ? '没有匹配的状态流转记录' : '尚无状态操作记录'}
            </div>
          ) : (
            filteredStatusHistory.map(row => {
              const pg = row.kind === 'page' ? pageById.get(row.entityId) : undefined;
              const req =
                row.kind === 'requirement'
                  ? reqById.get(row.entityId)
                  : pg
                    ? reqById.get(pg.requirementId)
                    : row.requirementId
                      ? reqById.get(row.requirementId)
                      : undefined;
              const ver = row.kind === 'version' ? verById.get(row.entityId) : undefined;

              const entityLabel =
                row.kind === 'page'
                  ? `页面 ${pg?.code || row.entityCode || row.entityId} · ${pg?.title || row.entityTitle || ''}`
                  : row.kind === 'version'
                    ? `版本 ${ver?.code || row.entityCode || row.entityId} · ${ver?.title || row.entityTitle || ''}`
                    : `需求 ${req?.code || row.entityCode || row.entityId} · ${req?.title || row.entityTitle || ''}`;

              return (
                <article
                  key={row.id}
                  className="px-5 py-3.5 transition hover:bg-[#fffaf4]"
                >
                  {/* Row 1: Context + Timestamp */}
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-[11.5px]">
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className="font-semibold text-[#8b6d4e]">
                        {row.kind === 'page'
                          ? '所属需求'
                          : row.kind === 'requirement'
                            ? '需求状态变更'
                            : '版本状态变更'}
                      </span>
                      {row.kind === 'page' && (
                        <strong className="font-bold text-[#93500e]">
                          {req
                            ? `${req.code} · ${req.title}`
                            : row.requirementCode
                              ? `${row.requirementCode} · ${row.requirementTitle || ''}`
                              : '当前快照未关联需求'}
                        </strong>
                      )}
                    </div>
                    <time dateTime={row.createdAt} className="font-mono text-[11px] text-[#869099]">
                      {formatTimestamp(row.createdAt)}
                    </time>
                  </div>

                  {/* Row 2: Entity Name + Before -> After Status Badges */}
                  <div className="mt-1.5 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                    <button
                      type="button"
                      onClick={() => {
                        if (row.kind === 'page' && pg) {
                          handleNavigate({ type: 'page', id: pg.id });
                        } else if (row.kind === 'requirement' && req) {
                          handleNavigate({ type: 'requirement', id: req.id, tab: 'overview' });
                        } else if (row.kind === 'version' && ver) {
                          handleNavigate({ type: 'version', versionId: ver.id });
                        }
                      }}
                      className="text-left text-[13.5px] font-bold text-[#26333d] hover:text-[#b95400] hover:underline"
                    >
                      {entityLabel}
                    </button>

                    <div className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                      <ReviewStatusBadge
                        status={row.beforeStatus}
                        kind={row.kind === 'flow' ? 'page' : row.kind}
                        compact
                      />
                      <span className="text-[#94a3b8]">→</span>
                      <ReviewStatusBadge
                        status={row.afterStatus}
                        kind={row.kind === 'flow' ? 'page' : row.kind}
                        compact
                      />
                    </div>
                  </div>

                  {/* Row 3: Actor + Page History Drill-down Link */}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#69757e]">
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3 w-3 text-[#94a3b8]" />
                      <span>操作人：{formatActorLabel(row.actor)}</span>
                    </span>

                    {row.kind === 'page' && !focusedPageId && (
                      <button
                        type="button"
                        onClick={() => {
                          setFocusedPageId(row.entityId);
                          setSearch('');
                        }}
                        className="font-semibold text-[#a55713] hover:underline"
                      >
                        查看该页面完整状态历史 →
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Footer */}
        <footer className="flex items-center justify-between border-t border-[#eee4da] bg-white px-5 py-2.5 text-[11.5px] text-[#8a949d]">
          <span>
            {activeTab === 'updates'
              ? `共 ${filteredUpdates.length} 条版本与需求更新记录`
              : `共 ${filteredStatusHistory.length} 条研发/测试状态流转记录`}
          </span>
          <span>点击任意需求或页面可直接跳转至对应规格与原型视图</span>
        </footer>
      </section>
  );

  if (variant === 'popover') {
    return panel;
  }

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-[#2b1d10]/35"
        onClick={onClose}
        aria-hidden="true"
      />
      {panel}
    </div>
  );
}
