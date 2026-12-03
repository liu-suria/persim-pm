import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';

import { RefreshCw, Send } from 'lucide-react';

import { OFFLINE_DECISION_HEADER, type OwnerDecision } from '@persim/shared';

import { api } from '../../lib/api';

import { Button } from '../../components/ui/Button';

import { OwnerDecisionPanel, parseOwnerReceipt } from './OwnerDecisionPanel';

import type { WorkOrdersController } from './useWorkOrders';
import { formatTimestamp } from '../../lib/format';
import { errorText, isWorkbenchRole } from '@persim/shared';
import { memberRoleLabel, workbenchRoleLabel } from '../../lib/labels';

/** Work-order comments come from workbench accounts, AI agents and customers. */
function commentAuthorLabel(role: string): string {
  const code = role.toLowerCase();
  if (code === 'ai' || code === 'agent') return 'AI Agent';
  if (code === 'client') return memberRoleLabel('customer');
  // An unknown role is shown as it was written.
  return isWorkbenchRole(code) ? workbenchRoleLabel(code) : memberRoleLabel(role);
}

type Conversation = Pick<
  WorkOrdersController,
  | 'comments'
  | 'loadingComments'
  | 'loadComments'
  | 'commentText'
  | 'setCommentText'
  | 'commentAuthor'
  | 'setCommentAuthor'
  | 'signedInName'
  | 'setComments'
  | 'activeOrderIdRef'
  | 'onNotify'
>;

export function WorkOrderConversation({
  orderId,
  active,
  conversation,
  pendingQuestions,
  onDecisionChange,
}: {
  orderId: string;
  active: boolean;
  conversation: Conversation;
  pendingQuestions: OwnerDecision[];
  onDecisionChange: () => void;
}) {
  const {
    comments,
    loadingComments,
    loadComments,
    commentText,
    setCommentText,
    commentAuthor,
    setCommentAuthor,
    signedInName,
    setComments,
    activeOrderIdRef,
    onNotify,
  } = conversation;
  const [questionId, setQuestionId] = useState('');
  const [scopeReply, setScopeReply] = useState<{ id: string; answer: string; draft: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const isCurrent = () => mounted.current && activeOrderIdRef.current === orderId;
  const pasted = parseOwnerReceipt(commentText);

  function finishReply(draft: string) {
    if (!isCurrent()) return;
    setCommentText((current) => (current === draft ? '' : current));
    setQuestionId('');
    onDecisionChange();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || busy) return;
    const draft = commentText;
    const text = draft.trim();
    if (!text) return;
    const offline = text.split(/\s/u, 1)[0] === OFFLINE_DECISION_HEADER;
    const ordinary = !offline && !questionId && !pasted && !/^拍板\s/u.test(text);
    if (offline && questionId) {
      onNotify('离线回执自带问题，请先切回普通讨论', 'error');
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      if (ordinary) {
        const created = await api.createWorkOrderComment(orderId, {
          content: text, authorName: commentAuthor.trim() || workbenchRoleLabel('pm'), authorRole: 'pm',
        });
        if (!isCurrent()) return;
        setComments(previous => [...previous, created]);
        setCommentText(current => current === draft ? '' : current);
        onNotify('已添加协作工单评论', 'success');
        return;
      }
      if (offline) {
        const receipt = JSON.parse(text.slice(OFFLINE_DECISION_HEADER.length));
        const result = await api.decide(orderId, { ...receipt, action: 'offline_receipt' });
        if (!isCurrent()) return;
        finishReply(draft);
        if (result.needsSignature) setScopeReply({ id: result.id, answer: receipt.ownerReply, draft });
        onNotify(result.needsSignature ? '已登记离线提议，请核对验收条件' : '已归档离线问答', 'success');
        return;
      }
      const id = pasted?.decisionId || questionId;
      if (!id || (pasted && questionId && id !== questionId)) {
        onNotify('回执的问题 ID 与所选问题不一致', 'error');
        return;
      }
      const answer = pasted?.answer ?? text;
      if (!answer || answer === '（填写负责人原话）') {
        onNotify('请填写实际答复', 'error');
        return;
      }
      if (pendingQuestions.some((q) => q.id === id && q.scopeQuestion)) {
        setScopeReply({ id, answer, draft });
        return;
      }
      await api.decide(orderId, { action: 'answer', decisionId: id, answer });
      if (!isCurrent()) return;
      finishReply(draft);
      onNotify('答复已记录', 'success');
    } catch (error) {
      if (isCurrent()) onNotify(errorText(error, (ordinary ? '发送评论失败' : '答复失败')), 'error');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (!active) return null;
  return (
    <div className="p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-stone-600">
          每一轮追问、定义确认与 Agent 回执均留档在此
        </span>
        <button
          type="button"
          onClick={() => void loadComments()}
          className="text-xs text-stone-500 hover:text-stone-800 inline-flex items-center gap-1"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingComments ? 'animate-spin' : ''}`} />
          <span>刷新</span>
        </button>
      </div>

      {loadingComments ? (
        <div className="py-8 text-center text-xs text-stone-400">加载沟通记录...</div>
      ) : comments.length === 0 ? (
        <div className="py-8 rounded-xl border border-dashed border-stone-200 text-center space-y-1.5">
          <div className="text-xs font-semibold text-stone-600">暂无沟通留档</div>
          <p className="text-[11px] text-stone-400">
            复制顶部「接力指令」发给 Agent
            后，每一轮追问、定义确认与交付回执都会自动留档在此；你也可以在下方直接补充说明。
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {comments.map((c) => {
            const isAi = ['ai', 'agent'].includes((c.authorRole || '').toLowerCase());
            return (
              <div
                key={c.id}
                className={`rounded-xl border px-4 py-3 space-y-1.5 ${
                  isAi ? 'border-brand-border/80 bg-brand-soft/35' : 'border-stone-200/80 bg-canvas/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-stone-800 truncate">
                      {c.authorName || (isAi ? 'AI Agent' : workbenchRoleLabel('pm'))}
                    </span>
                    {c.authorRole && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                          isAi ? 'bg-brand/10 text-brand-ink' : 'bg-stone-200/70 text-stone-600'
                        }`}
                      >
                        {commentAuthorLabel(c.authorRole)}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-stone-400 shrink-0">
                    {formatTimestamp(c.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-stone-700 leading-relaxed whitespace-pre-wrap">{c.content}</p>
              </div>
            );
          })}
        </div>
      )}

      {scopeReply && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="确认验收条件答复"
          className="ui-overlay ui-overlay-solo fixed inset-0 z-50 grid place-items-center bg-black/30 p-4"
          onClick={e => { if (e.target === e.currentTarget) setScopeReply(null); }}
        >
          <div className="max-h-full overflow-auto rounded-xl bg-white p-5">
            <Button onClick={() => setScopeReply(null)}>返回讨论</Button>
            <OwnerDecisionPanel
              orderId={orderId}
              questionId={scopeReply.id}
              initialAnswer={scopeReply.answer}
              onChange={() => {
                setScopeReply(null);
                finishReply(scopeReply.draft);
              }}
            />
          </div>
        </div>
      )}
      <form onSubmit={submit} className="pt-3 border-t border-stone-100 space-y-2.5">
        <div className="flex items-center gap-2">
          {signedInName ? (
            <span className="text-xs font-semibold text-stone-700">以「{signedInName}」发表</span>
          ) : (
            <input
              type="text"
              value={commentAuthor}
              onChange={(e) => setCommentAuthor(e.target.value)}
              placeholder="署名"
              className="w-36 rounded-xl border border-stone-200 bg-canvas/60 px-3 py-1.5 text-xs text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
            />
          )}
          <span className="text-[11px] text-stone-400">记录需求细节答复、修改补充或验收结论</span>
        </div>
        {pendingQuestions.length > 0 && (
          <label className="text-xs">
            讨论或答复
            <select
              className="ml-2 rounded border border-line px-2 py-1"
              value={questionId}
              onChange={(e) => setQuestionId(e.target.value)}
            >
              <option value="">普通讨论／粘贴带问题 ID 的回执</option>
              {pendingQuestions.map((q) => (
                <option value={q.id} key={q.id}>
                  {q.question}
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          rows={3}
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && commentText.trim() && !busy) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="输入沟通补充说明、需求答复或修改意见...（⌘+Enter / Ctrl+Enter 快捷提交）"
          className="w-full rounded-xl border border-stone-200 bg-canvas/60 px-3.5 py-2.5 text-xs text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
        />
        <div className="flex justify-end">
          <Button
            variant="primary"
            type="submit"
            icon={Send}
            loading={busy}
            disabled={busy || !commentText.trim()}
          >
            <span>{questionId || pasted ? '提交此问题的答复' : '提交沟通留档'}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
