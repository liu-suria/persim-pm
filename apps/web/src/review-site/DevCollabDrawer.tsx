import { isDevIssueStatusOpen } from '@persim/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquareCode,
  Plus,
  Send,
  Wrench,
  X,
} from 'lucide-react';
import { formatReviewDate, useReviewStatusConfig } from './statusConfig';
import type { ReviewDevIssue, ReviewRequirement } from './types';

interface DevCollabDrawerProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  requirements: ReviewRequirement[];
  defaultRequirementId?: string | null;
  defaultAuthorName: string;
  authorRole: string;
  onNotify?: (msg: string) => void;
}

const ISSUE_STATUS_META: Record<
  string,
  { label: string; className: string; next: string; nextLabel: string }
> = {
  open: {
    label: '待处理',
    className: 'bg-amber-50 text-amber-700 border-amber-200',
    next: 'in_progress',
    nextLabel: '开始处理',
  },
  in_progress: {
    label: '处理中',
    className: 'bg-sky-50 text-sky-700 border-sky-200',
    next: 'resolved',
    nextLabel: '标记已解决',
  },
  resolved: {
    label: '已解决',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    next: 'open',
    nextLabel: '重新打开',
  },
  closed: {
    label: '已关闭',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
    next: 'open',
    nextLabel: '重新打开',
  },
};

interface IssueStatusView {
  label: string;
  className: string;
  style?: { backgroundColor?: string; color?: string; borderColor?: string };
  next: string;
  nextLabel: string;
  closed: boolean;
}

/**
 * v2.7.5: labels, colours and open/closed semantics come from the project dictionary
 * (devIssueStatuses); the built-in table only supplies fallbacks and the quick next action.
 */
function resolveIssueStatusView(
  status: string,
  dict: Array<{ key: string; label: string; bgColor?: string; textColor?: string; borderColor?: string; isOpen?: boolean; enabled?: boolean }>
): IssueStatusView {
  const builtin = ISSUE_STATUS_META[status];
  const item = dict.find(it => it.key === status);
  const closed = !isDevIssueStatusOpen(status, item?.isOpen);
  return {
    label: item?.label ?? builtin?.label ?? status,
    className: item ? '' : (builtin?.className ?? ISSUE_STATUS_META.open.className),
    style: item ? { backgroundColor: item.bgColor, color: item.textColor, borderColor: item.borderColor } : undefined,
    next: builtin?.next ?? (closed ? 'open' : 'resolved'),
    nextLabel: builtin?.nextLabel ?? (closed ? '重新打开' : '标记已解决'),
    closed,
  };
}

function normalizeIssue(raw: Record<string, unknown>): ReviewDevIssue {
  let replies: ReviewDevIssue['replies'] = [];
  if (Array.isArray(raw.replies)) {
    replies = raw.replies.map(r => {
      const item = r as Record<string, unknown>;
      return {
        id: item.id ? String(item.id) : undefined,
        authorName: String(item.authorName ?? item.author_name ?? '成员'),
        authorRole: (item.authorRole ?? item.author_role ?? null) as string | null,
        content: String(item.content ?? ''),
        createdAt: String(item.createdAt ?? item.created_at ?? ''),
      };
    });
  } else if (typeof raw.repliesJson === 'string' || typeof raw.replies_json === 'string') {
    try {
      const parsed = JSON.parse(String(raw.repliesJson ?? raw.replies_json)) as Array<
        Record<string, unknown>
      >;
      if (Array.isArray(parsed)) {
        replies = parsed.map(item => ({
          id: item.id ? String(item.id) : undefined,
          authorName: String(item.authorName ?? item.author_name ?? '成员'),
          content: String(item.content ?? ''),
          createdAt: String(item.createdAt ?? item.created_at ?? ''),
        }));
      }
    } catch {
      replies = [];
    }
  }

  return {
    id: String(raw.id ?? ''),
    projectId: String(raw.projectId ?? raw.project_id ?? ''),
    requirementId: (raw.requirementId ?? raw.requirement_id ?? null) as string | null,
    pageId: (raw.pageId ?? raw.page_id ?? null) as string | null,
    title: String(raw.title ?? ''),
    description: (raw.description ?? raw.content ?? null) as string | null,
    category: String(raw.category ?? 'tech'),
    priority: String(raw.priority ?? 'p1'),
    status: String(raw.status ?? 'open'),
    authorName: String(raw.authorName ?? raw.author_name ?? '研发成员'),
    authorRole: (raw.authorRole ?? raw.author_role ?? null) as string | null,
    assigneeName: (raw.assigneeName ?? raw.assignee_name ?? null) as string | null,
    replies,
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
    updatedAt: (raw.updatedAt ?? raw.updated_at ?? null) as string | null,
  };
}

export function DevCollabDrawer({
  open,
  onClose,
  projectId,
  requirements,
  defaultRequirementId,
  defaultAuthorName,
  authorRole,
  onNotify,
}: DevCollabDrawerProps) {
  const [issues, setIssues] = useState<ReviewDevIssue[]>([]);
  const [loading, setLoading] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reqFilter, setReqFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const { dictionaries } = useReviewStatusConfig();
  const issueStatusDict = dictionaries?.devIssueStatuses ?? [];

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newReqId, setNewReqId] = useState<string>(defaultRequirementId ?? '');
  const [newPriority, setNewPriority] = useState<'p0' | 'p1' | 'p2'>('p1');
  const [submitting, setSubmitting] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [patchingId, setPatchingId] = useState<string | null>(null);

  useEffect(() => {
    if (defaultRequirementId) {
      setNewReqId(defaultRequirementId);
    }
  }, [defaultRequirementId]);

  const reqById = useMemo(() => {
    const map = new Map<string, ReviewRequirement>();
    for (const r of requirements) map.set(r.id, r);
    return map;
  }, [requirements]);

  const fetchIssues = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setReadFailed(false);
    setError(null);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-dev-issues`,
        { credentials: 'include' }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `加载联调问题清单失败 (${res.status})`);
      }
      const data = (await res.json()) as {
        issues?: Array<Record<string, unknown>>;
      };
      setIssues((data.issues ?? []).map(normalizeIssue));
    } catch (err) {
      setReadFailed(true);
      setError(err instanceof Error ? err.message : '加载联调问题清单失败');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (open) {
      void fetchIssues();
    }
  }, [open, fetchIssues]);

  // v2.13: Esc is handled by the shared overlay behaviour (overlay-behavior.ts), which also asks
  // before discarding typed input; a private listener here would bypass that.

  const visibleIssues = useMemo(() => {
    return issues.filter(item => {
      if (reqFilter !== 'all' && item.requirementId !== reqFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      return true;
    });
  }, [issues, reqFilter, statusFilter]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-dev-issues`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: newTitle.trim(),
            description: newDesc.trim(),
            requirementId: newReqId || null,
            priority: newPriority,
            authorName: defaultAuthorName || '研发成员',
            authorRole,
          }),
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `提交失败 (${res.status})`);
      }
      const data = (await res.json()) as { issue?: Record<string, unknown> };
      if (data.issue) {
        setIssues(prev => [normalizeIssue(data.issue!), ...prev]);
      } else {
        await fetchIssues();
      }
      setNewTitle('');
      setNewDesc('');
      setShowCreateForm(false);
      onNotify?.('已创建联调问题');
    } catch (err) {
      setReadFailed(false);
      setError(err instanceof Error ? err.message : '创建联调问题失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePatchIssue = async (
    issue: ReviewDevIssue,
    patch: { status?: string; reply?: string }
  ) => {
    setPatchingId(issue.id);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/review-dev-issues`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: issue.id,
            status: patch.status,
            reply: patch.reply
              ? {
                  content: patch.reply,
                  authorName: defaultAuthorName || '研发成员',
                  authorRole,
                }
              : undefined,
          }),
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `更新失败 (${res.status})`);
      }
      const data = (await res.json()) as { issue?: Record<string, unknown> };
      if (data.issue) {
        const updated = normalizeIssue(data.issue);
        setIssues(prev => prev.map(it => (it.id === updated.id ? updated : it)));
      } else {
        await fetchIssues();
      }
      if (patch.reply) {
        setReplyDrafts(prev => ({ ...prev, [issue.id]: '' }));
        onNotify?.('回复已提交');
      } else if (patch.status) {
        onNotify?.('协作状态已更新');
      }
    } catch (err) {
      setReadFailed(false);
      setError(err instanceof Error ? err.message : '更新联调问题失败');
    } finally {
      setPatchingId(null);
    }
  };

  if (!open) return null;

  return (
    <div className="ui-overlay ui-overlay-right fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-[#0f172a]/30"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-label="研发协同"
        className="relative z-10 flex h-full w-full max-w-[520px] flex-col border-l border-[#d6dee6] bg-[#f8fafc] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#e2e8f0] bg-white px-5 py-4">
          <div className="flex items-center gap-2">
            <MessageSquareCode className="h-5 w-5 text-[var(--review-brand)]" />
            <h2 className="text-base font-bold text-[#0f172a]">联调问题清单</h2>
            <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-xs font-semibold text-[#475569]">
              {visibleIssues.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(v => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-review-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-review-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showCreateForm ? '收起表单' : '提问题 / 联调'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭研发协同抽屉"
              className="rounded-lg p-1.5 text-[#64748b] transition hover:bg-[#f1f5f9] hover:text-[#0f172a]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-2 gap-2 border-b border-[#e2e8f0] bg-white px-5 py-2.5">
          <select
            aria-label="按需求筛选联调问题"
            value={reqFilter}
            onChange={e => setReqFilter(e.target.value)}
            className="rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-[#334155] focus:border-[var(--review-brand)] focus:outline-none"
          >
            <option value="all">全部需求</option>
            {requirements.map(r => (
              <option key={r.id} value={r.id}>
                {r.code} · {r.title}
              </option>
            ))}
          </select>

          <select
            aria-label="按状态筛选联调问题"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-[#334155] focus:border-[var(--review-brand)] focus:outline-none"
          >
            <option value="all">全部状态</option>
            {(issueStatusDict.length > 0
              ? issueStatusDict.filter(it => it.enabled !== false)
              : [
                  { key: 'open', label: '待处理' },
                  { key: 'in_progress', label: '处理中' },
                  { key: 'resolved', label: '已解决' },
                ]
            ).map(it => (
              <option key={it.key} value={it.key}>
                {it.label}
              </option>
            ))}
          </select>
        </div>

        {/* Create New Issue Form */}
        {showCreateForm && (
          <form
            onSubmit={handleCreate}
            className="space-y-2.5 border-b border-[#e2e8f0] bg-[#fffaf5] px-5 py-4"
          >
            <input
              type="text"
              required
              value={newTitle}
              onChange={e => setNewTitle(e.target.value)}
              placeholder="简述开发阻塞、接口疑问或缺陷标题..."
              className="w-full rounded-lg border border-[#cbd5e1] bg-white px-3 py-2 text-xs text-[#0f172a] focus:border-[var(--review-brand)] focus:outline-none"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={newReqId}
                onChange={e => setNewReqId(e.target.value)}
                className="col-span-2 rounded-lg border border-[#cbd5e1] bg-white px-2.5 py-1.5 text-xs text-[#334155] focus:border-[var(--review-brand)] focus:outline-none"
              >
                <option value="">不限定具体需求</option>
                {requirements.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.code} · {r.title}
                  </option>
                ))}
              </select>
              <select
                value={newPriority}
                onChange={e => setNewPriority(e.target.value as 'p0' | 'p1' | 'p2')}
                className="rounded-lg border border-[#cbd5e1] bg-white px-2.5 py-1.5 text-xs text-[#334155] focus:border-[var(--review-brand)] focus:outline-none"
              >
                <option value="p0">P0 紧急</option>
                <option value="p1">P1 重要</option>
                <option value="p2">P2 普通</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={newDesc}
              onChange={e => setNewDesc(e.target.value)}
              placeholder="补充详细复现步骤、字段约定或联调说明..."
              className="w-full resize-none rounded-lg border border-[#cbd5e1] bg-white p-2.5 text-xs text-[#0f172a] focus:border-[var(--review-brand)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-lg border border-[#cbd5e1] bg-white px-3 py-1.5 text-xs font-medium text-[#475569]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting || !newTitle.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-review-600 px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>提交联调问题</span>
              </button>
            </div>
          </form>
        )}

        {/* Issues List */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {error} {readFailed && <button type="button" className="ml-2 underline" onClick={() => void fetchIssues()}>重试</button>}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#64748b]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在加载研发协同记录...
            </div>
          ) : readFailed ? null : visibleIssues.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white p-8 text-center">
              <Wrench className="mx-auto h-8 w-8 text-[#cbd5e1]" />
              <p className="mt-2.5 text-sm font-semibold text-[#334155]">
                暂无联调问题
              </p>
              <p className="mt-1 text-xs text-[#64748b]">
                {reqFilter !== 'all' || statusFilter !== 'all'
                  ? <button className="underline" onClick={() => { setReqFilter('all'); setStatusFilter('all'); }}>清空筛选</button>
                  : '可在这里记录接口疑问、需求边界或联调缺陷。'}
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {visibleIssues.map(issue => {
                const stMeta = resolveIssueStatusView(issue.status, issueStatusDict);
                const linkedReq = issue.requirementId
                  ? reqById.get(issue.requirementId)
                  : null;
                const replyText = replyDrafts[issue.id] ?? '';
                const busy = patchingId === issue.id;

                return (
                  <article
                    key={issue.id}
                    className="rounded-2xl border border-[#e2e8f0] bg-white p-4 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${stMeta.className}`}
                            style={stMeta.style}
                          >
                            {stMeta.closed ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Clock className="h-3 w-3" />
                            )}
                            {stMeta.label}
                          </span>
                          {linkedReq && (
                            <span className="rounded bg-[#f1f5f9] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#475569]">
                              {linkedReq.code}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 text-sm font-bold text-[#0f172a]">
                          {issue.title}
                        </h3>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handlePatchIssue(issue, { status: stMeta.next })
                        }
                        className="shrink-0 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition hover:border-[var(--review-brand)] hover:text-review-700 disabled:opacity-50"
                      >
                        {stMeta.nextLabel}
                      </button>
                    </div>

                    {issue.description && (
                      <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#475569]">
                        {issue.description}
                      </p>
                    )}

                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#94a3b8]">
                      <span>发起人：{issue.authorName}</span>
                      <span>{formatReviewDate(issue.createdAt)}</span>
                    </div>

                    {/* Replies */}
                    {issue.replies && issue.replies.length > 0 && (
                      <div className="mt-3 space-y-2 border-t border-[#f1f5f9] pt-2.5">
                        {issue.replies.map((rep, idx) => (
                          <div
                            key={rep.id ?? idx}
                            className="rounded-xl bg-[#f8fafc] px-3 py-2 text-xs"
                          >
                            <div className="flex items-center justify-between text-[11px] text-[#64748b]">
                              <span className="font-semibold text-[#334155]">
                                {rep.authorName}
                              </span>
                              <span>{formatReviewDate(rep.createdAt)}</span>
                            </div>
                            <p className="mt-1 whitespace-pre-wrap text-[#334155]">
                              {rep.content}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Inline Reply Input */}
                    <div className="mt-3 flex items-center gap-1.5 border-t border-[#f1f5f9] pt-2.5">
                      <input
                        type="text"
                        value={replyText}
                        onChange={e =>
                          setReplyDrafts(prev => ({
                            ...prev,
                            [issue.id]: e.target.value,
                          }))
                        }
                        onKeyDown={e => {
                          if (e.key === 'Enter' && replyText.trim() && !busy) {
                            e.preventDefault();
                            void handlePatchIssue(issue, {
                              reply: replyText.trim(),
                            });
                          }
                        }}
                        placeholder="添加联调回复..."
                        className="flex-1 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-[#0f172a] focus:border-[var(--review-brand)] focus:bg-white focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy || !replyText.trim()}
                        onClick={() =>
                          void handlePatchIssue(issue, {
                            reply: replyText.trim(),
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-[#26313b] px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#334155] disabled:opacity-40"
                      >
                        <Send className="h-3 w-3" />
                        <span>回复</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
