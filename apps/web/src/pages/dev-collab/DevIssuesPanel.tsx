import {
  ArrowRight, CheckCircle2, Loader2, MessageSquareCode, MessageSquareReply, Plus, Send,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ReadError } from '../../components/ui/ReadError';
import type { DevIssueCategory, DevIssueTrack } from '../../lib/api';
import { CreateDevIssueModal } from './CreateDevIssueModal';
import { CATEGORY_META, TRACK_LABELS } from './issue-labels';
import type { DevIssuesModel } from './useDevIssues';

/** The dev-issue tab: filters, issue cards with reply / resolve / convert, and the create dialog. */
export function DevIssuesPanel({ model, projectId, highlightedIssueId, collaborate, manage, onGoToWorkOrders }: {
  model: DevIssuesModel;
  projectId: string;
  highlightedIssueId: string | null;
  collaborate: boolean;
  manage: boolean;
  onGoToWorkOrders: (workOrderId?: string) => void;
}) {
  const {
    issues, errorIssues, loadingIssues, loadIssues, filteredIssues, openIssueCount,
    issueFilter, setIssueFilter, issueTrackFilter, setIssueTrackFilter,
    issueCategoryDict, isIssueClosed, issueStatusLabel,
    issueModalOpen, setIssueModalOpen, busyIssueId, replyingIssueId, setReplyingIssueId, replyDraft, setReplyDraft,
    handleMarkIssueResolved, handleSubmitIssueReply, handleConvertToWorkOrder, addIssue,
  } = model;

  return (
    <>
  <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  {[
                    { id: 'all' as const, label: `全部 (${issues.length})` },
                    { id: 'open' as const, label: `待处理 (${openIssueCount})` },
                    { id: 'resolved' as const, label: `已解决 (${issues.length - openIssueCount})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setIssueFilter(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                        issueFilter === f.id
                          ? 'bg-stone-900 text-white'
                          : 'bg-white border border-line text-stone-600 hover:bg-canvas'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-0.5 text-[11px]">
                  {(
                    [
                      { id: 'all', label: '全部角色' },
                      ...Object.entries(TRACK_LABELS).map(([id, label]) => ({ id: id as DevIssueTrack, label })),
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setIssueTrackFilter(t.id)}
                      className={`px-2 py-1 rounded-lg font-medium transition ${
                        issueTrackFilter === t.id
                          ? 'bg-brand-soft text-brand-ink font-semibold'
                          : 'text-stone-500 hover:text-stone-800'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {collaborate && <Button variant="primary" icon={Plus} onClick={() => setIssueModalOpen(true)}>
                <span>新建联调问题</span>
              </Button>}
            </div>

            {errorIssues && <ReadError message={errorIssues} retry={loadIssues} />}
            {loadingIssues ? (
              <div className="rounded-2xl border border-stone-200 bg-white p-12 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-brand" />
                <span>加载联调问题...</span>
              </div>
            ) : errorIssues && !filteredIssues.length ? null : filteredIssues.length === 0 ? (
              <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center space-y-3">
                <div className="mx-auto w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-stone-800">暂无匹配的联调问题</div>
                <p className="text-xs text-stone-500">
                  前后端联调发现字段缺口或交互歧义时，可在此登记并一键转为「产品协作工单」闭环修订。
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredIssues.map((issue) => {
                  const dictCategory = issueCategoryDict.find((c) => c.key === issue.category);
                  const builtinCat = CATEGORY_META[issue.category as DevIssueCategory];
                  const cat = {
                    label: dictCategory?.label ?? builtinCat?.label ?? issue.category,
                    cls: builtinCat?.cls ?? 'bg-stone-100 text-stone-700',
                  };
                  const isResolved = isIssueClosed(issue.status);
                  const isBusy = busyIssueId === issue.id;
                  const fromLabel = issue.fromTrack ? TRACK_LABELS[issue.fromTrack] : '研发';
                  const toLabel = issue.toTrack ? TRACK_LABELS[issue.toTrack] : '产品';
                  const linkedWoId = issue.workOrderId || issue.linkedWorkOrderId;
                  const isReplying = replyingIssueId === issue.id;

                  return (
                    <div
                      key={issue.id}
                      id={`dev-issue-${issue.id}`}
                      className={`rounded-2xl border bg-white p-4 sm:p-5 space-y-3 transition ${
                        highlightedIssueId === issue.id
                          ? 'border-brand ring-2 ring-brand/25'
                          : 'border-stone-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-semibold text-stone-700">
                              <span>{fromLabel}</span>
                              <ArrowRight className="w-3 h-3 text-stone-400" />
                              <span>{toLabel}</span>
                            </span>
                            <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${cat.cls}`}>
                              {cat.label}
                            </span>
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                isResolved
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : issue.status === 'triaged'
                                    ? 'bg-sky-50 text-sky-700'
                                    : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {issueStatusLabel(issue.status) ??
                                (isResolved ? '已解决' : issue.status === 'triaged' ? '已转协作工单' : '待处理')}
                            </span>
                          </div>

                          <h3
                            className={`text-sm font-bold ${
                              isResolved ? 'text-stone-400 line-through' : 'text-stone-900'
                            }`}
                          >
                            {issue.title}
                          </h3>

                          {(issue.description || issue.body) && (
                            <p className="text-xs text-stone-600 leading-relaxed">
                              {issue.description || issue.body}
                            </p>
                          )}

                          {/* Reply Callout Box */}
                          {issue.reply && (
                            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2.5 space-y-1">
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-800">
                                <MessageSquareReply className="w-3.5 h-3.5 text-sky-600" />
                                <span>产品 / 协同回复</span>
                              </div>
                              <p className="text-xs text-sky-950 leading-relaxed whitespace-pre-wrap">
                                {issue.reply}
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap sm:flex-col items-center sm:items-end gap-2 shrink-0">
                          {collaborate && <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (isReplying) {
                                setReplyingIssueId(null);
                                setReplyDraft('');
                              } else {
                                setReplyingIssueId(issue.id);
                                setReplyDraft(issue.reply || '');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 px-3 py-1.5 text-xs font-semibold transition"
                          >
                            <MessageSquareReply className="w-3.5 h-3.5" />
                            <span>{issue.reply ? '修改回复' : '回复研发'}</span>
                          </button>}

                          {collaborate && <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleMarkIssueResolved(issue)}
                            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold border transition ${
                              isResolved
                                ? 'border-stone-200 bg-canvas text-stone-600 hover:bg-stone-100'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>{isResolved ? '重新打开' : '标记已解决'}</span>
                          </button>}

                          {linkedWoId ? (
                            <Button variant="soft" icon={MessageSquareCode} onClick={() => onGoToWorkOrders(linkedWoId)}>
                              <span>查看关联协作工单</span>
                            </Button>
                          ) : manage && (
                            <Button
                              variant="primary"
                              icon={MessageSquareCode}
                              disabled={isBusy}
                              onClick={() => void handleConvertToWorkOrder(issue)}
                            >
                              <span>转产品协作工单</span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Inline Reply Form */}
                      {isReplying && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSubmitIssueReply(issue);
                          }}
                          className="pt-3 border-t border-stone-100 flex flex-col sm:flex-row items-stretch sm:items-end gap-2"
                        >
                          <textarea
                            rows={2}
                            autoFocus
                            value={replyDraft}
                            onChange={(e) => setReplyDraft(e.target.value)}
                            placeholder="输入给研发的口径澄清、字段说明或处理方案..."
                            className="flex-1 rounded-xl border border-stone-200 bg-canvas/70 px-3 py-2 text-xs text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
                          />
                          <div className="flex items-center justify-end gap-2 shrink-0">
                            <Button
                              variant="ghost"
                              onClick={() => {
                                setReplyingIssueId(null);
                                setReplyDraft('');
                              }}
                            >
                              取消
                            </Button>
                            <Button
                              variant="primary"
                              icon={Send}
                              loading={isBusy}
                              type="submit"
                              disabled={isBusy || !replyDraft.trim()}
                            >
                              <span>发送回复</span>
                            </Button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
      {/* Create Dev Issue Modal */}
        <CreateDevIssueModal
          open={issueModalOpen}
          projectId={projectId}
          onClose={() => setIssueModalOpen(false)}
          onCreated={addIssue}
        />
    </>
  );
}
